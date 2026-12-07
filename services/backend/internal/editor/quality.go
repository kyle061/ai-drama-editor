package editor

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// Quality findings are measurements or review candidates, never automatic edits.
type QualityFinding struct {
	Code         string            `json:"code"`
	Severity     string            `json:"severity"`
	Message      string            `json:"message"`
	StartMS      *float64          `json:"startMs,omitempty"`
	EndMS        *float64          `json:"endMs,omitempty"`
	GainDB       *float64          `json:"gainDb,omitempty"`
	OpeningMusic *OpeningMusicPlan `json:"openingMusic,omitempty"`
}
type QualityReport struct {
	Type               string                 `json:"type"`
	JobID              string                 `json:"jobId"`
	File               string                 `json:"file"`
	SHA256             string                 `json:"sha256"`
	DurationMS         float64                `json:"durationMs"`
	ExpectedDurationMS float64                `json:"expectedDurationMs"`
	Width              int                    `json:"width"`
	Height             int                    `json:"height"`
	HasAudio           bool                   `json:"hasAudio"`
	Audio              *AudioQuality          `json:"audio,omitempty"`
	Decodable          bool                   `json:"decodable"`
	Findings           []QualityFinding       `json:"findings"`
	FindingsTruncated  bool                   `json:"findingsTruncated"`
	CaptionReview      *CaptionReviewCoverage `json:"captionReview,omitempty"`
	Scope              string                 `json:"scope"`
}

type ExportQualitySpec struct {
	DurationMS   float64           `json:"durationMs"`
	Width        int               `json:"width"`
	Height       int               `json:"height"`
	FPS          float64           `json:"fps"`
	TargetLUFS   *float64          `json:"targetLufs,omitempty"`
	CaptionCheck *CaptionCheckSpec `json:"captionCheck,omitempty"`
	MixReview    bool              `json:"mixReview,omitempty"`
	OmitAudio    bool              `json:"omitAudio,omitempty"`
}

var qualityNumber = regexp.MustCompile(`(?:black_start:|black_end:|freeze_start:|freeze_end:)\s*([0-9]+(?:\.[0-9]+)?)`)

// InspectLatestExport reuses the media toolchain and reads only a registered,
// completed export. It neither opens an editor Store nor repairs project data.
func InspectLatestExport(ctx context.Context, p Project) (QualityReport, error) {
	var report QualityReport
	var job *Job
	for i := len(p.Jobs) - 1; i >= 0; i-- {
		if j := &p.Jobs[i]; j.Kind == "export" && j.State == "completed" && j.OutputPath != "" {
			job = j
			break
		}
	}
	if job == nil {
		return report, errors.New("没有已完成的成片，请先在专业编辑器导出 MP4")
	}
	file, err := filepath.Abs(job.OutputPath)
	if err != nil {
		return report, errors.New("成片路径无效")
	}
	real, err := filepath.EvalSymlinks(file)
	directory, projectErr := filepath.EvalSymlinks(p.Directory)
	exports := filepath.Join(directory, "exports")
	realExports, dirErr := filepath.EvalSymlinks(exports)
	logicalFile := filepath.Join(p.Directory, "exports", filepath.Base(file))
	if err != nil || projectErr != nil || dirErr != nil || realExports != exports || file != logicalFile || real != filepath.Join(exports, filepath.Base(file)) || !within(exports, real) || strings.ToLower(filepath.Ext(real)) != ".mp4" {
		return report, errors.New("成片缺失或不属于当前工程导出目录")
	}
	w, h := resolution(p.Aspect)
	report, err = InspectRenderedMP4(ctx, real, ExportQualitySpec{DurationMS: duration(p), Width: int(w), Height: int(h), FPS: math.Max(p.FPS, 1)})
	report.JobID = job.ID
	report.File = filepath.Join("exports", filepath.Base(real))
	return report, err
}

// InspectRenderedMP4 inspects a completed render from a trusted local caller.
// Desktop callers pass the exact render settings, independently of the project.
func InspectRenderedMP4(ctx context.Context, file string, spec ExportQualitySpec) (QualityReport, error) {
	report := QualityReport{
		Type: "export-quality", Findings: []QualityFinding{},
		Scope: "检查完整解码、时长、画幅、黑场、冻结、音频峰值和响度。静态画面、黑场和失真候选需人工复核。字幕安全区、语音同步和内容语义需另行检查。",
		File:  filepath.Base(file), ExpectedDurationMS: spec.DurationMS,
	}
	if spec.TargetLUFS != nil && (*spec.TargetLUFS < -30 || *spec.TargetLUFS > -6 || math.IsNaN(*spec.TargetLUFS)) {
		return report, errors.New("成片响度目标无效")
	}
	if !filepath.IsAbs(file) || strings.ToLower(filepath.Ext(file)) != ".mp4" ||
		spec.DurationMS < 0 || math.IsNaN(spec.DurationMS) || math.IsInf(spec.DurationMS, 0) ||
		spec.Width <= 0 || spec.Height <= 0 || spec.FPS <= 0 || math.IsNaN(spec.FPS) || math.IsInf(spec.FPS, 0) {
		return report, errors.New("成片文件或导出规格无效")
	}
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 32<<30 {
		return report, errors.New("成片文件不可读、为空或超过32GB")
	}
	real, err := filepath.EvalSymlinks(file)
	if err != nil {
		return report, errors.New("成片路径不可读")
	}
	digest, err := qualityHash(ctx, real)
	if err != nil {
		return report, err
	}
	report.SHA256 = digest
	asset, err := probe(ctx, real, filepath.Base(real))
	if err != nil {
		return report, errors.New("成片无法读取有效视频元数据，请检查文件是否损坏")
	}
	report.DurationMS = asset.DurationMS
	report.Width = asset.Width
	report.Height = asset.Height
	report.HasAudio = asset.HasAudio
	add := func(f QualityFinding) {
		if len(report.Findings) < 100 {
			report.Findings = append(report.Findings, f)
		} else {
			report.FindingsTruncated = true
		}
	}
	if asset.Width == 0 || asset.Height == 0 {
		return report, errors.New("成片没有有效视频流")
	}
	if math.Abs(asset.DurationMS-report.ExpectedDurationMS) > math.Max(150, 2000/math.Max(spec.FPS, 1)) {
		add(QualityFinding{Code: "duration_mismatch", Severity: "warning", Message: "成片时长与预期不同，请核对导出范围"})
	}
	if asset.Width != spec.Width || asset.Height != spec.Height {
		add(QualityFinding{Code: "resolution_mismatch", Severity: "warning", Message: "成片尺寸与预期画幅不同，请核对导出规格"})
	}
	if !asset.HasAudio && !spec.OmitAudio {
		add(QualityFinding{Code: "audio_missing", Severity: "warning", Message: "成片没有音轨；请确认是否为有意的无声视频"})
	}
	if asset.HasAudio && spec.OmitAudio {
		add(QualityFinding{Code: "audio_unexpected", Severity: "warning", Message: "成片包含音轨，但导出时已关闭声音"})
	}
	// Stream diagnostic lines instead of retaining arbitrary FFmpeg logs or paths.
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "info", "-xerror", "-i", real, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "blackdetect=d=0.5:pix_th=0.10:pic_th=0.98,freezedetect=n=-50dB:d=1", "-f", "null", "-")
	cmd.Stdout = io.Discard
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return report, err
	}
	if err = cmd.Start(); err != nil {
		return report, errors.New("无法启动 FFmpeg 成片检查")
	}
	scanner := bufio.NewScanner(stderr)
	scanner.Buffer(make([]byte, 4096), 256<<10)
	var black, freeze *float64
	event := func(code string, start, end float64) {
		if end <= start {
			return
		}
		s, e := math.Round(start*1000), math.Round(end*1000)
		message := "检测到黑场候选，请在该时间范围检查是否符合剪辑意图"
		if code == "freeze" {
			message = "检测到静止/冻结候选，图片或静态镜头也可能触发，请人工检查"
		}
		add(QualityFinding{Code: code, Severity: "warning", Message: message, StartMS: &s, EndMS: &e})
	}
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.Contains(line, "[blackdetect") && !strings.Contains(line, "[freezedetect") {
			continue
		}
		for _, match := range qualityNumber.FindAllStringSubmatch(line, -1) {
			value, _ := strconv.ParseFloat(match[1], 64)
			switch {
			case strings.HasPrefix(match[0], "black_start:"):
				black = &value
			case strings.HasPrefix(match[0], "black_end:"):
				if black != nil {
					event("black", *black, value)
					black = nil
				}
			case strings.HasPrefix(match[0], "freeze_start:"):
				freeze = &value
			case strings.HasPrefix(match[0], "freeze_end:"):
				if freeze != nil {
					event("freeze", *freeze, value)
					freeze = nil
				}
			}
		}
	}
	scanErr := scanner.Err()
	if scanErr != nil {
		_ = cmd.Process.Kill()
	}
	runErr := cmd.Wait()
	if ctx.Err() != nil {
		return report, ctx.Err()
	}
	if scanErr != nil || runErr != nil {
		return report, errors.New("成片完整解码失败，可能损坏或编码不受支持；未生成通过结论")
	}
	if black != nil {
		event("black", *black, asset.DurationMS/1000)
	}
	if freeze != nil {
		event("freeze", *freeze, asset.DurationMS/1000)
	}
	if asset.HasAudio {
		audio, err := inspectAudio(ctx, real)
		if err != nil {
			return report, err
		}
		report.Audio = &audio.AudioQuality
		if spec.TargetLUFS != nil && audio.IntegratedLUFS != nil && math.Abs(*audio.IntegratedLUFS-*spec.TargetLUFS) > 1 {
			add(QualityFinding{
				Code: "loudness_target", Severity: "warning",
				Message: fmt.Sprintf("实测综合响度 %.1f LUFS，导出目标 %.1f LUFS，请试听并复核混音", *audio.IntegratedLUFS, *spec.TargetLUFS),
			})
		}
		for _, candidate := range audio.ranges {
			s, e := math.Max(0, candidate.start+audio.StartMS), math.Max(0, candidate.end+audio.StartMS)
			if e <= s {
				continue
			}
			add(QualityFinding{Code: "audio_clipping", Severity: "warning", Message: "检测到连续接近满幅的音频样本，可能存在削波或有意失真，请试听该范围", StartMS: &s, EndMS: &e})
		}
		report.FindingsTruncated = report.FindingsTruncated || audio.truncated
		if audio.TruePeakDBTP != nil && *audio.TruePeakDBTP > 0 {
			add(QualityFinding{Code: "audio_true_peak", Severity: "warning", Message: "音频真峰值超过 0 dBTP，重建波形可能过载；请试听并核对混音电平"})
		}
		if audio.Silent {
			add(QualityFinding{Code: "audio_silent", Severity: "warning", Message: "音轨峰值不高于 -100 dBFS，接近静音，请确认声音是否符合预期"})
		}
		if audio.firstSignalMS != nil {
			start, end := 0.0, math.Round(audio.StartMS+*audio.firstSignalMS)
			if end >= 800 && end < asset.DurationMS {
				add(QualityFinding{
					Code: "audio_quiet_opening", Severity: "warning",
					Message: "片头声音低于 −50 dBFS，随后才起声。请试听是否需要调整入场。",
					StartMS: &start, EndMS: &end,
					OpeningMusic: openingMusicPlan(end, spec),
				})
			}
		}
		if spec.MixReview {
			for _, finding := range mixBalanceFindings(audio, math.Min(asset.DurationMS, spec.DurationMS)) {
				add(finding)
			}
		}
	}
	if spec.CaptionCheck != nil {
		coverage, findings := reviewCaptionSamples(spec)
		report.CaptionReview = &coverage
		report.Scope = "检查完整解码、时长、画幅、黑场、冻结、音频峰值和响度，并抽查烧录字幕的安全区和画面文字遮挡。候选需定位复核。语音同步和内容语义单独检查。"
		for _, finding := range findings {
			add(finding)
		}
	}
	after, err := qualityHash(ctx, real)
	if err != nil || after != digest {
		return report, errors.New("检查期间成片发生变化，请重新检查")
	}
	report.Decodable = true
	return report, nil
}
func qualityHash(ctx context.Context, file string) (string, error) {
	f, err := os.Open(file)
	if err != nil {
		return "", err
	}
	defer f.Close()
	sum := sha256.New()
	buffer := make([]byte, 256<<10)
	for {
		if err = ctx.Err(); err != nil {
			return "", err
		}
		n, readErr := f.Read(buffer)
		if n > 0 {
			_, _ = sum.Write(buffer[:n])
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return "", readErr
		}
	}
	return hex.EncodeToString(sum.Sum(nil)), nil
}

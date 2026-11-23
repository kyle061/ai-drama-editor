package editor

import (
	"bufio"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

type RoughCutOptions struct {
	ThresholdDB  int `json:"thresholdDb"`
	MinSilenceMS int `json:"minSilenceMs"`
	PaddingMS    int `json:"paddingMs"`
}

type RoughCutResult struct {
	AssistantResult
	SourceHashes map[string]string `json:"sourceHashes,omitempty"`
}

type sourceInterval struct{ start, end float64 }

const (
	roughCutSourceLimit = 16
	roughCutDurationMS  = 60 * 60 * 1000
	roughCutRangeLimit  = 100
	roughCutMinimumMS   = 200
)

// PrepareRoughCut measures interior quiet pauses in source audio, then uses
// the existing range compiler. It never opens the project Store or writes it.
func (s *Renderer) PrepareRoughCut(ctx context.Context, p Project, options RoughCutOptions) (RoughCutResult, error) {
	if options.ThresholdDB < -60 || options.ThresholdDB > -18 || options.MinSilenceMS < 250 || options.MinSilenceMS > 3000 || options.PaddingMS < 0 || options.PaddingMS > 500 {
		return RoughCutResult{}, errors.New("请检查去停顿设置：音量阈值 -60～-18 dB，最短停顿 250～3000 毫秒，两侧保留 0～500 毫秒")
	}
	if p.FormatVersion != 1 || p.Mode != "edit" {
		return RoughCutResult{}, errors.New("请在素材剪辑工程中使用一键去停顿")
	}
	if _, err := protocol(p); err != nil {
		return RoughCutResult{}, err
	}
	if hasVideoLayout(p) {
		return RoughCutResult{}, errors.New("时间线含叠加画面，去停顿会改变同步位置，请先处理画面图层或手动剪辑")
	}
	clips := append([]Clip(nil), p.Clips...)
	if len(clips) == 0 || len(clips) > roughCutRangeLimit {
		return RoughCutResult{}, errors.New("去停顿支持 1～100 段连续画面，请先导入素材或缩小工程范围")
	}
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].TimelineInMS < clips[j].TimelineInMS })
	lockedThrough := -1
	timelineEnd := 0.0
	for i, clip := range clips {
		if clip.Track != "video" {
			return RoughCutResult{}, errors.New("时间线含独立音轨，去停顿会改变同步位置，请先处理独立音轨或手动剪辑")
		}
		if math.Abs(clip.TimelineInMS-timelineEnd) > 0.001 {
			return RoughCutResult{}, errors.New("时间线含空白或不连续片段，请先处理空白或手动剪辑")
		}
		timelineEnd = clip.TimelineInMS + clip.Duration()
		if clip.Locked {
			lockedThrough = i
		}
	}
	cues := make(map[string][]Cue)
	for _, cue := range p.Cues {
		if cue.ClipID == "" {
			return RoughCutResult{}, errors.New("时间线含绝对时间字幕，去停顿会改变同步位置，请先处理字幕或手动剪辑")
		}
		cues[cue.ClipID] = append(cues[cue.ClipID], cue)
	}
	directory, err := s.roughCutDirectory(p)
	if err != nil {
		return RoughCutResult{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	assets := make(map[string]Asset, len(p.Assets))
	for _, asset := range p.Assets {
		assets[asset.ID] = asset
	}
	pauses := make(map[string][]sourceInterval)
	digests := make(map[string]string)
	sourceDuration := 0.0
	removedCount := 0
	proposal := assistantReply{}
	for i, clip := range clips {
		if err := ctx.Err(); err != nil {
			return RoughCutResult{}, err
		}
		asset := assets[clip.AssetID]
		if asset.Status != "ready" {
			return RoughCutResult{}, errors.New("时间线有素材缺失，请重新导入后再去停顿")
		}
		if i <= lockedThrough || clip.MustKeep || clip.TransitionIn != nil || clip.AudioFadeInMS > 0 || clip.AudioFadeOutMS > 0 || clip.Volume <= 0 || clip.AudioStatus != "native" || !asset.HasAudio || asset.Kind != "video" {
			proposal.Keep = append(proposal.Keep, keepRange(clip, clip.SourceInMS, clip.SourceOutMS, "保留原片段"))
			continue
		}
		measured, exists := pauses[asset.ID]
		if !exists {
			sourceDuration += asset.DurationMS
			if len(digests) >= roughCutSourceLimit || asset.DurationMS <= 0 || sourceDuration > roughCutDurationMS {
				return RoughCutResult{}, errors.New("单次去停顿最多分析 16 个视频素材，源素材合计最长 60 分钟")
			}
			file, err := roughCutFile(p, directory, asset)
			if err != nil {
				return RoughCutResult{}, err
			}
			digest, err := roughCutHash(ctx, file, asset)
			if err != nil {
				return RoughCutResult{}, err
			}
			measured, err = detectAudioPauses(ctx, file, asset.DurationMS, options)
			if err != nil {
				return RoughCutResult{}, err
			}
			after, err := roughCutHash(ctx, file, asset)
			if err != nil {
				return RoughCutResult{}, err
			}
			if digest != after {
				return RoughCutResult{}, errors.New("检测期间素材发生变化，请重新导入后再试")
			}
			pauses[asset.ID] = measured
			digests[asset.ID] = digest
		}
		cursor := clip.SourceInMS
		reason := "保留原片段"
		for _, pause := range measured {
			// Quiet audio on an already trimmed clip boundary may represent a
			// deliberate hold or an entirely silent clip. Preserve both ends.
			if pause.start <= clip.SourceInMS || pause.end >= clip.SourceOutMS {
				continue
			}
			start := math.Ceil(pause.start + float64(options.PaddingMS))
			end := math.Floor(pause.end - float64(options.PaddingMS))
			if start-cursor < roughCutMinimumMS || clip.SourceOutMS-end < roughCutMinimumMS || end-start < roughCutMinimumMS || overlapsCue(clip, cues[clip.ID], start, end) {
				continue
			}
			if len(proposal.Keep) >= roughCutRangeLimit {
				return RoughCutResult{}, errors.New("去停顿结果超过 100 个保留片段，请提高最短停顿或缩小工程范围")
			}
			proposal.Keep = append(proposal.Keep, keepRange(clip, cursor, start, reason))
			cursor = end
			reason = fmt.Sprintf("剪去本素材 %.3f–%.3f 秒的低音量停顿后保留", start/1000, end/1000)
			removedCount++
		}
		proposal.Keep = append(proposal.Keep, keepRange(clip, cursor, clip.SourceOutMS, reason))
	}
	if err := ctx.Err(); err != nil {
		return RoughCutResult{}, err
	}
	if removedCount == 0 {
		summary := "没有找到满足设置且可安全剪除的内部停顿。片段首尾、已有字幕、锁定和淡入淡出会保留。"
		if len(digests) == 0 {
			summary = "没有可分析的原声片段。请使用带原声且未静音的视频，检查锁定、必留和淡入淡出设置。"
		}
		report := assistantReportFor(p, p, assistantReply{Summary: summary, Keep: proposal.Keep})
		report.SummarySource = "validated-result"
		return RoughCutResult{AssistantResult: AssistantResult{CommandResult: CommandResult{Project: p, Operations: []AtomicRecord{}}, Report: report}}, nil
	}
	if len(proposal.Keep) > roughCutRangeLimit {
		return RoughCutResult{}, errors.New("去停顿结果超过 100 个保留片段，请提高最短停顿或缩小工程范围")
	}
	result, err := compileAssistantRanges(p, AssistantResult{CommandResult: CommandResult{Project: p, Operations: []AtomicRecord{}}}, proposal, timelineEnd)
	if err != nil {
		return RoughCutResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return RoughCutResult{}, err
	}
	result.Report.SummarySource = "validated-result"
	result.Report.Summary = fmt.Sprintf("检测到 %d 段可剪停顿，预计从 %.2f 秒缩短到 %.2f 秒，减少 %.2f 秒。保留停顿两侧至少 %d 毫秒。请预览确认剪切位置。", removedCount, timelineEnd/1000, result.Report.DurationMS/1000, (timelineEnd-result.Report.DurationMS)/1000, options.PaddingMS)
	return RoughCutResult{AssistantResult: result, SourceHashes: digests}, nil
}

func keepRange(clip Clip, start, end float64, reason string) assistantKeep {
	return assistantKeep{ClipID: clip.ID, SourceInMS: start, SourceOutMS: end, Reason: reason}
}

func overlapsCue(clip Clip, cues []Cue, start, end float64) bool {
	for _, cue := range cues {
		cueStart := clip.SourceInMS + cue.OffsetMS
		if start < cueStart+cue.DurationMS && end > cueStart {
			return true
		}
	}
	return false
}

func (s *Renderer) roughCutDirectory(p Project) (string, error) {
	if !renderIdentifier.MatchString(p.ID) {
		return "", errors.New("无效的工程标识")
	}
	directory := filepath.Join(s.directory, "projects", p.ID)
	real, err := filepath.EvalSymlinks(directory)
	if err != nil || real != directory || !within(s.directory, real) {
		return "", errors.New("工程目录缺失或指向外部路径")
	}
	return real, nil
}

func roughCutFile(p Project, directory string, asset Asset) (string, error) {
	file, err := filepath.Abs(asset.Path)
	if err != nil {
		return "", errors.New("素材路径不可用")
	}
	real, err := filepath.EvalSymlinks(file)
	if err != nil || !within(directory, real) {
		return "", errors.New("素材缺失或不属于当前工程")
	}
	logical, err := filepath.Abs(p.Directory)
	if err != nil {
		return "", errors.New("工程目录不可用")
	}
	expected := file
	if within(logical, file) {
		relative, _ := filepath.Rel(logical, file)
		expected = filepath.Join(directory, relative)
	}
	if real != expected {
		return "", errors.New("素材是符号链接，请重新导入")
	}
	info, err := os.Stat(real)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 1<<30 {
		return "", errors.New("素材须为不超过 1GB 的有效视频文件")
	}
	return real, nil
}

func roughCutHash(ctx context.Context, file string, asset Asset) (string, error) {
	digest, err := qualityHash(ctx, file)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil || (asset.ContentSHA256 != "" && asset.ContentSHA256 != digest) {
		return "", errors.New("素材已变化或无法读取，请重新导入后再试")
	}
	return digest, nil
}

// VerifyRoughCutSources checks staged evidence at confirmation. No analysis,
// time range recomputation, or Store write takes place during this check.
func (s *Renderer) VerifyRoughCutSources(ctx context.Context, p Project, sourceHashes map[string]string) error {
	if len(sourceHashes) == 0 || len(sourceHashes) > roughCutSourceLimit {
		return errors.New("去停顿方案缺少有效的素材记录，请重新预览")
	}
	directory, err := s.roughCutDirectory(p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	assets := make(map[string]Asset, len(p.Assets))
	for _, asset := range p.Assets {
		assets[asset.ID] = asset
	}
	for id, expected := range sourceHashes {
		asset, exists := assets[id]
		if _, err := hex.DecodeString(expected); len(expected) != 64 || err != nil || !exists || asset.Status != "ready" || asset.Kind != "video" || !asset.HasAudio {
			return errors.New("去停顿方案的素材记录已过期，请重新预览")
		}
		file, err := roughCutFile(p, directory, asset)
		if err != nil {
			return err
		}
		digest, err := roughCutHash(ctx, file, asset)
		if err != nil {
			return err
		}
		if digest != expected {
			return errors.New("源素材已变化，请重新导入并预览去停顿方案")
		}
	}
	return nil
}

func detectAudioPauses(ctx context.Context, file string, durationMS float64, options RoughCutOptions) ([]sourceInterval, error) {
	filter := fmt.Sprintf("silencedetect=noise=%ddB:d=%s,ametadata=mode=print:file=-", options.ThresholdDB, f(float64(options.MinSilenceMS)/1000))
	// Use the same first audio stream as the renderer. Output metadata is sparse
	// and separate from all codec diagnostics. No network/playlist inputs.
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi", "-t", f((durationMS+1000)/1000), "-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn", "-af", filter, "-f", "null", "-")
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, errors.New("无法读取静音检测结果")
	}
	if err := cmd.Start(); err != nil {
		return nil, errors.New("无法启动本地静音检测")
	}
	spans, scanErr := parseAudioPauses(pipe, durationMS)
	if scanErr != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if scanErr != nil {
		return nil, scanErr
	}
	if waitErr != nil {
		return nil, errors.New("无法解码素材原声，请检查视频格式或重新导入")
	}
	return spans, nil
}

func parseAudioPauses(source io.Reader, durationMS float64) ([]sourceInterval, error) {
	spans := []sourceInterval{}
	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 1024), 8<<10)
	start := -1.0
	for scanner.Scan() {
		key, value, found := strings.Cut(scanner.Text(), "=")
		if !found || (key != "lavfi.silence_start" && key != "lavfi.silence_end") {
			continue
		}
		at, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(at) || math.IsInf(at, 0) {
			return nil, errors.New("静音检测返回了无效时间")
		}
		at *= 1000
		if key == "lavfi.silence_start" {
			start = math.Max(0, at)
			continue
		}
		if start >= 0 && at > start && at <= durationMS {
			if len(spans) >= 2000 {
				return nil, errors.New("低音量区间过多，请提高最短停顿或缩小工程范围")
			}
			spans = append(spans, sourceInterval{start, at})
		}
		start = -1
	}
	if err := scanner.Err(); err != nil {
		return nil, errors.New("无法完整读取静音检测结果")
	}
	// A pending start at EOF is the trailing quiet region. It is preserved.
	return spans, nil
}

package editor

import (
	"bufio"
	"context"
	"errors"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

type SceneCut struct {
	SourceMS float64 `json:"sourceMs"`
	Score    float64 `json:"score"`
}
type SourceScenes struct {
	AssetID    string     `json:"assetId"`
	SHA256     string     `json:"sha256"`
	DurationMS float64    `json:"durationMs"`
	Cuts       []SceneCut `json:"cuts"`
	Truncated  bool       `json:"truncated"`
}
type SceneReport struct {
	Type      string         `json:"type"`
	Algorithm string         `json:"algorithm"`
	Threshold float64        `json:"threshold"`
	Sources   []SourceScenes `json:"sources"`
	Scope     string         `json:"scope"`
}

var sceneTime = regexp.MustCompile(`pts_time:([-+0-9.eE]+)`)
var sceneScore = regexp.MustCompile(`lavfi\.scene_score=([-+0-9.eE]+)`)

// DetectSourceScenes measures visual changes; no model or timeline mutation.
func DetectSourceScenes(ctx context.Context, p Project) (SceneReport, error) {
	report := SceneReport{Type: "source-scenes", Algorithm: "ffmpeg-scene-v1", Threshold: 0.30, Sources: []SourceScenes{}, Scope: "FFmpeg逐帧缩放至320像素宽，以scene>0.30检测画面切换候选；每项可回溯素材ID、内容SHA-256和源时间。不识别剧情、人物或精彩程度，不自动切割时间线。最多16份视频、全任务300个候选，达到上限明确标记。"}
	directory, err := filepath.EvalSymlinks(p.Directory)
	if err != nil {
		return report, errors.New("工程目录不可用")
	}
	assets := []Asset{}
	for _, asset := range p.Assets {
		if asset.Kind == "video" && asset.Status == "ready" {
			assets = append(assets, asset)
		}
	}
	if len(assets) == 0 || len(assets) > 16 {
		return report, errors.New("请在工程中准备1～16份可用视频后再检测场景切换")
	}
	remaining := 300
	for _, asset := range assets {
		if err = ctx.Err(); err != nil {
			return report, err
		}
		file, err := filepath.Abs(asset.Path)
		if err != nil {
			return report, errors.New("源素材路径无效")
		}
		real, err := filepath.EvalSymlinks(file)
		// Permit an alias of the workspace root (/var on macOS), while still
		// rejecting links inside the owned project directory.
		logicalDirectory, pathErr := filepath.Abs(p.Directory)
		expected := file
		if within(logicalDirectory, file) {
			relative, _ := filepath.Rel(logicalDirectory, file)
			expected = filepath.Join(directory, relative)
		}
		if err != nil || pathErr != nil || real != expected || !within(directory, real) {
			return report, errors.New("源素材缺失、是符号链接或不属于当前工程")
		}
		info, err := os.Stat(real)
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > 1<<30 {
			return report, errors.New("源视频必须是有效常规文件且不超过1GB")
		}
		digest, err := qualityHash(ctx, real)
		if err != nil {
			return report, err
		}
		if asset.ContentSHA256 != "" && asset.ContentSHA256 != digest {
			return report, errors.New("素材内容与导入时不同，请重新导入后检测")
		}
		metadata, err := probe(ctx, real, filepath.Base(real))
		if err != nil || metadata.Width <= 0 || metadata.DurationMS <= 0 {
			return report, errors.New("源视频元数据无效或文件损坏")
		}
		cuts, truncated, err := detectSceneCuts(ctx, real, metadata.DurationMS, remaining)
		if err != nil {
			return report, err
		}
		after, err := qualityHash(ctx, real)
		if err != nil || after != digest {
			return report, errors.New("检测期间源素材发生变化，请重新检测")
		}
		report.Sources = append(report.Sources, SourceScenes{AssetID: asset.ID, SHA256: digest, DurationMS: metadata.DurationMS, Cuts: cuts, Truncated: truncated})
		remaining -= len(cuts)
	}
	return report, nil
}

func parseSceneLines(source io.Reader, duration float64, limit int) ([]SceneCut, bool, error) {
	cuts := []SceneCut{}
	truncated := false
	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 4096), 256<<10)
	var at *float64
	last := -1.0
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.Contains(line, "[Parsed_metadata_") {
			continue
		}
		if match := sceneTime.FindStringSubmatch(line); len(match) == 2 {
			value, err := strconv.ParseFloat(match[1], 64)
			at = nil
			if err == nil && !math.IsNaN(value) && !math.IsInf(value, 0) {
				at = &value
			}
		}
		if match := sceneScore.FindStringSubmatch(line); len(match) == 2 && at != nil {
			score, err := strconv.ParseFloat(match[1], 64)
			ms := *at * 1000
			at = nil
			if err != nil || math.IsNaN(score) || math.IsInf(score, 0) || score <= 0.30 || score > 1 || ms <= 0 || ms >= duration || ms <= last {
				continue
			}
			last = ms
			if len(cuts) < limit {
				cuts = append(cuts, SceneCut{SourceMS: math.Round(ms*1000) / 1000, Score: score})
			} else {
				truncated = true
			}
		}
	}
	return cuts, truncated, scanner.Err()
}

func detectSceneCuts(ctx context.Context, file string, duration float64, limit int) ([]SceneCut, bool, error) {
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "info", "-xerror", "-i", file, "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", "scale=320:-2,select=gt(scene\\,0.30),metadata=print", "-fps_mode", "vfr", "-f", "null", "-")
	cmd.Stdout = io.Discard
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, false, err
	}
	if cmd.Start() != nil {
		return nil, false, errors.New("无法启动场景切换检测")
	}
	cuts, truncated, scanErr := parseSceneLines(stderr, duration, limit)
	if scanErr != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return nil, false, ctx.Err()
	}
	if scanErr != nil || waitErr != nil {
		return nil, false, errors.New("源视频完整解码或场景检测失败，未保存部分检测结果")
	}
	return cuts, truncated, nil
}

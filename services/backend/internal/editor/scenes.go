package editor

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"math"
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

const sceneCandidateLimit = 300

func sceneInputOptions() []string {
	return []string{"-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,m4v"}
}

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
	remaining := sceneCandidateLimit
	for _, asset := range assets {
		if err = ctx.Err(); err != nil {
			return report, err
		}
		scenes, err := detectAssetScenes(ctx, p, directory, asset, remaining)
		if err != nil {
			return report, err
		}
		report.Sources = append(report.Sources, scenes)
		remaining -= len(scenes.Cuts)
	}
	return report, nil
}

func detectAssetScenes(ctx context.Context, p Project, directory string, asset Asset, limit int) (SourceScenes, error) {
	file, err := roughCutFile(p, directory, asset)
	if err != nil {
		return SourceScenes{}, err
	}
	digest, err := roughCutHash(ctx, file, asset)
	if err != nil {
		return SourceScenes{}, err
	}
	metadata, err := probeWithInputOptions(ctx, file, filepath.Base(file), sceneInputOptions()...)
	if ctx.Err() != nil {
		return SourceScenes{}, ctx.Err()
	}
	if err != nil || metadata.Width <= 0 || metadata.DurationMS <= 0 {
		return SourceScenes{}, errors.New("源视频元数据无效或文件损坏")
	}
	cuts, truncated, err := detectSceneCuts(ctx, file, metadata.DurationMS, limit)
	if err != nil {
		return SourceScenes{}, err
	}
	after, err := qualityHash(ctx, file)
	if ctx.Err() != nil {
		return SourceScenes{}, ctx.Err()
	}
	if err != nil || after != digest {
		return SourceScenes{}, errors.New("检测期间源素材发生变化，请重新检测")
	}
	return SourceScenes{AssetID: asset.ID, SHA256: digest, DurationMS: metadata.DurationMS, Cuts: cuts, Truncated: truncated}, nil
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

// MeasureSceneTransitions uses the same detector inside a registered clip range.
func MeasureSceneTransitions(ctx context.Context, file string, sourceStart, duration float64) ([]SceneCut, bool, error) {
	withinRange := []string{"-ss", f(sourceStart), "-t", f(duration)}
	return inspectSceneCuts(ctx, file, withinRange, duration*1000, sceneCandidateLimit)
}

func SampleVisualFrame(ctx context.Context, file string, sourceSec, untilSec float64) ([]byte, error) {
	return sampleVisualFrame(ctx, file, sourceSec, untilSec, "960", false)
}

func SampleCoverFrame(ctx context.Context, file string, sourceSec, untilSec float64, still bool) ([]byte, error) {
	return sampleVisualFrame(ctx, file, sourceSec, untilSec, "640", still)
}

func sampleVisualFrame(ctx context.Context, file string, sourceSec, untilSec float64, size string, still bool) ([]byte, error) {
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-xerror"}
	if still {
		args = append(args, "-protocol_whitelist", "file", "-format_whitelist", "image2,png_pipe,jpeg_pipe,webp_pipe", "-i", file)
	} else {
		args = append(args, sceneInputOptions()...)
		args = append(args, "-ss", f(sourceSec), "-i", file, "-t", f(untilSec-sourceSec))
	}
	data, err := run(ctx, "ffmpeg", append(args, "-map", "0:v:0", "-an", "-sn", "-dn", "-frames:v", "1",
		"-vf", "scale="+size+":"+size+":force_original_aspect_ratio=decrease", "-q:v", "4", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1")...)
	if err != nil || len(data) > 500000 || !bytes.HasPrefix(data, []byte{0xff, 0xd8}) || !bytes.HasSuffix(data, []byte{0xff, 0xd9}) {
		return nil, errors.New("无法取得所选源范围内的关键帧")
	}
	return data, nil
}

func detectSceneCuts(ctx context.Context, file string, duration float64, limit int) ([]SceneCut, bool, error) {
	return inspectSceneCuts(ctx, file, nil, duration, limit)
}

func inspectSceneCuts(ctx context.Context, file string, inputRange []string, duration float64, limit int) ([]SceneCut, bool, error) {
	args := append([]string{"-nostdin", "-hide_banner", "-loglevel", "info", "-xerror"}, sceneInputOptions()...)
	args = append(args, inputRange...)
	args = append(args, "-i", file, "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", "scale=320:-2,select=gt(scene\\,0.30),metadata=print", "-fps_mode", "vfr", "-f", "null", "-")
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), args...)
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

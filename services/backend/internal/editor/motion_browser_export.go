package editor

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

type BrowserMotionAudio struct {
	File    string  `json:"file"`
	Role    string  `json:"role"`
	Start   float64 `json:"start"`
	End     float64 `json:"end"`
	Volume  float64 `json:"volume"`
	FadeIn  float64 `json:"fadeInSec"`
	FadeOut float64 `json:"fadeOutSec"`
	ClipGainInput
}

type BrowserMotionExport struct {
	Snapshot   json.RawMessage      `json:"snapshot"`
	UIDir      string               `json:"uiDir"`
	OutputDir  string               `json:"outputDir"`
	Width      int                  `json:"width"`
	Height     int                  `json:"height"`
	FPS        int                  `json:"fps"`
	Duration   float64              `json:"duration"`
	TargetLUFS float64              `json:"targetLufs"`
	Media      map[string]string    `json:"media"`
	Audio      []BrowserMotionAudio `json:"audio"`
	MixRanges  []MixGainRange       `json:"mixRanges"`
	Ducking    string               `json:"ducking"`
}

func (input BrowserMotionExport) validate() error {
	if !filepath.IsAbs(input.UIDir) || !filepath.IsAbs(input.OutputDir) ||
		!strings.HasPrefix(filepath.Base(input.OutputDir), "clipforge-mp4-") ||
		!json.Valid(input.Snapshot) || input.Width < 2 || input.Height < 2 ||
		input.Width%2 != 0 || input.Height%2 != 0 || max(input.Width, input.Height) > 1280 ||
		input.FPS < 1 || input.FPS > 30 || input.Duration <= 0 || input.Duration > 60 ||
		input.TargetLUFS < -30 || input.TargetLUFS > -6 || len(input.Audio) > 64 || len(input.Media) > 128 {
		return errors.New("网页导出支持 60 秒内、最长边不超过 1280 像素、最高 30 fps 的 MP4")
	}
	dir, err := os.Lstat(input.OutputDir)
	if err != nil || !dir.IsDir() || dir.Mode().Perm()&0077 != 0 {
		return errors.New("网页导出暂存目录无效")
	}
	for _, file := range input.Media {
		if info, err := os.Lstat(file); err != nil || !filepath.IsAbs(file) || !info.Mode().IsRegular() {
			return errors.New("网页导出需要可读取的已登记画面素材")
		}
	}
	for _, audio := range input.Audio {
		info, err := os.Lstat(audio.File)
		if err != nil || !filepath.IsAbs(audio.File) || !info.Mode().IsRegular() || audio.Start < 0 ||
			audio.End <= audio.Start || audio.SourceStart < 0 || audio.Volume < 0 || audio.Volume > 2 ||
			audio.FadeIn < 0 || audio.FadeOut < 0 {
			return errors.New("网页导出音轨素材或时间无效")
		}
	}
	return nil
}

func (input BrowserMotionExport) mixFilter(duration float64) (string, error) {
	filters := make([]string, 0, len(input.Audio)+1)
	var labels strings.Builder
	for index, audio := range input.Audio {
		length := audio.End - audio.Start
		chain := []string{fmt.Sprintf("atrim=start=%.6f:duration=%.6f", audio.SourceStart, length), "asetpts=PTS-STARTPTS"}
		if audio.FadeIn > 0 {
			chain = append(chain, fmt.Sprintf("afade=t=in:st=0:d=%.6f", audio.FadeIn))
		}
		fadeOut := audio.FadeOut
		if fadeOut == 0 && audio.Role == "bgm" && length >= 1.5 {
			fadeOut = math.Min(1.2, length*0.15)
		}
		if fadeOut > 0 && length > fadeOut {
			chain = append(chain, fmt.Sprintf("afade=t=out:st=%.6f:d=%.6f", length-fadeOut, fadeOut))
		}
		if audio.Role == "voice" {
			chain = append(chain, "highpass=f=80", "afftdn=nf=-25")
		}
		gain, err := ClipGainFilter(audio.ClipGainInput)
		if err != nil {
			return "", err
		}
		if gain != "" {
			chain = append(chain, gain)
		}
		chain = append(chain, fmt.Sprintf("volume=%.8f", audio.Volume), fmt.Sprintf("adelay=%.0f:all=1", audio.Start*1000))
		if audio.Role == "bgm" && input.Ducking != "" {
			chain = append(chain, input.Ducking)
		}
		label := fmt.Sprintf("[a%d]", index)
		labels.WriteString(label)
		filters = append(filters, fmt.Sprintf("[%d:a:0]%s%s", index+1, strings.Join(chain, ","), label))
	}
	master := []string{}
	if len(input.Audio) > 1 {
		master = append(master, fmt.Sprintf("amix=inputs=%d:duration=longest:normalize=0", len(input.Audio)))
	}
	mix, err := MotionMixFilter(input.MixRanges)
	if err != nil {
		return "", err
	}
	if mix != "" {
		master = append(master, mix)
	}
	master = append(master, "aresample=48000", fmt.Sprintf("apad=whole_dur=%.6f", duration), fmt.Sprintf("atrim=duration=%.6f", duration))
	filters = append(filters, labels.String()+strings.Join(master, ",")+"[aout]")
	return strings.Join(filters, ";\n"), nil
}

// RenderBrowserMotion draws the saved Motion stage frame by frame and runs the same Go
// mastering and inspection used by desktop. The caller owns the private output directory.
func RenderBrowserMotion(ctx context.Context, input BrowserMotionExport) (QualityReport, error) {
	if err := input.validate(); err != nil {
		return QualityReport{}, err
	}
	staging, err := os.MkdirTemp(input.OutputDir, ".jingxu-export-")
	if err != nil {
		return QualityReport{}, err
	}
	defer os.RemoveAll(staging)
	origin, nonce, closeServer, err := serveMotionRender(input)
	if err != nil {
		return QualityReport{}, err
	}
	defer closeServer()
	browser, err := launchMotionBrowser(ctx, staging, origin+"/?t=0&render=1&snapshot=1&renderKey="+nonce)
	if err != nil {
		return QualityReport{}, err
	}
	defer browser.close()
	if err = browser.mount(input); err != nil {
		return QualityReport{}, fmt.Errorf("无法载入网页渲染器：%w", err)
	}

	frames := int(math.Ceil(input.Duration * float64(input.FPS)))
	duration := float64(frames) / float64(input.FPS)
	audio := len(input.Audio) > 0
	encoded := filepath.Join(staging, "video.mp4")
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-f", "image2pipe", "-vcodec", "png",
		"-framerate", fmt.Sprint(input.FPS), "-i", "pipe:0"}
	for _, track := range input.Audio {
		args = append(args, "-protocol_whitelist", "file", "-format_whitelist", motionAudioInputs, "-i", track.File)
	}
	if audio {
		encoded = filepath.Join(staging, "mix.mov")
		filters, err := input.mixFilter(duration)
		if err != nil {
			return QualityReport{}, err
		}
		script := filepath.Join(staging, "audio.ffmpeg")
		if err = os.WriteFile(script, []byte(filters), 0600); err != nil {
			return QualityReport{}, err
		}
		args = append(args, "-filter_complex_script", script, "-map", "[aout]", "-c:a", "pcm_f32le")
	}
	args = append(args, "-map", "0:v:0", "-threads", "2", "-c:v", "libx264", "-preset", "veryfast",
		"-pix_fmt", "yuv420p", "-movflags", "+faststart", encoded)
	encodeCtx, cancelEncoder := context.WithCancel(ctx)
	defer cancelEncoder()
	command := exec.CommandContext(encodeCtx, binary("ffmpeg"), args...)
	pipe, err := command.StdinPipe()
	if err != nil {
		return QualityReport{}, err
	}
	if err = command.Start(); err != nil {
		return QualityReport{}, errors.New("无法启动网页 MP4 编码")
	}
	for frame := 0; frame < frames && err == nil; frame++ {
		err = browser.frame(float64(frame)/float64(input.FPS), pipe)
	}
	_ = pipe.Close()
	if err != nil {
		cancelEncoder()
	}
	waitErr := command.Wait()
	if err != nil {
		return QualityReport{}, fmt.Errorf("无法绘制视频帧：%w", err)
	}
	if waitErr != nil {
		return QualityReport{}, errors.New("网页 MP4 编码失败")
	}
	if audio {
		if err = MasterMotionMP4(ctx, encoded, input.TargetLUFS); err != nil {
			return QualityReport{}, err
		}
	}
	encoded = filepath.Join(staging, "video.mp4")
	spec := ExportQualitySpec{DurationMS: duration * 1000, Width: input.Width, Height: input.Height, FPS: float64(input.FPS), OmitAudio: !audio}
	if audio {
		spec.TargetLUFS = &input.TargetLUFS
	}
	report, err := InspectRenderedMP4(ctx, encoded, spec)
	if err != nil {
		return QualityReport{}, err
	}
	if err = ctx.Err(); err != nil {
		return QualityReport{}, err
	}
	return report, os.Rename(encoded, filepath.Join(input.OutputDir, "video.mp4"))
}

package editor

import (
	"context"
	"errors"
	"os"
	"os/exec"
)

// RenderVideoStill decodes a registered source frame at its original resolution.
func RenderVideoStill(ctx context.Context, source string, sourceSec float64, destination string) error {
	args := append([]string{"-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-y"}, sceneInputOptions()...)
	// Decode from the previous keyframe and sample the picture displayed at the
	// requested millisecond. Accurate input seek alone can skip to the next frame.
	args = append(args, "-ss", f(sourceSec), "-noaccurate_seek", "-i", source, "-map", "0:v:0",
		"-an", "-sn", "-dn", "-vf", "fps=fps=1000:start_time=0:round=up",
		"-frames:v", "1", "-c:v", "png", "-threads", "1", "-update", "1", destination)
	if err := exec.CommandContext(ctx, binary("ffmpeg"), args...).Run(); err != nil {
		return errors.New("无法解码当前源画面，请检查素材或移动播放头")
	}
	if info, err := os.Stat(destination); err != nil || info.Size() <= 0 || info.Size() > 96<<20 {
		return errors.New("定格帧无法读取或超过文件大小限制")
	}
	return nil
}

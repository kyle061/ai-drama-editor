package editor

import (
	"context"
	"errors"
	"math"
	"os"
	"os/exec"
	"strconv"
)

func RenderClipSpeed(ctx context.Context, source, destination string, in, duration, outputDuration float64, fps int, hasAudio bool) error {
	rate := duration / outputDuration
	args := append([]string{"-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-y"}, sceneInputOptions()...)
	args = append(args, "-ss", f(in), "-t", f(duration), "-i", source, "-map", "0:v:0", "-sn", "-dn",
		"-vf", "setpts=(PTS-STARTPTS)/"+f(rate)+",fps="+strconv.Itoa(fps)+":start_time=0,tpad=stop_mode=clone:stop_duration=1,scale=trunc(iw/2)*2:trunc(ih/2)*2",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p")
	if hasAudio {
		// Two smaller atempo stages keep pitch and support rounded frame lengths.
		tempo := "atempo=" + f(math.Sqrt(rate))
		args = append(args, "-map", "0:a:0", "-af", "asetpts=PTS-STARTPTS,"+tempo+","+tempo+",apad",
			"-c:a", "aac", "-b:a", "192k")
	} else {
		args = append(args, "-an")
	}
	args = append(args, "-t", f(outputDuration), "-fs", "2147483648", "-movflags", "+faststart", destination)
	if err := exec.CommandContext(ctx, binary("ffmpeg"), args...).Run(); err != nil {
		return errors.New("无法变速当前视频，请检查源文件")
	}
	info, err := os.Stat(destination)
	if err != nil || info.Size() <= 0 || info.Size() >= 2<<30 {
		return errors.New("变速视频未生成或超过 2 GB")
	}
	asset, err := probe(ctx, destination, "clip.mp4")
	if err != nil || asset.Width <= 0 || asset.Height <= 0 || asset.HasAudio != hasAudio ||
		math.Abs(asset.DurationMS/1000-outputDuration) > (1/float64(fps))+0.001 {
		return errors.New("变速后的时长、画面或音轨检查失败")
	}
	return nil
}

package editor

import (
	"context"
	"errors"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

const motionTruePeakCeiling = -2.0 // Leave headroom for AAC encoding.

var motionMixInputOptions = []string{"-protocol_whitelist", "file", "-format_whitelist", "mov"}

func measureMotionMix(ctx context.Context, file string) (loudnessReading, error) {
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "info", "-xerror"}
	args = append(args, motionMixInputOptions...)
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), append(args, "-i", file,
		"-map", "0:a:0", "-vn", "-af", "ebur128=peak=true", "-f", "null", "-")...)
	stderr, err := cmd.StderrPipe()
	if err != nil || cmd.Start() != nil {
		return loudnessReading{}, errors.New("无法启动成片响度测量")
	}
	reading := readLoudness(stderr)
	if reading.err != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return loudnessReading{}, ctx.Err()
	}
	if waitErr != nil || reading.err != nil {
		return loudnessReading{}, errors.New("无法测量完整混音的响度")
	}
	return reading, nil
}

// MasterMotionMP4 reads the lossless mix staged by Electron. Apply one gain to
// the complete audio stream so relative clip levels and the ducking envelope
// survive, and copy the encoded video stream without recompression.
func MasterMotionMP4(ctx context.Context, file string, targetLUFS float64) error {
	dir := filepath.Dir(file)
	if !filepath.IsAbs(file) || filepath.Base(file) != "mix.mov" ||
		!strings.HasPrefix(filepath.Base(dir), ".jingxu-export-") ||
		math.IsNaN(targetLUFS) || targetLUFS < -30 || targetLUFS > -6 {
		return errors.New("成片混音文件或响度目标无效")
	}
	directory, dirErr := os.Lstat(dir)
	info, fileErr := os.Lstat(file)
	if dirErr != nil || !directory.IsDir() || fileErr != nil || !info.Mode().IsRegular() || info.Size() == 0 {
		return errors.New("成片混音文件不可读")
	}
	probe, err := probeWithInputOptions(ctx, file, "mix.mov", motionMixInputOptions...)
	if err != nil || probe.VideoCodec != "h264" || probe.AudioCodec != "pcm_f32le" {
		return errors.New("成片混音必须包含 H.264 视频和无损浮点音频")
	}
	loudness, err := measureMotionMix(ctx, file)
	if err != nil {
		return err
	}
	gain := 0.0
	if loudness.truePeak != nil {
		peakHeadroom := motionTruePeakCeiling - *loudness.truePeak
		gain = math.Min(0, peakHeadroom)
		if loudness.integrated != nil {
			gain = math.Min(targetLUFS-*loudness.integrated, peakHeadroom)
		}
	} else if loudness.integrated != nil {
		return errors.New("无法测得混音真峰值")
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	output := filepath.Join(dir, "video.mp4")
	reservation, err := os.OpenFile(output, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0666)
	if err != nil {
		return errors.New("无法创建暂存 MP4")
	}
	if err := reservation.Close(); err != nil {
		_ = os.Remove(output)
		return errors.New("无法关闭暂存 MP4")
	}

	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-y"}
	args = append(args, motionMixInputOptions...)
	filter := "volume=" + strconv.FormatFloat(gain, 'f', 3, 64) + "dB"
	_, err = run(ctx, "ffmpeg", append(args, "-i", file, "-map", "0:v:0", "-map", "0:a:0",
		"-c:v", "copy", "-af", filter, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output)...)
	if err != nil {
		_ = os.Remove(output)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("成片响度校准或 AAC 封装失败")
	}
	return nil
}

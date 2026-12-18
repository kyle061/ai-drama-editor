package editor

import (
	"context"
	"errors"
	"os/exec"
)

const motionAudioInputs = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mp3,wav,aac,ogg,flac"

type MotionTrackLevels struct {
	IntegratedLUFS  *float64 `json:"integratedLufs"`
	TruePeakDBTP    *float64 `json:"truePeakDbtp"`
	LoudnessRangeLU *float64 `json:"loudnessRangeLu"`
}

// MeasureMotionTrackLevels measures the used source range and its clip gain
// before fades, ducking and mixing.
func MeasureMotionTrackLevels(ctx context.Context, file string, input ClipGainInput, duration, volume float64) (MotionTrackLevels, error) {
	curve, err := ClipGainFilter(input)
	if err != nil {
		return MotionTrackLevels{}, err
	}
	filter := "volume=" + f(volume) + ",ebur128=peak=true"
	if curve != "" {
		filter = "asetpts=PTS-STARTPTS," + curve + "," + filter
	}
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-nostats", "-loglevel", "info", "-xerror",
		"-protocol_whitelist", "file", "-format_whitelist", motionAudioInputs,
		"-ss", f(input.SourceStart), "-t", f(duration), "-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn",
		"-af", filter, "-f", "null", "-")
	stderr, err := cmd.StderrPipe()
	if err != nil || cmd.Start() != nil {
		return MotionTrackLevels{}, errors.New("无法启动音轨响度检测")
	}
	reading := readLoudness(stderr)
	if reading.err != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return MotionTrackLevels{}, ctx.Err()
	}
	if waitErr != nil || reading.err != nil {
		return MotionTrackLevels{}, errors.New("无法解码音轨的源范围")
	}
	if duration < 3 || reading.integrated == nil {
		reading.rangeLU = nil
	}
	return MotionTrackLevels{IntegratedLUFS: reading.integrated, TruePeakDBTP: reading.truePeak, LoudnessRangeLU: reading.rangeLU}, nil
}

package editor

import (
	"context"
	"errors"
	"os/exec"
)

const motionAudioInputs = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mp3,wav,aac,ogg,flac"

// MeasureMotionTrackPeak measures one used source range at its current gain,
// before fades, ducking and mixing. A nil peak represents digital silence.
func MeasureMotionTrackPeak(ctx context.Context, file string, in, duration, volume float64) (*float64, error) {
	levels, err := MeasureMotionTrackLevels(ctx, file, in, duration, volume)
	return levels.TruePeakDBTP, err
}

type MotionTrackLevels struct {
	IntegratedLUFS  *float64 `json:"integratedLufs"`
	TruePeakDBTP    *float64 `json:"truePeakDbtp"`
	LoudnessRangeLU *float64 `json:"loudnessRangeLu"`
}

func MeasureMotionTrackLevels(ctx context.Context, file string, in, duration, volume float64) (MotionTrackLevels, error) {
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-nostats", "-loglevel", "info", "-xerror",
		"-protocol_whitelist", "file", "-format_whitelist", motionAudioInputs,
		"-ss", f(in), "-t", f(duration), "-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn",
		"-af", "volume="+f(volume)+",ebur128=peak=true", "-f", "null", "-")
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

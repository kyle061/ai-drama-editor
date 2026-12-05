package editor

import (
	"context"
	"fmt"
	"math"
	"os/exec"
)

// MeasureVoiceActivity identifies audible portions of a user-designated voice
// track. The intervals are relative to its trimmed audio, not transcription.
func MeasureVoiceActivity(ctx context.Context, file string, input ClipGainInput, duration, volume, fadeIn, fadeOut float64) ([]PauseSpan, error) {
	// Normalize timestamps exactly as the desktop mix does after trimming.
	filter := fmt.Sprintf("atrim=start=%s:duration=%s,asetpts=PTS-STARTPTS", f(input.SourceStart), f(duration))
	if fadeIn > 0 {
		filter += fmt.Sprintf(",afade=t=in:st=0:d=%s", f(fadeIn))
	}
	if fadeOut > 0 && duration > fadeOut {
		filter += fmt.Sprintf(",afade=t=out:st=%s:d=%s", f(duration-fadeOut), f(fadeOut))
	}
	filter += ",highpass=f=80,afftdn=nf=-25"
	curve, err := ClipGainFilter(input)
	if err != nil {
		return nil, err
	}
	if curve != "" {
		filter += "," + curve
	}
	filter += fmt.Sprintf(",volume=%s,apad=whole_dur=%s,atrim=duration=%s,silencedetect=noise=-38dB:d=0.22,ametadata=mode=print:file=-", f(volume), f(duration), f(duration))
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error",
		"-xerror", "-protocol_whitelist", "file", "-format_whitelist", motionAudioInputs,
		"-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn", "-af", filter, "-f", "null", "-")
	durationMS := duration * 1000
	quiet, err := scanQuietIntervals(ctx, cmd, durationMS, true)
	if err != nil {
		return nil, err
	}
	var cursor float64
	active := make([]PauseSpan, 0, len(quiet)+1)
	for _, span := range quiet {
		if span.start > cursor {
			active = append(active, PauseSpan{StartMS: cursor, EndMS: math.Min(durationMS, span.start)})
		}
		cursor = span.end
	}
	if cursor < durationMS {
		active = append(active, PauseSpan{StartMS: cursor, EndMS: durationMS})
	}
	return active, nil
}

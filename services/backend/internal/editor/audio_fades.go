package editor

import (
	"math"
	"strconv"
)

func atempoFilter(speed float64) string {
	if speed <= 0 || math.IsNaN(speed) || math.IsInf(speed, 0) || math.Abs(speed-1) < 1e-9 {
		return ""
	}
	parts := []string{}
	for speed > 2 {
		parts = append(parts, "atempo=2")
		speed /= 2
	}
	for speed < 0.5 {
		parts = append(parts, "atempo=0.5")
		speed /= 0.5
	}
	if math.Abs(speed-1) > 1e-9 {
		parts = append(parts, "atempo="+strconv.FormatFloat(speed, 'f', 6, 64))
	}
	result := ""
	for _, part := range parts {
		result += "," + part
	}
	return result
}

// Audio effects are relative to the trimmed clip, before its timeline delay.
// Explicitly reset PTS: input seeking must not shift the fade envelope.
func audioFilter(c Clip) string {
	filter := "asetpts=PTS-STARTPTS" + atempoFilter(c.SpeedValue()) + ",volume=" + f(c.Volume)
	if c.AudioFadeInMS > 0 {
		filter += ",afade=t=in:st=0:d=" + f(c.AudioFadeInMS/1000) + ":curve=tri"
	}
	if c.AudioFadeOutMS > 0 {
		filter += ",afade=t=out:st=" + f((c.Duration()-c.AudioFadeOutMS)/1000) + ":d=" + f(c.AudioFadeOutMS/1000) + ":curve=tri"
	}
	return filter
}

package editor

import (
	"context"
	encoding "encoding/binary"
	"errors"
	"math"
	"sort"
	"strconv"
)

const MaxMusicScanSec = 600

type MusicOnsets struct {
	Beats       []float64 `json:"beats"`
	BPM         int       `json:"bpm"`
	DurationSec float64   `json:"durationSec"`
}

// MeasureMusicOnsets locates energy attacks in the actual decoded soundtrack.
// Tempo describes the candidates; it does not extrapolate a beat grid.
func MeasureMusicOnsets(ctx context.Context, file string) (MusicOnsets, error) {
	const rate = 16000
	raw, err := run(ctx, "ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe",
		"-i", file, "-map", "0:a:0", "-t", strconv.Itoa(MaxMusicScanSec), "-vn",
		"-ac", "1", "-ar", strconv.Itoa(rate), "-f", "f32le", "pipe:1")
	if err != nil {
		return MusicOnsets{}, errors.New("无法解码背景音乐，请核对音频素材")
	}
	return measureOnsets(raw, rate), nil
}

func measureOnsets(raw []byte, rate int) MusicOnsets {
	const hopSec = .01
	hop := rate / 100
	count := len(raw) / 4 / hop
	result := MusicOnsets{Beats: []float64{}, DurationSec: float64(len(raw)/4) / float64(rate)}
	flux := make([]float64, count)
	prefix := make([]float64, count+1)
	previous := 0.0
	for i := 0; i < count; i++ {
		energy := 0.0
		for j := 0; j < hop; j++ {
			sample := float64(math.Float32frombits(encoding.LittleEndian.Uint32(raw[(i*hop+j)*4:])))
			energy += sample * sample
		}
		level := math.Sqrt(energy / float64(hop))
		if i > 0 {
			flux[i] = math.Max(0, level-previous)
		}
		previous = level
		prefix[i+1] = prefix[i] + flux[i]
	}
	last := -.25
	for i := 1; i+1 < count; i++ {
		cur := flux[i]
		if cur < .012 || cur < flux[i-1] || cur < flux[i+1] {
			continue
		}
		a, b := max(0, i-24), min(count, i+25)
		mean := (prefix[b] - prefix[a]) / float64(b-a)
		at := float64(i) * hopSec
		if cur > mean*1.65 && at-last >= .249 {
			result.Beats = append(result.Beats, at)
			last = at
		}
	}
	intervals := []float64{}
	for i := 1; i < len(result.Beats); i++ {
		delta := result.Beats[i] - result.Beats[i-1]
		if delta >= .25 && delta <= 1.5 {
			intervals = append(intervals, delta)
		}
	}
	if len(intervals) > 0 {
		sort.Float64s(intervals)
		result.BPM = int(math.Round(60 / intervals[len(intervals)/2]))
	}
	return result
}

func MediaSHA256(ctx context.Context, file string) (string, error) {
	return qualityHash(ctx, file)
}

package motion

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"time"

	"auto-studio/backend/internal/editor"
)

type TrackPeakInput struct {
	editor.ClipGainInput
	ID       string  `json:"id"`
	Src      string  `json:"src"`
	Duration float64 `json:"durationSec"`
	Volume   float64 `json:"volume"`
}

type TrackPeak struct {
	TruePeakDBTP *float64 `json:"truePeakDbtp"`
	SaferVolume  *float64 `json:"saferVolume,omitempty"`
}

func (s *Store) MeasureTrackPeaks(ctx context.Context, tracks []TrackPeakInput) (map[string]TrackPeak, error) {
	if len(tracks) > 6 {
		return nil, errors.New("单次最多检测六条音轨")
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		assets[asset.URL] = asset
	}
	result := map[string]TrackPeak{}
	for _, track := range tracks {
		if ctx.Err() != nil {
			return result, nil
		}
		if track.ID == "" || track.SourceStart < 0 || track.Duration <= 0 || track.Duration > 1200 ||
			track.Volume <= 0 || track.Volume > 2 {
			continue
		}
		asset := assets[track.Src]
		var probe struct {
			HasAudio bool    `json:"hasAudio"`
			Duration float64 `json:"durationSec"`
		}
		if json.Unmarshal(asset.Probe, &probe) != nil || !probe.HasAudio ||
			track.SourceStart+track.Duration > probe.Duration+0.025 {
			continue
		}
		file, err := s.registeredMediaFile(asset, asset.SHA256, errors.New("音轨素材不可用"))
		if err != nil {
			continue
		}
		levels, err := editor.MeasureMotionTrackLevels(ctx, file, track.ClipGainInput, track.Duration, track.Volume)
		peak := levels.TruePeakDBTP
		if err != nil {
			continue
		}
		measurement := TrackPeak{TruePeakDBTP: peak}
		if peak != nil && *peak > -1 {
			gain := track.Volume * math.Pow(10, (-2-*peak)/20)
			safer := math.Floor(gain*1000) / 1000
			measurement.SaferVolume = &safer
		}
		result[track.ID] = measurement
	}
	return result, nil
}

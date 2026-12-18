package editor

import "math"

// OpeningMusicPlan describes an editable use of a bundled music preset.
type OpeningMusicPlan struct {
	PresetID          string  `json:"presetId"`
	End               float64 `json:"end"`
	SourceDurationSec float64 `json:"sourceDurationSec"`
	Volume            float64 `json:"volume"`
	FadeInSec         float64 `json:"fadeInSec"`
	FadeOutSec        float64 `json:"fadeOutSec"`
}

func openingMusicPlan(firstSignalMS float64, spec ExportQualitySpec) *OpeningMusicPlan {
	// The bundled preset generator covers up to three minutes.
	if !spec.MixReview || firstSignalMS > 180_000 || firstSignalMS >= spec.DurationMS {
		return nil
	}
	end := firstSignalMS / 1000
	return &OpeningMusicPlan{
		PresetID: "warm-story", End: end, SourceDurationSec: math.Max(2, math.Ceil(firstSignalMS/100)/10),
		Volume: 0.35, FadeInSec: 0.12, FadeOutSec: math.Min(0.35, math.Floor(firstSignalMS/5)/1000),
	}
}

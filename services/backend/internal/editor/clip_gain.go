package editor

import (
	"errors"
	"fmt"
	"math"
	"strconv"
)

type ClipGainPoint struct {
	SourceTime float64 `json:"sourceTime"`
	Gain       float64 `json:"gain"`
}

type ClipGainInput struct {
	SourceStart float64         `json:"sourceStart"`
	GainPoints  []ClipGainPoint `json:"gainPoints"`
}

func validateClipGain(input ClipGainInput) error {
	if len(input.GainPoints) > 64 || !(input.SourceStart >= 0) || math.IsInf(input.SourceStart, 0) {
		return errors.New("音量曲线超出有效范围")
	}
	previous := -1.0
	for _, point := range input.GainPoints {
		if !(point.SourceTime > previous && point.Gain >= 0 && point.Gain <= 1) || math.IsInf(point.SourceTime, 0) {
			return errors.New("音量点必须按源时间递增，且音量介于 0% 至 100%")
		}
		previous = point.SourceTime
	}
	return nil
}

// ClipGainFilter runs after atrim and timestamp reset. Positions are absolute
// source seconds so moving or trimming a clip keeps the same audio envelope.
func ClipGainFilter(input ClipGainInput) (string, error) {
	if err := validateClipGain(input); err != nil {
		return "", err
	}
	points := input.GainPoints
	if len(points) == 0 {
		return "", nil
	}
	number := func(value float64) string { return strconv.FormatFloat(value, 'g', -1, 64) }
	var build func([]ClipGainPoint) string
	build = func(segment []ClipGainPoint) string {
		if len(segment) > 2 {
			middle := len(segment) / 2
			return fmt.Sprintf("if(lt(t,%s),%s,%s)", number(segment[middle].SourceTime-input.SourceStart),
				build(segment[:middle+1]), build(segment[middle:]))
		}
		a := segment[0]
		if len(segment) == 1 || a.Gain == segment[1].Gain {
			return number(a.Gain)
		}
		b := segment[1]
		return fmt.Sprintf("%s+(%s)*clip((t-(%s))/%s,0,1)", number(a.Gain), number(b.Gain-a.Gain),
			number(a.SourceTime-input.SourceStart), number(b.SourceTime-a.SourceTime))
	}
	// Keep the input layout through downstream complex filters such as delay and pad.
	return "aeval='val(ch)*(" + build(points) + ")':c=same,aresample=async=0", nil
}

// RetimeClipGain changes the source clock when a clip becomes a new asset.
func RetimeClipGain(input ClipGainInput, duration, factor float64) ([]ClipGainPoint, error) {
	if err := validateClipGain(input); err != nil {
		return nil, err
	}
	in, out := input.SourceStart, input.SourceStart+duration
	result := make([]ClipGainPoint, 0, len(input.GainPoints))
	for i, point := range input.GainPoints {
		if i > 0 {
			prev := input.GainPoints[i-1]
			for _, edge := range []float64{in, out} {
				if prev.SourceTime < edge && edge < point.SourceTime {
					ratio := (edge - prev.SourceTime) / (point.SourceTime - prev.SourceTime)
					result = append(result, ClipGainPoint{(edge - in) * factor, prev.Gain + (point.Gain-prev.Gain)*ratio})
				}
			}
		}
		if point.SourceTime >= in && point.SourceTime <= out {
			result = append(result, ClipGainPoint{(point.SourceTime - in) * factor, point.Gain})
		}
	}
	if len(result) == 0 && len(input.GainPoints) > 0 {
		point := input.GainPoints[0]
		if point.SourceTime < in {
			point = input.GainPoints[len(input.GainPoints)-1]
		}
		result = append(result, ClipGainPoint{0, point.Gain})
	}
	return result, nil
}

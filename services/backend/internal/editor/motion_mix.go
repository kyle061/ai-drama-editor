package editor

import (
	"errors"
	"fmt"
	"math"
	"sort"
)

type MixGainRange struct {
	Start    float64 `json:"start"`
	End      float64 `json:"end"`
	Decibels float64 `json:"decibels"`
}

// MotionMixFilter applies an absolute timeline envelope to the sum of all
// tracks, before the final whole-program loudness calibration.
func MotionMixFilter(ranges []MixGainRange) (string, error) {
	if len(ranges) == 0 {
		return "", nil
	}
	if len(ranges) > 32 {
		return "", errors.New("成片最多保存 32 个音量调整区间")
	}
	sorted := append([]MixGainRange(nil), ranges...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Start < sorted[j].Start })
	previousEnd := 0.0
	for _, item := range sorted {
		if !(item.Start >= previousEnd && item.End-item.Start >= .05 && !math.IsInf(item.End, 0) &&
			item.Decibels >= -12 && item.Decibels < 0) {
			return "", errors.New("成片音量区间无效或重叠")
		}
		previousEnd = item.End
	}
	var build func([]MixGainRange) string
	build = func(items []MixGainRange) string {
		if len(items) > 1 {
			middle := len(items) / 2
			return fmt.Sprintf("if(lt(t,%.6f),%s,%s)", items[middle].Start, build(items[:middle]), build(items[middle:]))
		}
		item := items[0]
		fade := math.Min(.08, (item.End-item.Start)/2)
		amount := 1 - math.Pow(10, item.Decibels/20)
		return fmt.Sprintf("1-%.9f*clip(min(t-%.6f,%.6f-t)/%.6f,0,1)", amount, item.Start, item.End, fade)
	}
	return "aeval='val(ch)*(" + build(sorted) + ")':c=same", nil
}

type mixLevelRange struct {
	startMS, endMS, db float64
	windows            int
}

func appendMixWindow(ranges []mixLevelRange, start, end, energy float64) []mixLevelRange {
	db := -120.0
	if energy > 0 {
		db = 10 * math.Log10(energy)
	}
	if n := len(ranges); n > 0 && math.Abs(ranges[n-1].db-db) < 5 {
		last := &ranges[n-1]
		last.db += (db - last.db) / float64(last.windows+1)
		last.endMS = end
		last.windows++
		return ranges
	}
	return append(ranges, mixLevelRange{startMS: start, endMS: end, db: db, windows: 1})
}

func mixBalanceFindings(scan audioScan, durationMS float64) []QualityFinding {
	var result []QualityFinding
	for i, segment := range scan.mixLevels {
		if segment.windows < 3 || segment.db < -44 {
			continue
		}
		reference := math.Inf(-1)
		for _, neighbor := range []int{i - 1, i + 1} {
			if neighbor >= 0 && neighbor < len(scan.mixLevels) {
				adjacent := scan.mixLevels[neighbor]
				if adjacent.windows >= 3 && adjacent.db >= -48 && segment.db-adjacent.db >= 8 {
					reference = math.Max(reference, adjacent.db)
				}
			}
		}
		if math.IsInf(reference, -1) {
			continue
		}
		start := math.Max(0, math.Round(segment.startMS+scan.StartMS))
		end := math.Min(durationMS, math.Round(segment.endMS+scan.StartMS))
		if end-start < 650 {
			continue
		}
		delta := math.Round((segment.db-reference)*10) / 10
		gain := -math.Min(12, delta)
		result = append(result, QualityFinding{
			Code: "audio_mix_jump", Severity: "warning",
			Message: fmt.Sprintf("这段成片音量比相邻有声段高约 %.1f dB，可降低 %.1f dB。", delta, -gain),
			StartMS: &start, EndMS: &end, GainDB: &gain,
		})
	}
	return result
}

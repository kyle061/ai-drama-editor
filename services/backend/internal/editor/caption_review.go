package editor

import "math"

type CaptionSample struct {
	Frame     int         `json:"frame"`
	CueID     string      `json:"cueId"`
	Box       [4]float64  `json:"box"`
	TextBoxes [][]float64 `json:"textBoxes"`
}

type CaptionCheckSpec struct {
	Requested int             `json:"requested"`
	Samples   []CaptionSample `json:"samples"`
}

type CaptionReviewCoverage struct {
	Requested int `json:"requested"`
	Captured  int `json:"captured"`
	Scanned   int `json:"scanned"`
}

func reviewCaptionSamples(spec ExportQualitySpec) (CaptionReviewCoverage, []QualityFinding) {
	check := spec.CaptionCheck
	coverage := CaptionReviewCoverage{Requested: check.Requested}
	if check.Requested < 1 || check.Requested > 32 || len(check.Samples) > check.Requested {
		return coverage, nil
	}
	var samples []CaptionSample
	seen := map[int]bool{}
	for _, sample := range check.Samples {
		if sample.Frame < 0 || float64(sample.Frame)*1000/spec.FPS >= spec.DurationMS ||
			sample.CueID == "" || len(sample.CueID) > 256 || seen[sample.Frame] || !validCaptionBox(sample.Box) {
			continue
		}
		seen[sample.Frame] = true
		samples = append(samples, sample)
	}
	coverage.Captured = len(samples)
	findings, scanned := captionFindings(spec.FPS, samples)
	coverage.Scanned = scanned
	return coverage, findings
}

func validCaptionBox(box [4]float64) bool {
	for _, value := range box {
		if math.IsNaN(value) || math.IsInf(value, 0) || math.Abs(value) > 4 {
			return false
		}
	}
	return box[2] > 0 && box[3] > 0
}

func captionFindings(fps float64, samples []CaptionSample) ([]QualityFinding, int) {
	findings := make([]QualityFinding, 0)
	scanned := 0
	seen := map[[2]string]bool{}
	add := func(sample CaptionSample, code, message string) {
		key := [2]string{sample.CueID, code}
		if seen[key] {
			return
		}
		seen[key] = true
		at := math.Round(float64(sample.Frame) * 1000 / fps)
		findings = append(findings, QualityFinding{Code: code, Severity: "warning", Message: message, StartMS: &at})
	}
	for _, sample := range samples {
		box := sample.Box
		if box[0] < 0.04 || box[1] < 0.04 || box[0]+box[2] > 0.96 || box[1]+box[3] > 0.96 {
			add(sample, "caption_safe_area", "字幕可能超出画面安全区，请检查完整显示。")
		}
		if sample.TextBoxes == nil || len(sample.TextBoxes) > 160 {
			continue
		}
		scanned++
		for _, text := range sample.TextBoxes {
			if len(text) != 4 || text[2] < 0.005 || text[3] < 0.006 || text[2] > 1 || text[3] > 1 {
				continue
			}
			width := math.Min(box[0]+box[2], text[0]+text[2]) - math.Max(box[0], text[0])
			height := math.Min(box[1]+box[3], text[1]+text[3]) - math.Max(box[1], text[1])
			if width > 0 && height > 0 && width*height >= 0.30*text[2]*text[3] {
				add(sample, "caption_text_overlap", "字幕与画面文字有重叠，请定位复核。")
				break
			}
		}
	}
	return findings, scanned
}

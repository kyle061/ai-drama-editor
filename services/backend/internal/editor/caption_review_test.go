package editor

import "testing"

func TestCaptionReviewReportsActualOverlapAndCoverage(t *testing.T) {
	frames := []CaptionSample{
		{Frame: 24, CueID: "shown", Box: [4]float64{0.2, .79, .6, .11}},
		{Frame: 36, CueID: "shown", Box: [4]float64{0.2, .79, .6, .11}},
		{Frame: 48, CueID: "clear", Box: [4]float64{0.2, .79, .6, .11}},
		{Frame: 72, CueID: "outside", Box: [4]float64{0, .86, .9, .15}},
	}
	recognized := [][][]float64{
		{{0.3, .78, .24, .06}},
		{{0.3, .78, .24, .06}},
		{{0.3, .22, .24, .06}},
		nil,
	}
	for i := range frames {
		frames[i].TextBoxes = recognized[i]
	}
	findings, scanned := captionFindings(24, frames)
	if scanned != 3 || len(findings) != 2 {
		t.Fatalf("coverage %d, findings %+v", scanned, findings)
	}
	if first := findings[0]; first.Code != "caption_text_overlap" || first.StartMS == nil || *first.StartMS != 1000 {
		t.Fatalf("incorrect collision position: %+v", first)
	}
	if second := findings[1]; second.Code != "caption_safe_area" || second.StartMS == nil || *second.StartMS != 3000 {
		t.Fatalf("incorrect out-of-bounds position: %+v", second)
	}
}

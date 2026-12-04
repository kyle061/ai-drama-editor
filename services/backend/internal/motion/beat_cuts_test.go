package motion

import (
	"math"
	"testing"
)

func TestMeasuredBeatCutsUseSourceTrimAndProjectFrames(t *testing.T) {
	req := BeatCutRequest{
		FPS:   24,
		Music: BeatClip{PauseRange: PauseRange{Start: .25, End: 3.8}, SourceStart: .3},
		Media: []BeatClip{
			{ID: "left", AssetID: "red", IsVideo: true, PauseRange: PauseRange{Start: 0, End: 2.15}},
			{ID: "right", AssetID: "blue", IsVideo: true, SourceStart: .4, PauseRange: PauseRange{Start: 2.15, End: 4}},
			{ID: "separate", PauseRange: PauseRange{Start: 4.04, End: 5}},
		},
		Motion: []BeatClip{
			{ID: "word", Protected: true, PauseRange: PauseRange{Start: 0, End: 2.15}},
			{ID: "effect", PauseRange: PauseRange{Start: 2.15, End: 4}},
		},
	}
	source := []float64{.05, .35, .85, 1.35, 1.85, 2.35, 2.85, 3.35, 3.85}
	durations := map[string]float64{"red": 4, "blue": 4}
	cuts := planBeatCuts(req, source, durations)
	frame := 55.0 / 24
	if len(cuts) != 1 || cuts[0].LeftID != "left" || cuts[0].RightID != "right" || cuts[0].AtSec != frame ||
		math.Abs(cuts[0].BeatSec-2.3) > .000001 {
		t.Fatalf("did not use the measured cut nearest a valid output frame: %+v", cuts)
	}
	req.Media[0].End, req.Media[1].Start = frame, frame
	req.Media[1].SourceStart += frame - 2.15
	if repeated := planBeatCuts(req, source, durations); len(repeated) != 0 {
		t.Fatalf("repeating the operation moved a cut already on the beat frame: %+v", repeated)
	}
}

func TestMeasuredBeatCutsRespectDialogueAndSourceHandles(t *testing.T) {
	req := BeatCutRequest{
		FPS:   24,
		Music: BeatClip{PauseRange: PauseRange{Start: 0, End: 4}},
		Media: []BeatClip{
			{ID: "left", AssetID: "red", IsVideo: true, HasOriginalAudio: true, PauseRange: PauseRange{Start: 0, End: 2}},
			{ID: "right", AssetID: "blue", IsVideo: true, PauseRange: PauseRange{Start: 2, End: 4}},
		},
	}
	source := []float64{1.83, 2.18}
	durations := map[string]float64{"red": 2.05, "blue": 4}
	if got := planBeatCuts(req, source, durations); len(got) != 0 {
		t.Fatalf("extended a clip beyond its source bounds: %+v", got)
	}
	durations["red"] = 4
	req.Dialogue = []PauseRange{{Start: 2.04, End: 2.19}}
	if got := planBeatCuts(req, source, durations); len(got) != 0 {
		t.Fatalf("changed the picture's original audio through spoken dialogue: %+v", got)
	}
	req.Media[0].HasOriginalAudio = false
	if got := planBeatCuts(req, source, durations); len(got) != 1 || got[0].AtSec <= 2 {
		t.Fatalf("independent narration blocked a silent B-roll cut: %+v", got)
	}
}

package motion

import (
	"math"
	"testing"

	"auto-studio/backend/internal/editor"
)

func TestPhotoStorySelectsMeasuredFramesForFiveOrderedSlots(t *testing.T) {
	var beats []float64
	for i := 0; i < 25; i++ {
		beats = append(beats, .35+float64(i)*.5)
	}
	plan, err := planPhotoStory(editor.MusicOnsets{Beats: beats, DurationSec: 10.01, BPM: 120}, 24)
	if err != nil {
		t.Fatal(err)
	}
	wantFrames := []int{0, 44, 92, 140, 188, 240}
	if len(plan.Slots) != 5 || len(plan.CutBeats) != 4 || plan.DurationSec != 10 ||
		plan.Beats[len(plan.Beats)-1] >= plan.DurationSec {
		t.Fatalf("incorrect photo story span: %+v", plan)
	}
	for i, slot := range plan.Slots {
		if slot.Start*24 != float64(wantFrames[i]) || slot.End*24 != float64(wantFrames[i+1]) {
			t.Fatalf("slot %d was not cut to the expected frame: %+v", i, slot)
		}
		if i > 0 && math.Abs(slot.Start-plan.CutBeats[i-1]) > .5/24 {
			t.Fatalf("slot %d did not begin on the closest frame to the beat", i)
		}
	}
}

func TestPhotoStoryRejectsMusicWithoutFourUsableBeats(t *testing.T) {
	for _, input := range []editor.MusicOnsets{
		{DurationSec: 14},
		{DurationSec: 2.5, Beats: []float64{.5, 1, 1.5, 2}},
		{DurationSec: 14, Beats: []float64{.8, 1.1, 1.5, 1.8}},
	} {
		if _, err := planPhotoStory(input, 30); err == nil {
			t.Fatalf("accepted music without room for four measured cuts: %+v", input)
		}
	}
}

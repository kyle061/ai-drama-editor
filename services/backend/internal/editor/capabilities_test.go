package editor

import (
	"encoding/json"
	"testing"
)

func TestEditingCapabilitiesAreAtomicAndKeepCueRanges(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	p.Clips = append(p.Clips, Clip{ID: "second", AssetID: "asset", Track: "video", TimelineInMS: 5000, SourceOutMS: 1000, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"})
	commands := []Command{
		{Type: "closeGaps", Track: "video"},
		{Type: "setSpeed", ClipID: "clip", Speed: number(1.5)},
		{Type: "setFilter", ClipID: "clip", Filter: &ClipFilter{Preset: "cinema"}},
		{Type: "setTransition", ClipID: "clip", Transition: &Transition{Type: "flash", DurationMS: 200}},
		{Type: "setTransitionOut", ClipID: "clip", Transition: &Transition{Type: "fade", DurationMS: 200}},
	}
	result, err := ApplyCommands(p, commands)
	if err != nil {
		t.Fatal(err)
	}
	if got := result.Project.Clips[0].Duration(); got != 2000 {
		t.Fatalf("speed duration = %v, want 2000", got)
	}
	if result.Project.Clips[1].TimelineInMS != 2000 || result.Project.Cues[0].OffsetMS != 333 || result.Project.Cues[0].DurationMS != 1333 {
		t.Fatalf("speed timeline or cue mismatch: clips=%+v cues=%+v", result.Project.Clips, result.Project.Cues)
	}
	if result.Project.Clips[0].Filter == nil || result.Project.Clips[0].Filter.Preset != "cinema" || result.Project.Clips[0].TransitionIn.Type != "flash" || result.Project.Clips[0].TransitionOut.Type != "fade" {
		t.Fatal("new clip effects were not applied")
	}
	before, _ := json.Marshal(p)
	if _, err = ApplyCommands(p, []Command{{Type: "setSpeed", ClipID: "clip", Speed: number(0)}}); err == nil {
		t.Fatal("accepted invalid speed")
	}
	after, _ := json.Marshal(p)
	if string(before) != string(after) {
		t.Fatal("invalid speed mutated the project")
	}
}

func TestReplaceTrackClipsRebindsCuesAndValidatesRanges(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	replacements := []Clip{
		{ID: "new-a", AssetID: "asset", Track: "video", TimelineInMS: 100, SourceOutMS: 1200, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"},
		{ID: "new-b", AssetID: "asset", Track: "video", TimelineInMS: 900, SourceInMS: 1200, SourceOutMS: 2400, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"},
	}
	result, err := ApplyCommands(p, []Command{{Type: "replaceTrackClips", Track: "video", Clips: replacements}})
	if err != nil {
		t.Fatal(err)
	}
	if result.Project.Clips[0].TimelineInMS != 0 || result.Project.Clips[1].TimelineInMS != 1200 || len(result.Project.Cues) != 2 || result.Project.Cues[0].ClipID != "new-a" || result.Project.Cues[1].ClipID != "new-b" {
		t.Fatalf("replacement timeline/cue mismatch: clips=%+v cues=%+v", result.Project.Clips, result.Project.Cues)
	}
	if _, err = ApplyCommands(p, []Command{{Type: "replaceTrackClips", Track: "video", Clips: []Clip{{ID: "bad", AssetID: "asset", Track: "video", TimelineInMS: -1, SourceOutMS: 100, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"}}}}); err == nil {
		t.Fatal("accepted a negative replacement timeline")
	}
}

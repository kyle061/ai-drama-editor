package editor

import (
	"encoding/json"
	"testing"
)

func TestArticleAssemblyFollowsRestoredTimeline(t *testing.T) {
	original := Clip{ID: "first-clip", AssetID: "first-voice", SourceOutMS: 2000, Volume: 1}
	replacement := Clip{ID: "second-clip", AssetID: "second-voice", SourceOutMS: 2000, Volume: 1}
	caption := Cue{ID: "caption", ClipID: original.ID, Text: "First"}
	nextCaption := Cue{ID: "next-caption", ClipID: replacement.ID, Text: "Second"}
	first := State{Clips: []Clip{original}, Cues: []Cue{caption}}
	second := State{Clips: []Clip{replacement}, Cues: []Cue{nextCaption}}
	record := func(kind string, before, after State) AtomicRecord {
		return AtomicRecord{ProjectID: "project", Type: kind, Before: before, After: after}
	}
	assembly := func(op, task string, before, after State) History {
		source, _ := json.Marshal(map[string]any{
			"productionSource": map[string]string{"taskId": task, "timing": "proportional-plan"},
		})
		registration := record("registerAsset", State{}, State{})
		registration.Parameters = source
		return History{ID: op, Operations: []AtomicRecord{registration, record("edit", before, after)}}
	}
	p := Project{ID: "project", Clips: first.Clips, Cues: first.Cues, History: []History{
		assembly("assembly-one", "task-one", State{}, first),
		assembly("assembly-two", "task-two", first, second),
		{ID: "undo", Operations: []AtomicRecord{record("undo", second, first)}},
	}}
	if id := AppliedArticleOperation(p, "task-one"); id != "assembly-one" {
		t.Fatal("undo did not resolve the restored assembly", id)
	}
	if id := AppliedArticleOperation(p, "task-two"); id != "" {
		t.Fatal("undo kept the reverted assembly active", id)
	}
	p.History = append(p.History, History{ID: "redo", Operations: []AtomicRecord{record("redo", first, second)}})
	p.Clips, p.Cues = second.Clips, second.Cues
	if id := AppliedArticleOperation(p, "task-two"); id != "assembly-two" {
		t.Fatal("redo did not restore the revised assembly", id)
	}

	manual := second
	manual.Cues = []Cue{{ID: nextCaption.ID, ClipID: replacement.ID, Text: "Proofread", ManualProof: true}}
	p.History = append(p.History,
		History{ID: "manual", Operations: []AtomicRecord{record("updateCue", second, manual)}},
		History{ID: "undo-manual", Operations: []AtomicRecord{record("undo", manual, second)}},
	)
	if id := AppliedArticleOperation(p, "task-two"); id != "assembly-two" {
		t.Fatal("undo of a later edit did not recover the exact assembly", id)
	}
	p.History = append(p.History, History{ID: "redo-manual", Operations: []AtomicRecord{record("redo", second, manual)}})
	p.Clips, p.Cues = manual.Clips, manual.Cues
	if id := AppliedArticleOperation(p, "task-two"); id != "" {
		t.Fatal("a changed caption incorrectly matched the old assembly", id)
	}
	p.Cues = second.Cues
	if id := AppliedArticleOperation(p, "task-two"); id != "" {
		t.Fatal("accepted a timeline inconsistent with its restore record", id)
	}
}

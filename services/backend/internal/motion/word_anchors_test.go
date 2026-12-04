package motion

import "testing"

func TestWordAnchorsPreserveCueIdentityAndMoveWithSpeech(t *testing.T) {
	clip := anchorClip{ID: "effect", Start: 2, End: 3.5, HasSFX: true, Anchor: &wordAnchor{Phrase: "破万", OffsetSec: .05}}
	input := WordAnchorInput{
		Clips: []anchorClip{clip},
		Cues: []anchorCue{{
			ID: "speech", Start: 2, End: 4, Text: "播放量破万啦。",
			Words: []anchorWord{
				{Text: "播放量", Start: 2, End: 2.98},
				{Text: "破", Start: 3, End: 3.25},
				{Text: "万", Start: 3.27, End: 3.6},
			},
		}},
	}
	want := WordAnchorResolution{ClipID: "effect", CueID: "speech", Start: 3.05, End: 4.55, Status: "word"}
	if got := ResolveWordAnchors(input); len(got) != 1 || got[0] != want {
		t.Fatalf("word time from consecutive tokens was not used: %+v", got)
	}
	input.Clips[0].Anchor.CueID = want.CueID
	input.Clips[0].Start, input.Clips[0].End = want.Start, want.End
	cue := &input.Cues[0]
	cue.Start, cue.End = cue.Start+4, cue.End+4
	for i := range cue.Words {
		cue.Words[i].Start += 4
		cue.Words[i].End += 4
	}
	input.Cues = append([]anchorCue{{ID: "intro", Start: 0, End: 2, Text: "破万"}}, input.Cues...)
	got := ResolveWordAnchors(input)[0]
	if got.Start != 7.05 || got.End != 8.55 || got.CueID != "speech" || got.Status != "word" {
		t.Fatalf("moved phrase switched to a duplicate in the intro: %+v", got)
	}
	input.Cues = input.Cues[:1]
	got = ResolveWordAnchors(input)[0]
	if got.Start != 3.05 || got.CueID != "speech" || got.Status != "missing" {
		t.Fatalf("missing binding silently selected a different caption: %+v", got)
	}
}

func TestWordAnchorsMarkEstimatesAndRetainBlockedPositions(t *testing.T) {
	base := WordAnchorInput{
		Clips: []anchorClip{{ID: "effect", Start: 0, End: 1, HasSFX: true, Anchor: &wordAnchor{Phrase: "破万"}}},
		Cues: []anchorCue{{
			ID: "cue", Start: 2, End: 4, Text: "达到破万",
			Words: []anchorWord{{Text: "破万", Start: 2.1, End: 2.4}},
		}},
	}
	if got := ResolveWordAnchors(base)[0]; got.Start != 3 || got.End != 4 || got.Status != "cue" {
		t.Fatalf("stale transcript words were treated as measured timing: %+v", got)
	}
	base.AudioLocked = true
	if got := ResolveWordAnchors(base)[0]; got.Start != 0 || got.End != 1 || got.Status != "locked" {
		t.Fatalf("attached sound moved even though audio was locked: %+v", got)
	}
	base.AudioLocked = false
	base.Clips = append(base.Clips, anchorClip{ID: "occupied", Start: 3.2, End: 4.3})
	if got := ResolveWordAnchors(base)[0]; got.Start != 0 || got.End != 1 || got.Status != "overlap" {
		t.Fatalf("placement collided with another effect: %+v", got)
	}
	base.Cues = append(base.Cues, anchorCue{ID: "duplicate", Start: 4, End: 5, Text: "破万"})
	if got := ResolveWordAnchors(base)[0]; got.CueID != "" || got.Start != 0 || got.Status != "ambiguous" {
		t.Fatalf("ambiguous text was silently attached: %+v", got)
	}
}

package motion

import "testing"

func TestRetakesKeepFinalNearbyWordingAndProtectAnchors(t *testing.T) {
	clip := PauseClip{ID: "film", PauseRange: PauseRange{Start: 0, End: 14}}
	captions := []RetakeCaption{
		{ID: "start", PauseRange: PauseRange{0.5, 2}, Text: "本周作品下载量已经破百。"},
		{ID: "retry", PauseRange: PauseRange{2.5, 4}, Text: "本周作品下载量已经破千。"},
		{ID: "last", PauseRange: PauseRange{4.5, 6}, Text: "本周作品下载量已经破万。"},
		{ID: "far", PauseRange: PauseRange{9, 10.5}, Text: "本周作品下载量已经破万。"},
	}
	req := PauseRequest{Scope: clip.PauseRange, Review: true, RetakeCaptions: captions}
	for _, cue := range captions {
		req.Protected = append(req.Protected, PauseProtection{PauseRange: cue.PauseRange, ID: cue.ID, Kind: "caption"})
	}
	req.Protected = append(req.Protected, PauseProtection{PauseRange: captions[0].PauseRange, Kind: "anchor"})
	cuts, kept := retakeCuts(clip, req)
	if len(cuts) != 1 || len(kept) != 1 || kept[0].Reason != "该句绑定了动效" {
		t.Fatalf("protected retake was not preserved: cuts %+v, kept %+v", cuts, kept)
	}
	if evidence := cuts[0].Retake; evidence.CueID != "retry" || evidence.KeepCueID != "last" || evidence.KeepStart != 4.5 {
		t.Fatalf("wrong take was preserved: %+v", evidence)
	}
	req.Scope.End = 5.9
	cuts, _ = retakeCuts(clip, req)
	if len(cuts) != 0 {
		t.Fatalf("cut would remove the last complete take inside scope: %+v", cuts)
	}

	req.Scope = clip.PauseRange
	req.Protected = nil
	req.RetakeCaptions[0].Temporary = true
	req.RetakeCaptions[2].Temporary = true
	cuts, _ = retakeCuts(clip, req)
	if len(cuts) != 2 || cuts[0].Retake.CueID != "" || cuts[0].Retake.KeepCueID != "" {
		t.Fatalf("transient ASR captions were treated as saved cues: %+v", cuts)
	}
}

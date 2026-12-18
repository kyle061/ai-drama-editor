package editor

import (
	"auto-studio/backend/internal/edl"
	"testing"
)

func TestAudioLayersRoundTripAndRipple(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	p.Assets = append(p.Assets, Asset{ID: "audio-source", Kind: "audio", Name: "Fixture.wav", DurationMS: 3000, Status: "ready", HasAudio: true})
	voice := Clip{ID: "voice", Track: "audio", AssetID: "audio-source", TimelineInMS: 100, SourceOutMS: 2000, Volume: 1, AudioStatus: "native"}
	music := Clip{ID: "music", Track: "audio", AudioLayer: 1, AssetID: "audio-source", SourceOutMS: 2400, Volume: .22, AudioStatus: "native", AudioFadeInMS: 500, AudioFadeOutMS: 700}
	result, err := ApplyCommands(p, []Command{{Type: "addClip", Clip: &voice}, {Type: "addClip", Clip: &music}})
	if err != nil {
		t.Fatal(err)
	}
	doc, err := ProjectEDL(result.Project)
	if err != nil {
		t.Fatal(err)
	}
	if len(doc.Tracks) != 3 || doc.Tracks[1].Id != "track-audio" || doc.Tracks[2].Id != "track-audio-1" {
		t.Fatal("expected two independent audio tracks", doc.Tracks)
	}
	data, err := edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := RestoreTimeline(result.Project, data)
	if err != nil {
		t.Fatal(err)
	}
	if restored.Clips[1] != voice || restored.Clips[2] != music {
		t.Fatal("audio layers did not round-trip", restored.Clips)
	}
	moved, err := ApplyCommands(restored, []Command{{Type: "move", ClipID: "music", TimelineInMS: number(50)}})
	if err != nil {
		t.Fatal(err)
	}
	if moved.Project.Clips[1] != voice {
		t.Fatal("moving music shifted the narration", moved.Project.Clips)
	}
	other := music
	other.ID = "overlap"
	noRipple := false
	if _, err = ApplyCommands(restored, []Command{{Type: "addClip", Clip: &other, Ripple: &noRipple}}); err == nil {
		t.Fatal("accepted overlap on the same music layer")
	}
}

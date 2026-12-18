package editor

import (
	"encoding/json"
	"math"
	"testing"
)

func TestAudioFadesAtomicRecoveryAndSplit(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	preview, err := s.Edit(p.ID, "声音渐变", []Command{{Type: "setAudioFades", ClipID: "clip", FadeInMS: number(500), FadeOutMS: number(700)}})
	if err != nil {
		t.Fatal(err)
	}
	if p.Clips[0].AudioFadeInMS != 0 {
		t.Fatal("preview mutated source")
	}
	p, err = s.Confirm(p.ID, preview.ID)
	if err != nil {
		t.Fatal(err)
	}
	if p.Clips[0].AudioFadeInMS != 500 || p.Clips[0].AudioFadeOutMS != 700 {
		t.Fatal(p.Clips)
	}
	doc, err := protocol(p)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(doc)
	restored, err := RestoreTimeline(p, data)
	if err != nil || restored.Clips[0].AudioFadeOutMS != 700 {
		t.Fatal("EDL restore lost fades", err)
	}
	for _, command := range []Command{
		{Type: "setAudioFades", ClipID: "clip", FadeInMS: number(-1), FadeOutMS: number(0)},
		{Type: "setAudioFades", ClipID: "clip", FadeInMS: number(0)},
		{Type: "setAudioFades", ClipID: "clip", FadeInMS: number(math.NaN()), FadeOutMS: number(0)},
		{Type: "setAudioFades", ClipID: "clip", FadeInMS: number(2000), FadeOutMS: number(2000)},
		{Type: "split", ClipID: "clip", AtMS: number(100), RightID: "inside-fade"},
		{Type: "trim", ClipID: "clip", SourceOutMS: number(1000)},
	} {
		if _, err = ApplyCommands(p, []Command{command}); err == nil {
			t.Fatalf("invalid edit accepted: %+v", command)
		}
	}
	result, err := ApplyCommands(p, []Command{{Type: "split", ClipID: "clip", AtMS: number(1500), RightID: "right"}})
	if err != nil {
		t.Fatal(err)
	}
	if result.Project.Clips[0].AudioFadeOutMS != 0 || result.Project.Clips[1].AudioFadeInMS != 0 || result.Project.Clips[0].AudioFadeInMS != 500 || result.Project.Clips[1].AudioFadeOutMS != 700 {
		t.Fatal("split repeated fades", result.Project.Clips)
	}
	locked := p
	locked.Clips = append([]Clip{}, p.Clips...)
	locked.Clips[0].Locked = true
	if _, err = ApplyCommands(locked, []Command{{Type: "setAudioFades", ClipID: "clip", FadeInMS: number(0), FadeOutMS: number(0)}}); err == nil {
		t.Fatal("locked clip edited")
	}
}

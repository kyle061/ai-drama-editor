package editor

import "testing"

func TestParagraphReplacementProtectsAdjacentMediaAndCaptions(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	p.Assets = append(p.Assets,
		Asset{ID: "narration-asset", Kind: "audio", Name: "Narration.wav", HasAudio: true, DurationMS: 3000, Status: "ready"},
		Asset{ID: "replacement-asset", Kind: "audio", Name: "Replacement.wav", HasAudio: true, DurationMS: 1000, Status: "ready"},
	)
	voice := Clip{ID: "voice", AssetID: "narration-asset", Track: "audio", SourceOutMS: 3000, Volume: 1, AudioStatus: "native"}
	bed := Clip{ID: "bed", AssetID: "narration-asset", Track: "audio", AudioLayer: 1, SourceOutMS: 3000, Volume: .22, AudioStatus: "native"}
	take := Clip{ID: "take", AssetID: "replacement-asset", Track: "audio", TimelineInMS: 3000, SourceOutMS: 1000, Volume: 1, AudioStatus: "native"}
	p.Clips = append(p.Clips, voice, bed, take)
	p.Cues = append(p.Cues, Cue{ID: "protected", GroupID: "protected-group", ClipID: voice.ID, Text: "Proofread", Role: "source",
		Language: "en", OffsetMS: 1090, DurationMS: 600, Origin: "auto", Quality: "source", ManualProof: true})
	if _, err := ArticleNarrationClip(p, 1000, 2000); err == nil {
		t.Fatal("accepted a replacement over proofread captions")
	}
	p.Cues[len(p.Cues)-1].ManualProof = false
	selected, err := ArticleNarrationClip(p, 1000, 2000)
	if err != nil || selected.ID != voice.ID {
		t.Fatal("did not identify the original narration", err)
	}
	take.TimelineInMS = 1000
	result, err := ReplaceArticleNarration(p, selected, take)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range result.Project.Clips {
		switch c.ID {
		case voice.ID:
			if c.SourceInMS != 0 || c.SourceOutMS != 1000 || c.TimelineInMS != 0 {
				t.Fatal("changed the preceding source range", c)
			}
		case bed.ID:
			if c != bed {
				t.Fatal("changed the independent music", c)
			}
		case take.ID:
			if c != take {
				t.Fatal("did not replace exactly the selected slot", c)
			}
		default:
			if c.Track == "audio" && (c.AssetID != voice.AssetID || c.SourceInMS != 2000 ||
				c.SourceOutMS != 3000 || c.TimelineInMS != 2000) {
				t.Fatal("changed the following source range", c)
			}
		}
	}
	if len(result.Project.Clips) != 5 || len(result.Project.Cues) != 1 || result.Project.Cues[0].ID != "cue" {
		t.Fatal("replacement affected more than the target narration and caption")
	}
}

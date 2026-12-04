package editor

import (
	"auto-studio/backend/internal/edl"
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestTechFlowRetainsAtomicCueAndRendersIndependentOfSubtitleMode(t *testing.T) {
	store, project := fixture(t)
	defer store.Close()
	const label = `标记 {\pos(0,0)}\N`
	prepared, err := PrepareArticleTechFlow(project, "分镜流程图", []ArticleFlowPage{
		{ClipID: "clip", FirstStep: 6, Nodes: []string{"建立场景", label}},
	})
	if err != nil {
		t.Fatal(err)
	}
	cue := prepared.Project.Cues[1]
	if len(prepared.Operations) != 1 || prepared.Operations[0].Type != "addCue" ||
		cue.ClipID != "clip" || cue.OffsetMS != 0 || cue.DurationMS != 3000 {
		t.Fatal("flow did not use an ordinary timed visual cue", cue)
	}
	doc, err := ProjectEDL(prepared.Project)
	if err != nil {
		t.Fatal(err)
	}
	data, err := edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := RestoreTimeline(project, data)
	if err != nil || !bytes.Equal(restored.Cues[1].Style, cue.Style) {
		t.Fatal("flow metadata did not survive EDL recovery", err)
	}
	subtitles, err := subtitleASS(doc)
	if err != nil || !strings.Contains(subtitles, escapeASSText(label)) ||
		strings.Contains(subtitles, label) || !strings.Contains(subtitles, `\t(1406,1596,\1a&H00&)`) {
		t.Fatal("missing subtitle animation or unsafe node text", err)
	}
	if srt := SRT(prepared.Project); strings.Contains(srt, cue.Text) || !strings.Contains(srt, project.Cues[0].Text) {
		t.Fatal("flow leaked to the dialogue SRT", srt)
	}
	if filter, err := subtitleFilter(doc, t.TempDir()); err != nil || !strings.HasPrefix(filter, "ass=") {
		t.Fatal("sidecar mode discarded visual cue", err)
	}
	restyled, err := ApplyCaptionStyle(prepared.Project, defaultCueStyle())
	if err != nil || !bytes.Equal(restyled.Project.Cues[1].Style, cue.Style) {
		t.Fatal("uniform caption settings overwrote the flow", err)
	}
	for _, invalid := range []func(*edl.EdlCueStyle){
		func(s *edl.EdlCueStyle) { s.TechFlow = nil },
		func(s *edl.EdlCueStyle) { s.Animation = nil },
		func(s *edl.EdlCueStyle) { s.Position = "bottom" },
		func(s *edl.EdlCueStyle) { s.TechFlow.Nodes[0] = " " },
		func(s *edl.EdlCueStyle) { s.TechFlow.Nodes[0] = "line\u2028break" },
		func(s *edl.EdlCueStyle) { s.TechFlow.FirstStep = 20 },
		func(s *edl.EdlCueStyle) { s.TechFlow.AccentColor = "#bad" },
		func(s *edl.EdlCueStyle) { s.TechFlow.StrokeWidth = 8 },
		func(s *edl.EdlCueStyle) { s.TechFlow.Speed = 0 },
	} {
		var style edl.EdlCueStyle
		if err := json.Unmarshal(cue.Style, &style); err != nil {
			t.Fatal(err)
		}
		invalid(&style)
		styleData, err := json.Marshal(style)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := ApplyCommands(prepared.Project, []Command{{Type: "updateCue", CueID: cue.ID, Style: styleData}}); err == nil {
			t.Fatal("accepted invalid flow settings", string(styleData))
		}
	}
}

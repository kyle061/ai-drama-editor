package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTechTitleRemainsEditableAndRendersWithSidecarSubtitles(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	p, err := projectFromEDL(Project{FormatVersion: 1, ID: doc.Project.Id, Directory: directory, Assets: request.Assets}, doc)
	if err != nil {
		t.Fatal(err)
	}
	p.SourceLanguage = "zh"
	result, err := PrepareArticleTechTitle(p, "科技线条演示", 1000)
	if err != nil || len(result.Operations) != 1 || len(result.Project.Cues) != 2 {
		t.Fatal("failed to create a real title edit", err)
	}
	title := result.Project.Cues[1]
	if title.ClipID != p.Clips[0].ID || title.Origin != "auto" || title.ManualProof {
		t.Fatal("generated title is not an editable, source-bound cue", title)
	}
	if strings.Contains(SRT(result.Project), title.Text) || !strings.Contains(SRT(result.Project), p.Cues[0].Text) {
		t.Fatal("visual title was mixed into the dialogue SRT")
	}
	styled, err := ApplyCaptionStyle(result.Project, defaultCueStyle())
	if err != nil || string(styled.Project.Cues[1].Style) != string(title.Style) {
		t.Fatal("caption styling changed the opening effect", err)
	}
	doc, err = ProjectEDL(styled.Project)
	if err != nil {
		t.Fatal(err)
	}
	mode := "sidecar"
	doc.Render.SubtitleMode = &mode
	encoded, err := edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	active, err := renderer.Preview(context.Background(), RenderPreviewRequest{EDL: encoded, Assets: request.Assets, AtMS: 500})
	if err != nil || !strings.HasPrefix(active.Image, "data:image/") {
		t.Fatal("real preview does not render the new effect", err)
	}
	filterDir := t.TempDir()
	if filter, err := subtitleFilter(doc, filterDir); err != nil || filter == "" {
		t.Fatal("sidecar mode omitted the effect", err)
	}
	filter, err := os.ReadFile(filepath.Join(filterDir, "captions.ass"))
	if err != nil || !strings.Contains(string(filter), `\move(`) || !strings.Contains(string(filter), title.Text) ||
		strings.Contains(string(filter), p.Cues[0].Text) {
		t.Fatal("animated title and spoken subtitles were not separated", err)
	}
}

package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestPrepareOpeningTitleUsesEditableStyledCue(t *testing.T) {
	store, project := fixture(t)
	defer store.Close()
	before, err := json.Marshal(project)
	if err != nil {
		t.Fatal(err)
	}
	result, err := PrepareOpeningTitle(project, OpeningTitleOptions{Text: "  剪辑作品  ", DurationMS: 1600})
	if err != nil {
		t.Fatal(err)
	}
	after, err := json.Marshal(project)
	if err != nil || string(before) != string(after) {
		t.Fatal("preparing title changed the source project", err)
	}
	if len(result.Operations) != 1 || len(result.Project.Cues) != 2 {
		t.Fatal("expected one atomic add alongside the spoken caption")
	}
	cue, operation := result.Project.Cues[1], result.Operations[0]
	if operation.Type != "addCue" || operation.TargetID != cue.ID || len(operation.After.Cues) != 1 || len(operation.Before.Cues) != 0 || cue.ClipID != "clip" || cue.OffsetMS != 0 || cue.AbsoluteMS != nil || cue.DurationMS != 1600 || !cue.ManualProof || cue.Origin != "manual" || cue.Text != "剪辑作品" {
		t.Fatal("incorrect title cue or atomic record", cue, operation)
	}
	if result.Report.SummarySource != "validated-result" || result.Report.DurationMS != 3000 || result.Report.SubtitleCount != 2 {
		t.Fatal("incorrect report", result.Report)
	}
	doc, err := ProjectEDL(result.Project)
	if err != nil {
		t.Fatal(err)
	}
	if style := doc.Subtitles[1].Style; style == nil || style.Position != "top" || style.MaxLines != 2 {
		t.Fatal("top alignment missing from EDL")
	}
	ass, err := subtitleASS(doc)
	if err != nil || !strings.Contains(ass, "Dialogue: 0,0:00:00.00,0:00:01.60,cue1,,0,0,0,,剪辑作品") || !strings.Contains(ass, ",3,4,0,8,153,153,86,1") {
		t.Fatal("title is missing from the top-center render region", err)
	}
	changed := "调整标题"
	edited, err := ApplyCommands(result.Project, []Command{{Type: "updateCue", CueID: cue.ID, Text: &changed}})
	if err != nil || edited.Project.Cues[1].Text != changed {
		t.Fatal("title could not be edited as an ordinary cue", err)
	}
}

func TestPrepareOpeningTitleRequiresUsableOpeningAndAvailableTopRegion(t *testing.T) {
	store, original := fixture(t)
	defer store.Close()
	for _, test := range []struct {
		name string
		edit func(*Project, *OpeningTitleOptions)
	}{
		{"blank", func(_ *Project, o *OpeningTitleOptions) { o.Text = "  " }},
		{"60-code-point limit", func(_ *Project, o *OpeningTitleOptions) { o.Text = strings.Repeat("A", 61) }},
		{"single line", func(_ *Project, o *OpeningTitleOptions) { o.Text = "第一行\n第二行" }},
		{"line break at boundary", func(_ *Project, o *OpeningTitleOptions) { o.Text = "标题\n" }},
		{"portrait safe width", func(p *Project, o *OpeningTitleOptions) {
			p.Aspect, o.Text = "9:16", strings.Repeat("字", 31)
		}},
		{"minimum time", func(_ *Project, o *OpeningTitleOptions) { o.DurationMS = 999 }},
		{"maximum time", func(_ *Project, o *OpeningTitleOptions) { o.DurationMS = 8001 }},
		{"short clip", func(_ *Project, o *OpeningTitleOptions) { o.DurationMS = 3001 }},
		{"locked clip", func(p *Project, _ *OpeningTitleOptions) { p.Clips[0].Locked = true }},
		{"gap at start", func(p *Project, _ *OpeningTitleOptions) { p.Clips[0].TimelineInMS = 10 }},
		{"only overlay layer", func(p *Project, _ *OpeningTitleOptions) { p.Clips[0].VideoLayer = 1 }},
		{"unavailable clip", func(p *Project, _ *OpeningTitleOptions) { p.Assets[0].Status = "missing" }},
		{"existing linked top cue", func(p *Project, _ *OpeningTitleOptions) {
			style := defaultCueStyle()
			style.Position = "top"
			p.Cues[0].Style, _ = json.Marshal(style)
		}},
		{"existing absolute top cue", func(p *Project, _ *OpeningTitleOptions) {
			style := defaultCueStyle()
			style.Position = "top"
			p.Cues[0].ClipID, p.Cues[0].AbsoluteMS, p.Cues[0].OffsetMS = "", number(500), 0
			p.Cues[0].Style, _ = json.Marshal(style)
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			project, err := clone(original)
			if err != nil {
				t.Fatal(err)
			}
			options := OpeningTitleOptions{Text: "示例标题", DurationMS: 1000}
			test.edit(&project, &options)
			if _, err := PrepareOpeningTitle(project, options); err == nil {
				t.Fatal("invalid title was accepted")
			}
		})
	}
}

func TestPrepareOpeningTitleRendersOnlyInOpeningRegion(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	ctx := context.Background()
	// A solid fixture makes title pixels auditable after H.264 encoding.
	if _, err := run(ctx, "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", request.Assets[0].Path); err != nil {
		t.Fatal(err)
	}
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	project, err := projectFromEDL(Project{ID: doc.Project.Id, Assets: request.Assets, SourceLanguage: "en"}, doc)
	if err != nil {
		t.Fatal(err)
	}
	result, err := PrepareOpeningTitle(project, OpeningTitleOptions{Text: "OPENING TITLE", DurationMS: 1000})
	if err != nil {
		t.Fatal(err)
	}
	doc, err = ProjectEDL(result.Project)
	if err != nil {
		t.Fatal(err)
	}
	mode := "burn-in"
	doc.Render.SubtitleMode = &mode
	request.EDL, err = edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	job := awaitRender(t, renderer, request.ID)
	if job.State != "completed" {
		t.Fatal(job.Error)
	}
	for _, sample := range []struct {
		at, crop string
		title    bool
	}{
		{"0.50", "crop=1920:240:0:0,format=rgb24", true},
		{"0.50", "crop=1920:240:0:840,format=rgb24", false},
		{"1.65", "crop=1920:240:0:0,format=rgb24", false},
	} {
		data, err := run(ctx, "ffmpeg", "-v", "error", "-ss", sample.at, "-i", job.OutputPath, "-frames:v", "1", "-vf", sample.crop, "-f", "rawvideo", "pipe:1")
		if err != nil || len(data) != 1920*240*3 {
			t.Fatal("could not decode the output region", sample, err)
		}
		white := 0
		for i := 0; i < len(data); i += 3 {
			if data[i] > 200 && data[i+1] > 200 && data[i+2] > 200 {
				white++
			}
		}
		if (white > 200) != sample.title {
			t.Fatal("unexpected title pixels", sample, white)
		}
	}
}

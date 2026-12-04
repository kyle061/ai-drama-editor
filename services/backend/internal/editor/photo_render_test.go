package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestArticlePhotoExportReusesOnlyUnchangedRenderedShots(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	ctx := context.Background()
	p := Project{
		FormatVersion: 1, ID: "project_fixture", Directory: directory, Name: "知识讲解",
		Aspect: "16:9", FPS: 30000.0 / 1001, Revision: 7, SourceLanguage: "en",
		History: []History{{ID: "article_edit", Operations: []AtomicRecord{{
			Type: "registerAsset", Parameters: json.RawMessage(`{"productionSource":{"taskId":"article_task","timing":"proportional-plan"}}`),
		}}}},
	}
	writePhoto := func(path, color string) {
		t.Helper()
		if _, err := run(ctx, "ffmpeg", "-v", "error", "-y", "-f", "lavfi",
			"-i", "color=c="+color+":s=320x180", "-frames:v", "1", path); err != nil {
			t.Fatal(err)
		}
	}
	var cursor float64
	for i, color := range []string{"red", "blue", "green", "yellow"} {
		length := []float64{610, 620, 598, 619}[i]
		name := color + ".png"
		if color == "blue" {
			name = color + ".jpg"
		}
		a := Asset{ID: color, Kind: "image", Path: filepath.Join(directory, "imports", name),
			Name: name, DurationMS: 3000, Status: "ready"}
		writePhoto(a.Path, color)
		digest, err := qualityHash(ctx, a.Path)
		if err != nil {
			t.Fatal(err)
		}
		a.ContentSHA256 = digest
		p.Assets = append(p.Assets, a)
		p.Clips = append(p.Clips, Clip{ID: "page_" + color, AssetID: a.ID, Track: "video",
			TimelineInMS: cursor, SourceOutMS: length, CropX: .5, CropY: .5, AudioStatus: "none"})
		cursor += length
	}
	audio := request.Assets[0]
	var err error
	audio.ContentSHA256, err = qualityHash(ctx, audio.Path)
	if err != nil {
		t.Fatal(err)
	}
	p.Assets = append(p.Assets, audio)
	p.Clips = append(p.Clips, Clip{ID: "narration", AssetID: audio.ID, Track: "audio",
		TimelineInMS: 180, SourceOutMS: 800, Volume: .75, AudioFadeInMS: 90, AudioStatus: "native"})
	crossover := 530.0
	p.Cues = []Cue{
		{ID: "cross_cue", GroupID: "cross_group", AbsoluteMS: &crossover, DurationMS: 180,
			Text: "Across the cut", Language: "en", Role: "source", Origin: "manual", Quality: "source"},
		{ID: "edit_cue", GroupID: "edit_group", ClipID: "page_blue", OffsetMS: 180, DurationMS: 310,
			Text: "The second page", Language: "en", Role: "source", Origin: "manual", Quality: "source"},
	}
	flow, err := PrepareArticleTechFlow(p, "Cue timing", []ArticleFlowPage{{ClipID: "page_green", FirstStep: 1, Nodes: []string{"Input", "Output"}}})
	if err != nil {
		t.Fatal(err)
	}
	p = flow.Project
	data, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	projectFile := filepath.Join(directory, "project.json")
	if err := os.WriteFile(projectFile, data, 0600); err != nil {
		t.Fatal(err)
	}
	export := func(project Project, name string, article *ArticleExportSource, phase string) RenderJob {
		t.Helper()
		doc, err := ProjectEDL(project)
		if err != nil {
			t.Fatal(err)
		}
		mode := "burn-in"
		doc.Render.SubtitleMode = &mode
		raw, err := edl.Serialize(doc)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := renderer.Start(RenderRequest{ID: name, EDL: raw, Assets: project.Assets, Article: article}); err != nil {
			t.Fatal(err)
		}
		job := awaitRender(t, renderer, name)
		if job.State != "completed" || !strings.Contains(job.Phase, phase) {
			t.Fatal(job)
		}
		return job
	}
	digestFrames := func(job RenderJob, stream string) []string {
		t.Helper()
		sum, err := run(ctx, "ffmpeg", "-v", "error", "-i", job.OutputPath, "-map", stream, "-f", "framemd5", "-")
		if err != nil {
			t.Fatal(err)
		}
		return strings.Split(strings.TrimSpace(string(sum)), "\n")
	}
	source := &ArticleExportSource{TaskID: "article_task", OperationID: "article_edit"}
	cold := export(p, "cold", source, "复用 0 段 · 重绘 4 段")
	if cold.Quality == nil || !cold.Quality.Decodable || !cold.Quality.HasAudio {
		t.Fatal("article inspection must read the encoded result", cold)
	}
	reader, err := run(ctx, "ffprobe", "-v", "error", "-select_streams", "v:0",
		"-show_entries", "stream=r_frame_rate,time_base:frame=best_effort_timestamp", "-of", "json", cold.OutputPath)
	if err != nil {
		t.Fatal(err)
	}
	var clock struct {
		Frames []struct {
			PTS int64 `json:"best_effort_timestamp"`
		}
		Streams []struct {
			Rate     string `json:"r_frame_rate"`
			TimeBase string `json:"time_base"`
		}
	}
	if err := json.Unmarshal(reader, &clock); err != nil || len(clock.Frames) != 74 ||
		len(clock.Streams) != 1 || clock.Streams[0].Rate != "30000/1001" || clock.Streams[0].TimeBase != "1/30000" {
		t.Fatal("unexpected frame clock", string(reader), err)
	}
	for i, frame := range clock.Frames {
		if frame.PTS != int64(i)*1001 {
			t.Fatalf("frame %d timestamp %d misses the common timeline", i, frame.PTS)
		}
	}
	coldVideo, coldAudio := digestFrames(cold, "0:v"), digestFrames(cold, "0:a")
	warm := export(p, "warm", nil, "复用 4 段 · 重绘 0 段")
	if !slices.Equal(coldVideo, digestFrames(warm, "0:v")) || !slices.Equal(coldAudio, digestFrames(warm, "0:a")) {
		t.Fatal("reusing shots changed decoded picture or audio")
	}
	text := "Adjusted page text"
	edit, err := ApplyCommands(p, []Command{{Type: "updateCue", CueID: "edit_cue", Text: &text}})
	if err != nil {
		t.Fatal(err)
	}
	changed := export(edit.Project, "caption", nil, "复用 3 段 · 重绘 1 段")
	diff := func(a, b []string, first, end int) {
		t.Helper()
		if len(a) != len(b) {
			t.Fatal("changed frame count")
		}
		i, changed := 0, false
		for line, value := range a {
			if strings.HasPrefix(value, "#") {
				continue
			}
			if value != b[line] {
				if i < first || i >= end {
					t.Fatalf("unexpected frame change at %d", i)
				}
				changed = true
			}
			i++
		}
		if !changed {
			t.Fatal("the edited picture did not change")
		}
	}
	editedVideo := digestFrames(changed, "0:v")
	diff(coldVideo, editedVideo, 19, 37)
	if !slices.Equal(coldAudio, digestFrames(changed, "0:a")) {
		t.Fatal("subtitle edit changed the decoded narration")
	}
	audioEdit := edit.Project
	audioEdit.Clips = slices.Clone(audioEdit.Clips)
	audioEdit.Clips[len(audioEdit.Clips)-1].Volume = .2
	mixed := export(audioEdit, "audio", nil, "复用 4 段 · 重绘 0 段")
	if !slices.Equal(editedVideo, digestFrames(mixed, "0:v")) || slices.Equal(coldAudio, digestFrames(mixed, "0:a")) {
		t.Fatal("audio-only edit did not reuse picture and remix sound")
	}

	writePhoto(p.Assets[2].Path, "magenta")
	imageEdit := export(edit.Project, "image", nil, "复用 3 段 · 重绘 1 段")
	withImage := digestFrames(imageEdit, "0:v")
	diff(editedVideo, withImage, 37, 55)

	text = "Updated across the cut"
	crossing, err := ApplyCommands(edit.Project, []Command{{Type: "updateCue", CueID: "cross_cue", Text: &text}})
	if err != nil {
		t.Fatal(err)
	}
	both := digestFrames(export(crossing.Project, "crossing", nil, "复用 2 段 · 重绘 2 段"), "0:v")
	diff(withImage, both, 0, 37)
	firstLine := len(withImage) - len(clock.Frames)
	if slices.Equal(withImage[firstLine:firstLine+19], both[firstLine:firstLine+19]) ||
		slices.Equal(withImage[firstLine+19:firstLine+37], both[firstLine+19:firstLine+37]) {
		t.Fatal("subtitle crossing the cut was not drawn on both scenes")
	}

	cancelled, cancel := context.WithCancel(ctx)
	defer cancel()
	doc, err := ProjectEDL(crossing.Project)
	if err != nil {
		t.Fatal(err)
	}
	mode := "burn-in"
	doc.Render.SubtitleMode = &mode
	out, err := renderDocument(cancelled, crossing.Project, doc, func(float64, string) {
		cancel()
	}, &photoRenderSession{cache: &renderer.photos})
	if err != context.Canceled || out != "" {
		t.Fatal("cancelled segment export published a file", out, err)
	}
	clean, err := os.ReadFile(projectFile)
	if err != nil || string(clean) != string(data) {
		t.Fatal("export modified the saved project", err)
	}
	assertRenderClean(t, directory, 12)
}

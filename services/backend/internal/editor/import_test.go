package editor

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSubtitleFormatsAndStrictFailures(t *testing.T) {
	for _, item := range []struct{ extension, text, expected string }{
		{".srt", "\ufeff1\r\n00:00:00,500 --> 00:00:02,100\r\n第一行\r\n第二行\r\n", "第一行\n第二行"},
		{".srt", "1\n00:00:00,5 --> 00:00:02,10\n兼容旧时间格式", "兼容旧时间格式"},
		{".vtt", "WEBVTT\n\nNOTE ignored comment\n\nidentifier\n00:00.500 --> 00:02.100\nA &amp; B\n", "A & B"},
		{".vtt", "WEBVTT - captions\n\n00:00:00.500 --> 00:00:02.100\n对白\n", "对白"},
	} {
		segments, err := parseSubtitle([]byte(item.text), item.extension)
		if err != nil || len(segments) != 1 || segments[0].start != 500 || segments[0].end != 2100 || segments[0].text != item.expected {
			t.Fatalf("%s: %#v %v", item.extension, segments, err)
		}
	}
	for _, text := range []string{
		"WEBVTT\n\n00:00.500 --> 00:00.400\nbad", "WEBVTT\n\n00:60.000 --> 01:02.000\nbad",
		"WEBVTT\n\n00:00.000 --> 00:02.000 position:20%\nunsupported", "WEBVTT\n\nSTYLE\n::cue { color: red; }",
		"WEBVTT\n\n00:00.000 --> 00:02.000\n<b>styled</b>", "WEBVTT\n\n00:00.000 --> 00:02.000\nvalid\n\nbroken",
		"WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00.000,MPEGTS:900000\n\n00:00.000 --> 00:01.000\nx", "WEBVTT", "not webvtt", string([]byte{0xff, 0xfe, 0x01}),
	} {
		if segments, err := parseSubtitle([]byte(text), ".vtt"); err == nil || len(segments) != 0 {
			t.Fatalf("partially accepted invalid file: %#v", segments)
		}
	}
}

func ownedSubtitle(t *testing.T, p Project, name, text string) string {
	t.Helper()
	dir := filepath.Join(p.Directory, "imports")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, name)
	if err := os.WriteFile(file, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
	return file
}

func TestDetachedSubtitleImportMapsAcrossCutsAndPreservesLiveProject(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	var err error
	p, err = clone(p)
	if err != nil {
		t.Fatal(err)
	}
	p.Clips[0].SourceOutMS = 1500
	p.Cues[0].DurationMS = 500
	right := p.Clips[0]
	right.ID = "right"
	right.SourceInMS = 1500
	right.SourceOutMS = 3000
	right.TimelineInMS = 1500
	p.Clips = append(p.Clips, right)
	renderer, err := NewRenderer(store.directory)
	if err != nil {
		t.Fatal(err)
	}
	defer renderer.Close()
	file := ownedSubtitle(t, p, "cut.vtt", "WEBVTT\n\n00:01.000 --> 00:02.000\n跨片段对白\n")
	before, err := os.ReadFile(filepath.Join(p.Directory, "project.json"))
	if err != nil {
		t.Fatal(err)
	}
	result, err := renderer.PrepareImport(context.Background(), ImportRequest{p, file, "cut.vtt", ""})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Cues) != 3 || len(result.Operations) != 2 {
		t.Fatal("missing atomic caption fragments")
	}
	a, b := result.Project.Cues[1], result.Project.Cues[2]
	if a.ClipID != "clip" || a.OffsetMS != 1000 || a.DurationMS != 500 || b.ClipID != "right" || b.OffsetMS != 0 || b.DurationMS != 500 || a.GroupID == b.GroupID {
		t.Fatalf("incorrect mapping: %#v %#v", a, b)
	}
	if len(p.Cues) != 1 || string(result.Project.Extra["script"]) != string(p.Extra["script"]) {
		t.Fatal("caller or unrelated metadata changed")
	}
	after, _ := os.ReadFile(filepath.Join(p.Directory, "project.json"))
	if string(before) != string(after) {
		t.Fatal("prepare wrote the project")
	}
	p.Clips[1].Locked = true
	if result, err := renderer.PrepareImport(context.Background(), ImportRequest{p, file, "cut.vtt", ""}); err == nil || result.Project.ID != "" {
		t.Fatal("locked fragment partially imported")
	}
}

func TestSubtitleImportRetainsGapsAndCanUndoWithExistingEngine(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	var err error
	p, err = clone(p)
	if err != nil {
		t.Fatal(err)
	}
	p.Cues = []Cue{}
	p.Clips[0].SourceOutMS = 1000
	right := p.Clips[0]
	right.ID = "right"
	right.TimelineInMS = 1500
	p.Clips = append(p.Clips, right)
	file := ownedSubtitle(t, p, "gaps.srt", "1\n00:00:00,500 --> 00:00:02,000\n对白\n")
	renderer, err := NewRenderer(store.directory)
	if err != nil {
		t.Fatal(err)
	}
	defer renderer.Close()
	result, err := renderer.PrepareImport(context.Background(), ImportRequest{p, file, "gaps.srt", ""})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Cues) != 3 || result.Project.Cues[1].AbsoluteMS == nil || *result.Project.Cues[1].AbsoluteMS != 1000 || result.Project.Cues[1].DurationMS != 500 {
		t.Fatal("gap timestamps lost")
	}
	move, err := ApplyCommands(result.Project, []Command{{Type: "move", ClipID: "right", TimelineInMS: number(2500)}})
	if err != nil {
		t.Fatal(err)
	}
	if move.Project.Cues[2].ClipID != "right" || move.Project.Cues[2].OffsetMS != 0 || *move.Project.Cues[1].AbsoluteMS != 1000 {
		t.Fatal("captions detached during edit")
	}
	// The existing Store path reuses the same preparation, then stages/commits.
	source := filepath.Join(t.TempDir(), "native.srt")
	if err := os.WriteFile(source, []byte("1\n00:00:00,500 --> 00:00:01,000\n复用导入\n"), 0600); err != nil {
		t.Fatal(err)
	}
	preview, err := store.Import(p.ID, source)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := store.Confirm(p.ID, preview.ID)
	if err != nil || len(saved.Cues) != 2 {
		t.Fatal(err)
	}
	undo, err := store.UndoRedo(p.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	saved, err = store.Confirm(p.ID, undo.ID)
	if err != nil || len(saved.Cues) != 1 {
		t.Fatal("undo failed", err)
	}
}

func TestImportPathSizeAndCancellationBoundaries(t *testing.T) {
	store, p := fixture(t)
	defer store.Close()
	renderer, err := NewRenderer(store.directory)
	if err != nil {
		t.Fatal(err)
	}
	defer renderer.Close()
	file := ownedSubtitle(t, p, "valid.vtt", "WEBVTT\n\n00:00.000 --> 00:01.000\ntext")
	outside := filepath.Join(t.TempDir(), "outside.vtt")
	if err := os.WriteFile(outside, []byte("private"), 0600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(p.Directory, "imports", "link.vtt")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	for _, item := range []ImportRequest{{p, outside, "outside.vtt", ""}, {p, link, "link.vtt", ""}, {p, file, "../bad.vtt", ""}, {p, file, "bad\\name.vtt", ""}} {
		if _, err := renderer.PrepareImport(context.Background(), item); err == nil {
			t.Fatal("accepted unsafe import")
		}
	}
	large := ownedSubtitle(t, p, "large.srt", "")
	f, err := os.OpenFile(large, os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	if err = f.Truncate((8 << 20) + 1); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if _, err := renderer.PrepareImport(context.Background(), ImportRequest{p, large, "large.srt", ""}); err == nil || !strings.Contains(err.Error(), "8MB") {
		t.Fatal("oversize not rejected", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := renderer.PrepareImport(ctx, ImportRequest{p, file, "valid.vtt", ""}); err == nil {
		t.Fatal("cancel ignored")
	}
}

func TestImportMediaUsesRealProbeAndRegistersAtomicAsset(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	defer renderer.Close()
	asset := request.Assets[0]
	p := Project{FormatVersion: 1, ID: "project_fixture", Name: "导入验证", Aspect: "16:9", FPS: 30, SourceLanguage: "zh", Assets: []Asset{}, Clips: []Clip{}, Cues: []Cue{}}
	result, err := renderer.PrepareImport(context.Background(), ImportRequest{p, asset.Path, asset.Name, ""})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Assets) != 1 || len(result.Project.Clips) != 1 || len(result.Project.Assets[0].ContentSHA256) != 64 || len(result.Operations) != 2 || result.Operations[0].Type != "registerAsset" || result.Operations[1].Type != "addClip" {
		b, _ := json.Marshal(result)
		t.Fatal(string(b))
	}
	if len(p.Assets) != 0 {
		t.Fatal("import published caller")
	}
}

func TestNarrationImportKeepsFullVolumeAndRejectsNonAudio(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	defer renderer.Close()
	p := Project{FormatVersion: 1, ID: "project_fixture", Name: "配音测试", Aspect: "16:9", FPS: 30, SourceLanguage: "zh", Assets: []Asset{}, Clips: []Clip{}, Cues: []Cue{}}
	file := filepath.Join(directory, "imports", "voice.wav")
	if _, err := run(context.Background(), "ffmpeg", "-v", "error", "-i", request.Assets[0].Path, "-vn", "-c:a", "pcm_s16le", file); err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct {
		role   string
		volume float64
	}{{"", .3}, {"narration", 1}} {
		result, err := renderer.PrepareImport(context.Background(), ImportRequest{p, file, "voice.wav", item.role})
		if err != nil || result.Project.Clips[0].Volume != item.volume || result.Project.Clips[0].Track != "audio" {
			t.Fatal("incorrect import volume", err, result)
		}
	}
	subtitle := ownedSubtitle(t, Project{Directory: directory}, "voice.vtt", "WEBVTT\n\n00:00.000 --> 00:01.000\nx")
	for _, item := range []ImportRequest{{p, file, "voice.wav", "unknown"}, {p, request.Assets[0].Path, "fixture.mp4", "narration"}, {p, subtitle, "voice.vtt", "narration"}} {
		if _, err := renderer.PrepareImport(context.Background(), item); err == nil {
			t.Fatal("accepted non-audio narration or invalid role")
		}
	}
}

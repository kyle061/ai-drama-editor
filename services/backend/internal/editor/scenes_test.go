package editor

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestCoverSamplingDecodesStillWithoutSeeking(t *testing.T) {
	_, _, directory := renderFixture(t)
	photo := filepath.Join(directory, "静帧 封面.png")
	var pixels bytes.Buffer
	if err := png.Encode(&pixels, image.NewRGBA(image.Rect(0, 0, 160, 90))); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(photo, pixels.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	data, err := SampleCoverFrame(context.Background(), photo, 0, 1, true)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || decoded.Width != 640 || decoded.Height != 360 {
		t.Fatalf("unexpected decoded still: %+v %v", decoded, err)
	}
}

func visualCutFixture(t *testing.T) (*Renderer, Project, string) {
	t.Helper()
	renderer, _, directory := renderFixture(t)
	file := filepath.Join(directory, "explicit-black-white-black-fixture.mp4")
	if _, err := run(context.Background(), "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=160x90:r=30:d=1", "-f", "lavfi", "-i", "color=white:s=160x90:r=30:d=1", "-f", "lavfi", "-i", "color=black:s=160x90:r=30:d=1", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", file); err != nil {
		t.Fatal(err)
	}
	digest, err := qualityHash(context.Background(), file)
	if err != nil {
		t.Fatal(err)
	}
	asset := Asset{ID: "asset_fixture", Kind: "video", Name: "visual-cuts.mp4", Status: "ready", Path: file, DurationMS: 3000, ContentSHA256: digest}
	p := Project{FormatVersion: 1, ID: "project_fixture", Name: "镜头分割验收", Mode: "edit", Aspect: "16:9", FPS: 30, Directory: directory, Assets: []Asset{asset}}
	return renderer, p, file
}

func TestRealSceneCutsAndSourceIntegrity(t *testing.T) {
	_, p, file := visualCutFixture(t)
	before, _ := os.ReadFile(file)
	digest := p.Assets[0].ContentSHA256
	report, err := DetectSourceScenes(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	if len(report.Sources) != 1 || len(report.Sources[0].Cuts) != 2 || report.Sources[0].SHA256 != digest || report.Sources[0].Truncated {
		t.Fatal("incorrect measured cuts", report)
	}
	for i, cut := range report.Sources[0].Cuts {
		if math.Abs(cut.SourceMS-float64((i+1)*1000)) > 34 || cut.Score <= 0.30 {
			t.Fatal("incorrect source time", cut)
		}
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("detection changed source")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = DetectSourceScenes(ctx, p); err == nil {
		t.Fatal("cancel ignored")
	}
	p.Assets[0].ContentSHA256 = strings.Repeat("a", 64)
	if _, err = DetectSourceScenes(context.Background(), p); err == nil {
		t.Fatal("changed source accepted")
	}
	p.Assets[0].ContentSHA256 = digest
	alias := filepath.Join(p.Directory, "alias.mp4")
	os.Symlink(file, alias)
	p.Assets[0].Path = alias
	if _, err = DetectSourceScenes(context.Background(), p); err == nil {
		t.Fatal("symlink accepted")
	}
	p.Assets[0].Path = file
	os.WriteFile(file, []byte("explicit damaged fixture"), 0600)
	p.Assets[0].ContentSHA256 = ""
	if _, err = DetectSourceScenes(context.Background(), p); err == nil {
		t.Fatal("corrupt source accepted")
	}
}

func TestPrepareSceneSplitMapsMeasuredCutsToTrimmedTimeline(t *testing.T) {
	renderer, p, file := visualCutFixture(t)
	ctx := context.Background()
	clip := Clip{ID: "selected_clip", AssetID: p.Assets[0].ID, Track: "video", SourceInMS: 500, SourceOutMS: 2700, TimelineInMS: 4000, CropX: 0.5, CropY: 0.5, Volume: 1, AudioStatus: "none"}
	p.Clips = []Clip{
		{ID: "second_instance", AssetID: clip.AssetID, Track: "video", SourceOutMS: 1000, CropX: 0.5, CropY: 0.5, Volume: 1, AudioStatus: "none", Locked: true},
		clip,
	}
	p.Cues = []Cue{{ID: "cue_fixture", GroupID: "group_fixture", ClipID: clip.ID, OffsetMS: 200, DurationMS: 1000, Language: "zh", Role: "source", Text: "字幕横跨第一个切点", Origin: "manual", Quality: "source"}}
	result, err := renderer.PrepareSceneSplit(ctx, p, clip.ID)
	if err != nil || len(result.Operations) != 2 || len(result.Clips) != 4 || len(result.Cues) != 2 {
		t.Fatalf("two real cuts should produce three selected segments and preserve subtitles: %+v, %v", result, err)
	}
	if !reflect.DeepEqual(result.Clips[0], p.Clips[0]) || p.Clips[1] != clip || len(p.Cues) != 1 {
		t.Fatal("detached operation changed another timeline instance or original project")
	}
	for i, record := range result.Operations {
		var cmd Command
		if err := json.Unmarshal(record.Parameters, &cmd); err != nil {
			t.Fatal(err)
		}
		at := float64(i+1) * 1000
		right := result.Clips[i+2]
		if cmd.Type != "split" || cmd.AtSourceMS == nil || math.Abs(*cmd.AtSourceMS-at) > 34 ||
			right.ID != cmd.RightID || math.Abs(right.TimelineInMS-(clip.TimelineInMS+at-clip.SourceInMS)) > 34 {
			t.Fatalf("cut %d lost source position: %+v %+v", i, cmd, right)
		}
	}
	if result.Clips[3].SourceOutMS != clip.SourceOutMS || result.Cues[0].DurationMS+result.Cues[1].DurationMS != p.Cues[0].DurationMS ||
		result.Cues[1].ClipID != result.Clips[2].ID || result.Cues[1].OffsetMS != 0 {
		t.Fatal("source extent or subtitle mapping changed")
	}
	if err := renderer.VerifySceneSplitSource(ctx, p, result.SourceHashes); err != nil {
		t.Fatalf("silent video should pass confirm-time verification: %v", err)
	}

	p.Clips[1].SourceInMS, p.Clips[1].SourceOutMS = 1000, 2000
	p.Cues = nil
	boundaries, err := renderer.PrepareSceneSplit(ctx, p, clip.ID)
	if err != nil || len(boundaries.Operations) != 0 || boundaries.Cues == nil {
		t.Fatalf("clip boundary cuts should be read-only: %+v, %v", boundaries, err)
	}
	if err := os.WriteFile(file, []byte("changed fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := renderer.VerifySceneSplitSource(ctx, p, result.SourceHashes); err == nil {
		t.Fatal("confirm-time verification accepted a changed source")
	}
}

func TestSceneParserBoundsAndNoInventedCuts(t *testing.T) {
	text := "unrelated pts_time:8 lavfi.scene_score=1\n[Parsed_metadata_2] frame:0 pts_time:1\n[Parsed_metadata_2] lavfi.scene_score=0.8\n[Parsed_metadata_2] frame:1 pts_time:2\n[Parsed_metadata_2] lavfi.scene_score=0.9\n[Parsed_metadata_2] frame:2 pts_time:3\n[Parsed_metadata_2] lavfi.scene_score=NaN\n"
	cuts, truncated, err := parseSceneLines(strings.NewReader(text), 4000, 1)
	if err != nil || !truncated || len(cuts) != 1 || cuts[0].SourceMS != 1000 {
		t.Fatal(cuts, truncated, err)
	}
	cuts, truncated, err = parseSceneLines(strings.NewReader("no detection metadata\n"), 4000, 300)
	if err != nil || truncated || len(cuts) != 0 {
		t.Fatal("invented cuts", cuts, truncated, err)
	}
}

func TestSceneDetectionRejectsMissingOrExternalAssets(t *testing.T) {
	_, _, directory := renderFixture(t)
	if _, err := DetectSourceScenes(context.Background(), Project{Directory: directory}); err == nil {
		t.Fatal("empty detection succeeded")
	}
	file := filepath.Join(t.TempDir(), "external.mp4")
	os.WriteFile(file, []byte("fixture"), 0600)
	p := Project{Directory: directory, Assets: []Asset{{Kind: "video", Status: "ready", Path: file}}}
	if _, err := DetectSourceScenes(context.Background(), p); err == nil {
		t.Fatal("external source accepted")
	}
}

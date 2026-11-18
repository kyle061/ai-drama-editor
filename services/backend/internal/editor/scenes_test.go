package editor

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRealSceneCutsAndSourceIntegrity(t *testing.T) {
	_, _, directory := renderFixture(t)
	file := filepath.Join(directory, "explicit-black-white-black-fixture.mp4")
	if _, err := run(context.Background(), "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=160x90:r=30:d=1", "-f", "lavfi", "-i", "color=white:s=160x90:r=30:d=1", "-f", "lavfi", "-i", "color=black:s=160x90:r=30:d=1", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", file); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(file)
	digest, _ := qualityHash(context.Background(), file)
	p := Project{Directory: directory, Assets: []Asset{{ID: "asset_fixture", Kind: "video", Status: "ready", Path: file, ContentSHA256: digest}}}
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
	alias := filepath.Join(directory, "alias.mp4")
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

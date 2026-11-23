package editor

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

var testRoughCutOptions = RoughCutOptions{ThresholdDB: -35, MinSilenceMS: 650, PaddingMS: 120}

func roughCutFixture(t *testing.T) (*Renderer, Project) {
	t.Helper()
	renderer, _, directory := renderFixture(t)
	file := filepath.Join(directory, "imports", "rough-cut-fixture.mp4")
	// Exact four-second fixture: quarter-second leading silence, tone, a
	// one-second pause, another tone, and a terminal one-second silence.
	audio := "aevalsrc=if(lt(t\\,0.25)+between(t\\,1\\,2)+gte(t\\,3)\\,0\\,0.1*sin(2*PI*440*t)):s=48000:d=4"
	if _, err := run(context.Background(), "ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:d=4", "-f", "lavfi", "-i", audio, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file); err != nil {
		t.Fatal(err)
	}
	asset := Asset{ID: "source_fixture", Kind: "video", Path: file, Name: "rough-cut-fixture.mp4", DurationMS: 4000, HasAudio: true, Status: "ready"}
	p := Project{FormatVersion: 1, ID: "project_fixture", Name: "停顿检测验收", Directory: directory, Mode: "edit", Aspect: "16:9", FPS: 30, Assets: []Asset{asset}, Clips: []Clip{{ID: "clip_fixture", AssetID: asset.ID, Track: "video", SourceOutMS: 4000, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"}}}
	return renderer, p
}

func TestRoughCutRealMeasuredPauseAndEditableRanges(t *testing.T) {
	renderer, p := roughCutFixture(t)
	ctx := context.Background()
	p.Cues = []Cue{{ID: "source_cue", GroupID: "source_group", ClipID: p.Clips[0].ID, OffsetMS: 2300, DurationMS: 500, Language: "zh", Role: "source", Text: "保留下来的字幕", Origin: "manual", Quality: "source", ManualProof: true}}
	original, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	result, err := renderer.PrepareRoughCut(ctx, p, testRoughCutOptions)
	if err != nil {
		t.Fatal(err)
	}
	after, err := json.Marshal(p)
	if err != nil || !bytes.Equal(after, original) {
		t.Fatal("analysis changed the caller's project", err)
	}
	if len(result.Project.Clips) != 2 || len(result.Operations) != 2 || len(result.SourceHashes) != 1 || result.Report.SummarySource != "validated-result" || !strings.Contains(result.Report.Summary, "1 段") {
		t.Fatalf("unexpected result: %#v", result)
	}
	first, second := result.Project.Clips[0], result.Project.Clips[1]
	if first.SourceInMS != 0 || math.Abs(first.SourceOutMS-1120) > 30 || math.Abs(second.SourceInMS-1880) > 30 || second.SourceOutMS != 4000 || second.TimelineInMS != first.Duration() {
		t.Fatalf("incorrect retained source ranges or gap: %+v, %+v", first, second)
	}
	if len(result.Project.Cues) != 1 || result.Project.Cues[0].ID != p.Cues[0].ID || result.Project.Cues[0].Text != p.Cues[0].Text || !result.Project.Cues[0].ManualProof || result.Project.Cues[0].ClipID != second.ID || second.SourceInMS+result.Project.Cues[0].OffsetMS != p.Cues[0].OffsetMS {
		t.Fatalf("a retained subtitle was moved to the wrong source position or modified: %+v", result.Project.Cues)
	}
	// Multiple uses of the same source reuse measurement but each receives
	// distinct edit IDs. An original lock anchor must stay in its position.
	multi, err := clone(p)
	if err != nil {
		t.Fatal(err)
	}
	multi.Clips[0].Locked = true
	for i, id := range []string{"clip_repeat_1", "clip_repeat_2"} {
		copy := p.Clips[0]
		copy.ID = id
		copy.TimelineInMS = float64(4000 * (i + 1))
		multi.Clips = append(multi.Clips, copy)
	}
	repeated, err := renderer.PrepareRoughCut(ctx, multi, testRoughCutOptions)
	if err != nil {
		t.Fatal(err)
	}
	if len(repeated.Project.Clips) != 5 || len(repeated.SourceHashes) != 1 || !strings.Contains(repeated.Report.Summary, "2 段") || !reflect.DeepEqual(repeated.Project.Clips[0], multi.Clips[0]) {
		t.Fatal("repeated ranges or lock anchor changed", repeated.Report)
	}
	for i, keep := range repeated.Report.Clips {
		if i > 0 {
			previous := repeated.Report.Clips[i-1]
			if math.Abs(keep.TimelineInMS-previous.TimelineInMS-(previous.SourceOutMS-previous.SourceInMS)) > 0.001 {
				t.Fatal("non-contiguous rough cut", repeated.Report.Clips)
			}
		}
	}
	if err := renderer.VerifyRoughCutSources(ctx, p, result.SourceHashes); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.Assets[0].Path, []byte("deliberate source replacement fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := renderer.VerifyRoughCutSources(ctx, p, result.SourceHashes); err == nil || !strings.Contains(err.Error(), "变化") {
		t.Fatalf("changed source was accepted: %v", err)
	}
}

func TestRoughCutProtectionAndReadOnlyResults(t *testing.T) {
	renderer, p := roughCutFixture(t)
	ctx := context.Background()
	for _, test := range []struct {
		name string
		edit func(*Project)
	}{
		{"inside-existing-subtitle", func(p *Project) {
			p.Cues = []Cue{{ID: "source_cue", GroupID: "source_group", ClipID: p.Clips[0].ID, OffsetMS: 1300, DurationMS: 200, Language: "zh", Role: "source", Text: "保留已校对字幕", Origin: "manual", Quality: "source"}}
		}},
		{"whole-clip-quiet", func(p *Project) { p.Clips[0].SourceInMS, p.Clips[0].SourceOutMS = 1050, 1950 }},
		{"locked-following-clip", func(p *Project) {
			p.Clips = append(p.Clips, Clip{ID: "locked_fixture", AssetID: p.Assets[0].ID, Track: "video", TimelineInMS: 4000, SourceOutMS: 1000, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native", Locked: true})
		}},
		{"must-keep", func(p *Project) { p.Clips[0].MustKeep = true }},
		{"muted", func(p *Project) { p.Clips[0].Volume = 0 }},
		{"fade", func(p *Project) { p.Clips[0].AudioFadeInMS = 400 }},
		{"no-audio", func(p *Project) { p.Clips[0].AudioStatus, p.Assets[0].HasAudio = "none", false }},
	} {
		t.Run(test.name, func(t *testing.T) {
			project, err := clone(p)
			if err != nil {
				t.Fatal(err)
			}
			test.edit(&project)
			result, err := renderer.PrepareRoughCut(ctx, project, testRoughCutOptions)
			if err != nil || result.Report.Summary == "" || len(result.SourceHashes) != 0 || len(result.Operations) != 0 || !reflect.DeepEqual(project, result.Project) {
				t.Fatalf("protected edit should produce an informative read-only result: %+v, %v", result, err)
			}
		})
	}
}

func TestRoughCutRejectsConflictsAndOutOfScopePaths(t *testing.T) {
	renderer, p := roughCutFixture(t)
	ctx := context.Background()
	project, _ := clone(p)
	project.Clips[0].TimelineInMS = 200
	if _, err := renderer.PrepareRoughCut(ctx, project, testRoughCutOptions); err == nil || !strings.Contains(err.Error(), "空白") {
		t.Fatalf("timeline gap accepted: %v", err)
	}
	project, _ = clone(p)
	project.Assets[0].Path = filepath.Join(t.TempDir(), "outside.mp4")
	if err := os.WriteFile(project.Assets[0].Path, []byte("outside"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := renderer.PrepareRoughCut(ctx, project, testRoughCutOptions); err == nil || !strings.Contains(err.Error(), "不属于") {
		t.Fatalf("out-of-scope video accepted: %v", err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := renderer.PrepareRoughCut(cancelled, p, testRoughCutOptions); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancellation was not observed: %v", err)
	}
}

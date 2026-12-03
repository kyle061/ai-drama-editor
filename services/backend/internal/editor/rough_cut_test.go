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
	// Exact four-second fixture: quarter-second leading silence, tone, a
	// one-second pause, another tone, and a terminal one-second silence.
	return roughCutFixtureWithSilence(t, 4000, `lt(t\,0.25)+between(t\,1\,2)+gte(t\,3)`)
}

func roughCutFixtureWithSilence(t *testing.T, durationMS float64, silence string) (*Renderer, Project) {
	t.Helper()
	renderer, _, directory := renderFixture(t)
	file := filepath.Join(directory, "imports", "rough-cut-fixture.mp4")
	duration := f(durationMS / 1000)
	audio := `aevalsrc=if(` + silence + `\,0\,0.1*sin(2*PI*440*t)):s=48000:d=` + duration
	if _, err := run(context.Background(), "ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:d="+duration, "-f", "lavfi", "-i", audio, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file); err != nil {
		t.Fatal(err)
	}
	asset := Asset{ID: "source_fixture", Kind: "video", Path: file, Name: "rough-cut-fixture.mp4", DurationMS: durationMS, HasAudio: true, Status: "ready"}
	p := Project{FormatVersion: 1, ID: "project_fixture", Name: "停顿检测验收", Directory: directory, Mode: "edit", Aspect: "16:9", FPS: 30, Assets: []Asset{asset}, Clips: []Clip{{ID: "clip_fixture", AssetID: asset.ID, Track: "video", SourceOutMS: durationMS, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"}}}
	return renderer, p
}

func TestRoughCutSelectAndReselectMeasuredPauses(t *testing.T) {
	renderer, p := roughCutFixtureWithSilence(t, 6000, `between(t\,1\,2)+between(t\,3\,4.4)`)
	ctx := context.Background()
	full, err := renderer.PrepareRoughCut(ctx, p, testRoughCutOptions)
	if err != nil || len(full.Candidates) != 2 || len(full.Project.Clips) != 3 {
		t.Fatalf("expected two measured pauses: %+v, %v", full.Candidates, err)
	}
	first, second := full.Candidates[0], full.Candidates[1]
	if first.ID == second.ID || first.AssetID != p.Assets[0].ID || first.ClipID != p.Clips[0].ID || math.Abs(first.DetectedSourceInMS-1000) > 30 || math.Abs(first.DetectedSourceOutMS-2000) > 30 || math.Abs(second.SourceInMS-3120) > 30 || math.Abs(second.SourceOutMS-4280) > 30 || first.SourceInMS != first.TimelineInMS || first.SourceOutMS != first.TimelineOutMS {
		t.Fatalf("incorrect measured or projected candidate evidence: %+v", full.Candidates)
	}
	// The re-selection uses staged measurements. The same missing source must
	// still block the later confirm-time verification.
	file := p.Assets[0].Path
	if err := os.Rename(file, file+".hidden"); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.Rename(file+".hidden", file) }()
	selectCuts := func(excluded ...string) RoughCutResult {
		t.Helper()
		result, err := SelectRoughCut(ctx, p, testRoughCutOptions, full.Candidates, full.SourceHashes, excluded)
		if err != nil || !reflect.DeepEqual(result.Candidates, full.Candidates) || !reflect.DeepEqual(result.SourceHashes, full.SourceHashes) {
			t.Fatalf("selection discarded original evidence: %+v, %v", result, err)
		}
		return result
	}
	refined := selectCuts(first.ID)
	if len(refined.Project.Clips) != 2 || refined.Project.Clips[0].SourceOutMS != second.SourceInMS || refined.Project.Clips[1].SourceInMS != second.SourceOutMS || !strings.Contains(refined.Report.Summary, "保留 1 段") {
		t.Fatalf("wrong pause was removed: %+v", refined.Project.Clips)
	}
	kept := selectCuts(first.ID, second.ID)
	if len(kept.Operations) != 0 || !reflect.DeepEqual(kept.Project, p) || !strings.Contains(kept.Report.Summary, "全部 2 段") {
		t.Fatalf("excluding every pause was not read-only: %+v", kept)
	}
	reselected := selectCuts()
	if !reflect.DeepEqual(reselected.Project.Clips, full.Project.Clips) || reselected.Report.DurationMS != full.Report.DurationMS {
		t.Fatal("reselecting original candidates changed the compiled result")
	}
	if err := renderer.VerifyRoughCutSources(ctx, p, refined.SourceHashes); err == nil {
		t.Fatal("confirmation verification accepted unavailable source")
	}
	if _, err := SelectRoughCut(ctx, p, testRoughCutOptions, full.Candidates, full.SourceHashes, []string{"unknown-id"}); err == nil {
		t.Fatal("unknown candidate was accepted")
	}
	if _, err := SelectRoughCut(ctx, p, testRoughCutOptions, full.Candidates, full.SourceHashes, []string{first.ID, first.ID}); err == nil {
		t.Fatal("duplicate exclusion was accepted")
	}
	tampered := append([]RoughCutCandidate(nil), full.Candidates...)
	tampered[0].TimelineInMS++
	if _, err := SelectRoughCut(ctx, p, testRoughCutOptions, tampered, full.SourceHashes, nil); err == nil {
		t.Fatal("manipulated candidate was accepted")
	}
	p.Clips[0].MustKeep = true
	if _, err := SelectRoughCut(ctx, p, testRoughCutOptions, full.Candidates, full.SourceHashes, nil); err == nil {
		t.Fatal("newly protected clip was accepted")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := SelectRoughCut(cancelled, p, testRoughCutOptions, full.Candidates, full.SourceHashes, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("selection ignored cancellation: %v", err)
	}
	p.History = []History{
		{ID: "prior_history"},
		{ID: "confirmed_history", RoughCut: &RoughCutReview{Options: testRoughCutOptions, Candidates: refined.Candidates, ExcludedIDs: []string{first.ID}}},
	}
	cloned, err := clone(p)
	if err != nil || !reflect.DeepEqual(cloned.History, p.History) {
		t.Fatalf("clone lost old or confirmed review metadata: %+v, %v", cloned.History, err)
	}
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

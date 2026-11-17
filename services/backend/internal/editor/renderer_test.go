package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func renderFixture(t *testing.T) (*Renderer, RenderRequest, string) {
	t.Helper()
	name := "ffmpeg"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	file, err := filepath.Abs(filepath.Join("../../../../node_modules/ffmpeg-static", name))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file); err != nil {
		file, err = exec.LookPath(name)
		if err != nil {
			t.Fatal("real FFmpeg is required for renderer tests")
		}
	}
	t.Setenv("AUTO_STUDIO_FFMPEG", file)
	root := t.TempDir()
	directory := filepath.Join(root, "projects", "project_fixture")
	if err := os.MkdirAll(filepath.Join(directory, "imports"), 0700); err != nil {
		t.Fatal(err)
	}
	source := filepath.Join(directory, "imports", "片段'1.mp4")
	if _, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source); err != nil {
		t.Fatal(err)
	}
	asset := Asset{ID: "asset_fixture", Kind: "video", Path: source, Name: "fixture.mp4", DurationMS: 1000, HasAudio: true, Status: "ready"}
	p := Project{ID: "project_fixture", Name: "真实渲染测试", Aspect: "16:9", FPS: 30000.0 / 1001, Assets: []Asset{asset}, Clips: []Clip{
		{ID: "clip_first", AssetID: asset.ID, Track: "video", SourceOutMS: 1000, Volume: 0.7, CropX: 0.35, CropY: 0.5, AudioStatus: "native", TransitionIn: &Transition{Type: "fade", DurationMS: 200}},
		{ID: "clip_second", AssetID: asset.ID, Track: "video", TimelineInMS: 1500, SourceOutMS: 500, Volume: 1, CropX: 0.5, CropY: 0.5, AudioStatus: "imported", ImportedAudioAssetID: asset.ID},
		{ID: "clip_music", AssetID: asset.ID, Track: "audio", TimelineInMS: 500, SourceOutMS: 1000, Volume: 0.2, CropX: 0.5, CropY: 0.5, AudioStatus: "native"},
	}, Cues: []Cue{{ID: "cue_fixture", GroupID: "group_fixture", ClipID: "clip_second", DurationMS: 400, Language: "zh", Role: "source", Text: "真实字幕 immutable", Origin: "manual", Quality: "source"}}}
	doc, err := protocol(p)
	if err != nil {
		t.Fatal(err)
	}
	data, err := edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	renderer, err := NewRenderer(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(renderer.Close)
	return renderer, RenderRequest{ID: "job_fixture", EDL: data, Assets: p.Assets}, directory
}

func awaitRender(t *testing.T, renderer *Renderer, id string) RenderJob {
	t.Helper()
	deadline := time.After(20 * time.Second)
	for {
		job, err := renderer.Get(id)
		if err != nil {
			t.Fatal(err)
		}
		if job.State != "running" {
			return job
		}
		select {
		case <-deadline:
			t.Fatal("real render timed out")
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func assertRenderClean(t *testing.T, directory string, exports int) {
	t.Helper()
	entries, err := os.ReadDir(directory)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".render-native-") {
			t.Fatal("unfinished render directory remains", entry.Name())
		}
	}
	files, err := os.ReadDir(filepath.Join(directory, "exports"))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if len(files) != exports {
		t.Fatalf("expected %d output files, got %d", exports, len(files))
	}
}

func TestDetachedRendererRealEDLAndSingleAuthority(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	sentinel := []byte(`{"desktop":"sole authority","unknownMetadata":[1,2,3]}`)
	projectFile := filepath.Join(directory, "project.json")
	if err := os.WriteFile(projectFile, sentinel, 0600); err != nil {
		t.Fatal(err)
	}
	source, _ := os.ReadFile(request.Assets[0].Path)
	original, _ := json.Marshal(request)
	job, err := renderer.Start(request)
	if err != nil || job.State != "running" {
		t.Fatal(job, err)
	}
	// Caller edits after submission cannot mutate the accepted snapshot.
	request.EDL[0] = '?'
	request.Assets[0].Path = "missing.mp4"
	job = awaitRender(t, renderer, job.ID)
	if job.State != "completed" || job.Progress != 100 || job.OutputPath == "" {
		t.Fatal(job)
	}
	if saved, _ := os.ReadFile(projectFile); string(saved) != string(sentinel) {
		t.Fatal("renderer touched the editor's project file")
	}
	var originalRequest RenderRequest
	if err := json.Unmarshal(original, &originalRequest); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(originalRequest.Assets[0].Path); sha256.Sum256(data) != sha256.Sum256(source) {
		t.Fatal("source changed")
	}
	if receipt, err := renderer.Start(originalRequest); err != nil || receipt.OutputPath != job.OutputPath {
		t.Fatal("same ID replayed export", receipt, err)
	}
	originalRequest.Assets[0].Name = "changed"
	if _, err := renderer.Start(originalRequest); err == nil {
		t.Fatal("conflicting snapshot reused task ID")
	}
	if cancelled, err := renderer.Cancel(context.Background(), job.ID); err != nil || cancelled.State != "completed" {
		t.Fatal("late cancellation discarded completed output", cancelled, err)
	}
	srt, err := os.ReadFile(strings.TrimSuffix(job.OutputPath, ".mp4") + ".srt")
	if err != nil || !strings.Contains(string(srt), "00:00:01,500 --> 00:00:01,900\n真实字幕 immutable") {
		t.Fatal(string(srt), err)
	}
	assertRenderClean(t, directory, 2)
}

func TestDetachedRendererCancelAndClose(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	if _, err := renderer.Cancel(context.Background(), request.ID); err != nil {
		t.Fatal(err)
	}
	if job, err := renderer.Start(request); err != nil || job.State != "cancelled" {
		t.Fatal("delayed submission started after cancellation", job, err)
	}
	request.ID = "job_running"
	job, err := renderer.Start(request)
	if err != nil {
		t.Fatal(err)
	}
	another := request
	another.ID = "job_duplicate_project"
	if _, err := renderer.Start(another); err == nil {
		t.Fatal("two concurrent renders accepted for one project")
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		files, _ := filepath.Glob(filepath.Join(directory, ".render-native-*"))
		if len(files) > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("render did not start")
		}
		time.Sleep(5 * time.Millisecond)
	}
	job, err = renderer.Cancel(context.Background(), job.ID)
	if err != nil || job.State != "cancelled" || job.OutputPath != "" {
		t.Fatal(job, err)
	}
	assertRenderClean(t, directory, 0)
	request.ID = "job_shutdown"
	if _, err := renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	renderer.Close()
	if job, _ := renderer.Get(request.ID); job.State != "cancelled" {
		t.Fatal("shutdown did not wait for cancellation", job)
	}
	request.ID = "job_after_close"
	if _, err := renderer.Start(request); err == nil {
		t.Fatal("closed renderer accepted work")
	}
	assertRenderClean(t, directory, 0)
}

func TestDetachedRendererRejectsPathsAndCleansFailures(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	original := request.Assets[0].Path
	external := filepath.Join(t.TempDir(), "outside.mp4")
	if err := os.WriteFile(external, []byte("outside source"), 0600); err != nil {
		t.Fatal(err)
	}
	request.Assets[0].Path = external
	if _, err := renderer.Start(request); err == nil {
		t.Fatal("external asset accepted")
	}
	link := filepath.Join(directory, "imports", "external-link.mp4")
	if err := os.Symlink(external, link); err == nil {
		request.Assets[0].Path = link
		if _, err := renderer.Start(request); err == nil {
			t.Fatal("symlink escaped project")
		}
	}
	request.Assets[0].Path = original
	if err := os.WriteFile(original, []byte("explicit corrupt media fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	job, err := renderer.Start(request)
	if err != nil {
		t.Fatal(err)
	}
	job = awaitRender(t, renderer, job.ID)
	if job.State != "failed" || job.Error == "" || job.OutputPath != "" {
		t.Fatal("media failure was not reported", job)
	}
	assertRenderClean(t, directory, 0)
}

func TestDetachedRendererCannotWriteThroughExternalExportDirectory(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	external := t.TempDir()
	if err := os.Symlink(external, filepath.Join(directory, "exports")); err != nil {
		t.Skip("platform does not permit test symlinks")
	}
	job, err := renderer.Start(request)
	if err != nil {
		t.Fatal(err)
	}
	job = awaitRender(t, renderer, job.ID)
	if job.State != "failed" || !strings.Contains(job.Error, "导出目录") {
		t.Fatal(job)
	}
	if files, _ := os.ReadDir(external); len(files) != 0 {
		t.Fatal("renderer wrote outside project")
	}
	assertRenderClean(t, directory, 0)
}

func TestRenderReceiptsAreBoundedWithoutEvictingActiveJobs(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	job, err := renderer.Start(request)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 130; i++ {
		if _, err := renderer.Cancel(context.Background(), fmt.Sprintf("cancel_%d", i)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := renderer.Get("cancel_0"); err == nil {
		t.Fatal("expired terminal receipt retained")
	}
	if _, err := renderer.Get(job.ID); err != nil {
		t.Fatal("active job evicted", err)
	}
	if receipt, err := renderer.Cancel(context.Background(), job.ID); err != nil || receipt.State != "cancelled" {
		t.Fatal(receipt, err)
	}
}

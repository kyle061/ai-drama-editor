package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"crypto/sha256"
	byteorder "encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestEnhancedVolumeIsMeasuredInDecodedOutput(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	doc.Tracks[0].Clips = doc.Tracks[0].Clips[:1]
	doc.Tracks[0].Clips[0].TransitionIn = nil
	doc.Tracks[1].Clips = []edl.EdlClip{}
	doc.Subtitles = []edl.EdlSubtitle{}
	levels := []float64{}
	for i, volume := range []float64{1, 2} {
		doc.Tracks[0].Clips[0].Volume = volume
		request.ID = fmt.Sprintf("volume_%d", i)
		request.EDL, _ = edl.Serialize(doc)
		if _, err = renderer.Start(request); err != nil {
			t.Fatal(err)
		}
		job := awaitRender(t, renderer, request.ID)
		if job.State != "completed" {
			t.Fatal(job.Error)
		}
		pcm, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", "0.2", "-i", job.OutputPath, "-t", "0.5", "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1")
		if err != nil {
			t.Fatal(err)
		}
		sum := 0.0
		for n := 0; n+4 <= len(pcm); n += 4 {
			value := float64(math.Float32frombits(byteorder.LittleEndian.Uint32(pcm[n : n+4])))
			sum += value * value
		}
		levels = append(levels, math.Sqrt(sum/float64(len(pcm)/4)))
	}
	if ratio := levels[1] / levels[0]; ratio < 1.9 || ratio > 2.1 {
		t.Fatal("200% gain not present in decoded audio", levels, ratio)
	}
}

func TestSpeedFilterAndFlashTransitionExport(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	video := doc.Tracks[0].Clips[0]
	video.TimelineStart = 0
	video.SourceStart = 0
	video.SourceDuration = ticks(1000)
	video.TimelineDuration = ticks(667)
	video.Speed = 1.5
	video.TransitionIn = &edl.EdlTransition{Type: "flash", DurationTicks: ticks(100)}
	video.TransitionOut = &edl.EdlTransitionOut{Type: "fade", DurationTicks: ticks(100)}
	video.Filter = &edl.EdlClipFilter{Preset: "cinema"}
	doc.Tracks[0].Clips = []edl.EdlClip{video}
	for i := range doc.Tracks[1:] {
		doc.Tracks[i+1].Clips = []edl.EdlClip{}
	}
	doc.Subtitles = []edl.EdlSubtitle{}
	request.ID = "speed_filter_flash"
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
	data, err := run(context.Background(), "ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", job.OutputPath)
	if err != nil {
		t.Fatal(err)
	}
	seconds, err := strconv.ParseFloat(strings.TrimSpace(string(data)), 64)
	if err != nil || math.Abs(seconds*1000-667) > 150 {
		t.Fatalf("unexpected rendered duration %q", strings.TrimSpace(string(data)))
	}
	streams, err := run(context.Background(), "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", job.OutputPath)
	if err != nil || strings.TrimSpace(string(streams)) != "video" {
		t.Fatalf("missing video stream: %s %v", streams, err)
	}
	streams, err = run(context.Background(), "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", job.OutputPath)
	if err != nil || strings.TrimSpace(string(streams)) != "audio" {
		t.Fatalf("missing audio stream: %s %v", streams, err)
	}
}

func TestMultiLayerSpeedFilterAndTransitionsExport(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	main := doc.Tracks[0].Clips[0]
	main.TimelineStart = 0
	main.SourceStart = 0
	main.SourceDuration = ticks(1000)
	main.TimelineDuration = ticks(667)
	main.Speed = 1.5
	main.TransitionIn = &edl.EdlTransition{Type: "flash", DurationTicks: ticks(100)}
	main.TransitionOut = &edl.EdlTransitionOut{Type: "fade", DurationTicks: ticks(100)}
	main.Filter = &edl.EdlClipFilter{Preset: "cinema"}
	overlay := main
	overlay.Id = "clip_overlay"
	overlay.Box = &edl.EdlBox{X: 1200, Y: 80, W: 640, H: 360}
	doc.Tracks[0].Clips = []edl.EdlClip{main}
	doc.Tracks = append(doc.Tracks, edl.EdlTrack{Id: "track-video-1", Type: "video", Name: "V2", Order: 1, Clips: []edl.EdlClip{overlay}})
	for i := range doc.Tracks {
		if doc.Tracks[i].Type == "audio" {
			doc.Tracks[i].Clips = []edl.EdlClip{}
		}
	}
	doc.Subtitles = []edl.EdlSubtitle{}
	request.ID = "multi_layer_speed_filter_flash"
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
	data, err := run(context.Background(), "ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", job.OutputPath)
	if err != nil {
		t.Fatal(err)
	}
	seconds, err := strconv.ParseFloat(strings.TrimSpace(string(data)), 64)
	if err != nil || math.Abs(seconds*1000-667) > 150 {
		t.Fatalf("unexpected multi-layer duration %q", strings.TrimSpace(string(data)))
	}
	for _, stream := range []string{"v:0", "a:0"} {
		value, probeErr := run(context.Background(), "ffprobe", "-v", "error", "-select_streams", stream, "-show_entries", "stream=codec_type", "-of", "csv=p=0", job.OutputPath)
		if probeErr != nil || strings.TrimSpace(string(value)) == "" {
			t.Fatalf("missing %s stream: %s %v", stream, value, probeErr)
		}
	}
}

func TestAudioFadesMeasuredAfterTrimAndTimelineDelay(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	source := request.Assets[0].Path
	original, err := os.ReadFile(source)
	if err != nil {
		t.Fatal(err)
	}
	base, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"native", "imported", "background"} {
		t.Run(kind, func(t *testing.T) {
			doc := base
			doc.Tracks = append([]edl.EdlTrack{}, base.Tracks...)
			video := base.Tracks[0].Clips[0]
			video.TransitionIn = nil
			video.Volume = 1
			video.SourceStart = ticks(100)
			video.SourceDuration = ticks(800)
			video.TimelineDuration = ticks(800)
			doc.Tracks[0].Clips = []edl.EdlClip{video}
			doc.Tracks[1].Clips = []edl.EdlClip{}
			doc.Subtitles = []edl.EdlSubtitle{}
			clip := &doc.Tracks[0].Clips[0]
			delay := 0.0
			if kind == "imported" {
				clip.AudioStatus = "imported"
				clip.ImportedAudioAssetId = &clip.AssetId
			}
			if kind == "background" {
				clip.Volume = 0
				clip.SourceStart, clip.SourceDuration, clip.TimelineDuration = 0, ticks(1000), ticks(1000)
				audio := video
				audio.Id = "background"
				audio.TimelineStart = ticks(100)
				doc.Tracks[1].Clips = []edl.EdlClip{audio}
				clip = &doc.Tracks[1].Clips[0]
				delay = .1
			}
			fade := ticks(250)
			clip.AudioFadeInTicks, clip.AudioFadeOutTicks = &fade, &fade
			request.ID = "fades_" + kind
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
			pcm, err := run(context.Background(), "ffmpeg", "-v", "error", "-i", job.OutputPath, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1")
			if err != nil {
				t.Fatal(err)
			}
			rms := func(start, end float64) float64 {
				first, last := int((delay+start)*48000), int((delay+end)*48000)
				if last*4 > len(pcm) {
					t.Fatal("output too short")
				}
				sum := 0.0
				for n := first; n < last; n++ {
					v := float64(math.Float32frombits(byteorder.LittleEndian.Uint32(pcm[n*4 : n*4+4])))
					sum += v * v
				}
				return math.Sqrt(sum / float64(last-first))
			}
			middle, head, tail := rms(.35, .45), rms(.01, .05), rms(.75, .79)
			if middle < .02 || head/middle > .4 || tail/middle > .4 {
				t.Fatalf("missing fades after trim/delay: head=%f middle=%f tail=%f", head, middle, tail)
			}
		})
	}
	after, err := os.ReadFile(source)
	if err != nil || sha256.Sum256(original) != sha256.Sum256(after) {
		t.Fatal("source modified", err)
	}
}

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
	platform, architecture := runtime.GOOS, runtime.GOARCH
	if platform == "windows" {
		platform = "win32"
	}
	if architecture == "amd64" {
		architecture = "x64"
	}
	probeName := "ffprobe"
	if runtime.GOOS == "windows" {
		probeName += ".exe"
	}
	probeFile, err := filepath.Abs(filepath.Join("../../../../node_modules/ffprobe-static/bin", platform, architecture, probeName))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(probeFile); err != nil {
		probeFile, err = exec.LookPath(probeName)
		if err != nil {
			t.Fatal("real FFprobe is required for media tests")
		}
	}
	t.Setenv("AUTO_STUDIO_FFPROBE", probeFile)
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

func TestInspectOwnedCopyHashesAndRejectsOutsidePath(t *testing.T) {
	renderer, request, _ := renderFixture(t)
	asset := request.Assets[0]
	original, err := os.ReadFile(asset.Path)
	if err != nil {
		t.Fatal(err)
	}
	inspected, err := renderer.Inspect(context.Background(), InspectRequest{ProjectID: "project_fixture", Path: asset.Path, Name: asset.Name})
	if err != nil {
		t.Fatal(err)
	}
	expected := fmt.Sprintf("%x", sha256.Sum256(original))
	if inspected.Asset.ContentSHA256 != expected || inspected.Asset.SampleRate != 48000 || inspected.Asset.Bitrate <= 0 {
		t.Fatal(inspected.Asset)
	}
	if data, _ := os.ReadFile(asset.Path); string(data) != string(original) {
		t.Fatal("inspection changed source")
	}
	outside := filepath.Join(t.TempDir(), "outside.mp4")
	if err := os.WriteFile(outside, original, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := renderer.Inspect(context.Background(), InspectRequest{ProjectID: "project_fixture", Path: outside, Name: asset.Name}); err == nil {
		t.Fatal("inspected external media")
	}
}

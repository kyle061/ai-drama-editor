package editor

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestQualityMeasuresRealBlackFreezeAndMissingAudio(t *testing.T) {
	_, _, directory := renderFixture(t)
	exports := filepath.Join(directory, "exports")
	if err := os.MkdirAll(exports, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(exports, "explicit-black-freeze-fixture.mp4")
	if _, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=320x180:r=30", "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", file); err != nil {
		t.Fatal(err)
	}
	p := Project{ID: "project_fixture", Directory: directory, Aspect: "16:9", FPS: 30, Clips: []Clip{{TimelineInMS: 0, SourceOutMS: 2000}}, Jobs: []Job{{ID: "export_fixture", Kind: "export", State: "completed", OutputPath: file}}}
	before, _ := os.ReadFile(file)
	report, err := InspectLatestExport(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	if !report.Decodable || report.HasAudio || report.DurationMS < 1900 || len(report.SHA256) != 64 {
		t.Fatal("incorrect measurements", report)
	}
	codes := map[string]bool{}
	for _, finding := range report.Findings {
		codes[finding.Code] = true
		if finding.Code == "black" || finding.Code == "freeze" {
			if finding.StartMS == nil || finding.EndMS == nil || *finding.StartMS > 100 || *finding.EndMS < 1800 {
				t.Fatal("incorrect detected range", finding)
			}
		}
	}
	for _, code := range []string{"black", "freeze", "audio_missing", "resolution_mismatch"} {
		if !codes[code] {
			t.Fatal("missing actual finding", code, report)
		}
	}
	silent, err := InspectRenderedMP4(context.Background(), file, ExportQualitySpec{
		DurationMS: 2000, Width: 320, Height: 180, FPS: 30, OmitAudio: true,
	})
	if err != nil || !silent.Decodable || silent.HasAudio {
		t.Fatal("intentional silent video did not decode", silent, err)
	}
	for _, finding := range silent.Findings {
		if finding.Code == "audio_missing" || finding.Code == "audio_unexpected" {
			t.Fatal("misclassified intentional silent video", finding)
		}
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("inspection changed video")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = InspectLatestExport(ctx, p); err == nil {
		t.Fatal("cancel ignored")
	}
	external := filepath.Join(t.TempDir(), "external.mp4")
	os.WriteFile(external, before, 0600)
	alias := filepath.Join(exports, "symlink.mp4")
	if err = os.Symlink(external, alias); err != nil {
		t.Fatal(err)
	}
	p.Jobs[0].OutputPath = alias
	if _, err = InspectLatestExport(context.Background(), p); err == nil {
		t.Fatal("external export accepted")
	}
	p.Jobs[0].OutputPath = file
	os.WriteFile(file, []byte("not an encoded video"), 0600)
	if report, err = InspectLatestExport(context.Background(), p); err == nil || report.Decodable {
		t.Fatal("corrupt video passed")
	}
}
func TestQualityDoesNotInventBlackOrFreezeForMovingVideo(t *testing.T) {
	_, _, directory := renderFixture(t)
	exports := filepath.Join(directory, "exports")
	os.MkdirAll(exports, 0700)
	file := filepath.Join(exports, "explicit-moving-fixture.mp4")
	if _, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart", file); err != nil {
		t.Fatal(err)
	}
	p := Project{Directory: directory, Aspect: "16:9", FPS: 30, Clips: []Clip{{SourceOutMS: 2000}}, Jobs: []Job{{ID: "moving", Kind: "export", State: "completed", OutputPath: file}}}
	report, err := InspectLatestExport(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	if !report.Decodable || !report.HasAudio {
		t.Fatal("valid media not decoded")
	}
	for _, finding := range report.Findings {
		if finding.Code != "resolution_mismatch" {
			t.Fatal("invented quality problem", finding)
		}
	}
	unexpected, err := InspectRenderedMP4(context.Background(), file, ExportQualitySpec{
		DurationMS: 2000, Width: 320, Height: 180, FPS: 30, OmitAudio: true,
	})
	if err != nil || !unexpected.HasAudio || len(unexpected.Findings) != 1 ||
		unexpected.Findings[0].Code != "audio_unexpected" {
		t.Fatal("unexpected sound was missed", unexpected, err)
	}
	// Keep valid front-loaded metadata while damaging encoded packets. A probe
	// alone must not be mistaken for complete playback/decoding acceptance.
	encoded, _ := os.ReadFile(file)
	if err = os.WriteFile(file, encoded[:len(encoded)*3/4], 0600); err != nil {
		t.Fatal(err)
	}
	if report, err = InspectLatestExport(context.Background(), p); err == nil || report.Decodable || !strings.Contains(err.Error(), "完整解码失败") {
		t.Fatal("valid metadata hid damaged packets", report, err)
	}
	p.Jobs = nil
	if _, err = InspectLatestExport(context.Background(), p); err == nil {
		t.Fatal("missing export passed")
	}
}

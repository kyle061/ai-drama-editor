package editor

import (
	"auto-studio/backend/internal/edl"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBurnSubtitlesUsesRealPreviewAndRenderedPixels(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	style := defaultCueStyle()
	style.FontSize = 80
	style.Color = "#ffff00"
	style.Position = "top"
	doc.Subtitles[0].Style = &style
	plain, _ := edl.Serialize(doc)
	without, err := renderer.Preview(context.Background(), RenderPreviewRequest{EDL: plain, Assets: request.Assets, AtMS: 1650})
	if err != nil {
		t.Fatal(err)
	}
	mode := "burn-in"
	doc.Render.SubtitleMode = &mode
	request.EDL, _ = edl.Serialize(doc)
	preview, err := renderer.Preview(context.Background(), RenderPreviewRequest{EDL: request.EDL, Assets: request.Assets, AtMS: 1650})
	if err != nil {
		t.Fatal(err)
	}
	if preview.Image == without.Image || !strings.HasPrefix(preview.Image, "data:image/png;base64,") {
		t.Fatal("no real subtitle pixels")
	}
	frame, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(preview.Image, "data:image/png;base64,"))
	if !bytes.HasPrefix(frame, []byte{137, 80, 78, 71}) {
		t.Fatal("not a PNG")
	}
	if _, err = renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	job := awaitRender(t, renderer, request.ID)
	if job.State != "completed" {
		t.Fatal(job.Error)
	}
	info, err := probe(context.Background(), job.OutputPath, "burned.mp4")
	if err != nil || info.VideoCodec != "h264" || !info.HasAudio {
		t.Fatal("invalid MP4", info, err)
	}
	srt, err := os.ReadFile(strings.TrimSuffix(job.OutputPath, ".mp4") + ".srt")
	if err != nil || !bytes.Contains(srt, []byte("immutable")) {
		t.Fatal("SRT missing", err)
	}
	// Compare visible caption region in a decoded MP4, not just its existence.
	pixels, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", "1.65", "-i", job.OutputPath, "-frames:v", "1", "-vf", "crop=1920:300:0:0,format=rgb24", "-f", "rawvideo", "pipe:1")
	if err != nil {
		t.Fatal(err)
	}
	yellow := 0
	for i := 0; i+2 < len(pixels); i += 3 {
		if pixels[i] > 200 && pixels[i+1] > 200 && pixels[i+2] < 100 {
			yellow++
		}
	}
	if yellow < 200 {
		t.Fatal("styled subtitle not visible in decoded MP4", yellow)
	}
	assertRenderClean(t, directory, 2)
	entries, _ := os.ReadDir(directory)
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".render-preview-") {
			t.Fatal("preview temp leak")
		}
	}
}

func TestCaptionStyleRollbackAndUnsafeRenderRejection(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	style := defaultCueStyle()
	result, err := ApplyCaptionStyle(p, style)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Operations) != 1 || len(p.Cues[0].Style) != 0 || !result.Project.Cues[0].ManualProof {
		t.Fatal("style changed unrelated state")
	}
	p.Clips[0].Locked = true
	if _, err = ApplyCaptionStyle(p, style); err == nil {
		t.Fatal("locked cue styled")
	}
	p.Clips[0].Locked = false
	style.Color = "red:movie=/tmp/forbidden"
	if _, err = ApplyCaptionStyle(p, style); err == nil {
		t.Fatal("unsafe color accepted")
	}
	renderer, request, _ := renderFixture(t)
	doc, _ := edl.Validate(request.EDL)
	mode := "burn-in"
	doc.Render.SubtitleMode = &mode
	doc.Subtitles[0].Text = strings.Repeat("长", 1000)
	request.EDL, _ = edl.Serialize(doc)
	if _, err = renderer.Start(request); err == nil {
		t.Fatal("silently truncated long cue")
	}
	// Generated ASS paths must work in normal user folders containing syntax.
	doc.Subtitles[0].Text = "literal {braces} \\N should stay text"
	temp := filepath.Join(t.TempDir(), "space,quote'colon:[test]")
	if err = os.MkdirAll(temp, 0700); err != nil {
		t.Fatal(err)
	}
	filter, err := subtitleFilter(doc, temp)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=1920x1080:r=1", "-vf", filter, "-frames:v", "1", "-f", "null", "-"); err != nil {
		t.Fatal("ASS path escaping failed", err)
	}
	data, _ := os.ReadFile(filepath.Join(temp, "captions.ass"))
	if strings.Contains(string(data), "{\\") {
		t.Fatal("user text became ASS overrides")
	}
	_, err = json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
}

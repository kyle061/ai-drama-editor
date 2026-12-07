package editor

import (
	"context"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestRenderVideoStillUsesDisplayedFrameAtCutBoundary(t *testing.T) {
	ffmpeg, err := exec.LookPath(binary("ffmpeg"))
	if err != nil {
		t.Skip("FFmpeg is unavailable")
	}
	dir := t.TempDir()
	source := filepath.Join(dir, "frame source.mp4")
	destination := filepath.Join(dir, "still.png")
	if output, err := exec.Command(ffmpeg, "-v", "error",
		"-f", "lavfi", "-i", "color=red:size=128x72:rate=20:duration=1",
		"-f", "lavfi", "-i", "color=blue:size=128x72:rate=20:duration=1",
		"-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "libx264",
		"-pix_fmt", "yuv420p", "-threads", "1", source).CombinedOutput(); err != nil {
		t.Fatalf("create frame fixture: %v, %s", err, output)
	}
	for _, sample := range []struct {
		at   float64
		blue bool
	}{{.999, false}, {1, true}} {
		if err := RenderVideoStill(context.Background(), source, sample.at, destination); err != nil {
			t.Fatal(err)
		}
		file, err := os.Open(destination)
		if err != nil {
			t.Fatal(err)
		}
		image, err := png.Decode(file)
		_ = file.Close()
		if err != nil {
			t.Fatal(err)
		}
		if image.Bounds().Dx() != 128 || image.Bounds().Dy() != 72 {
			t.Fatalf("frame size changed: %v", image.Bounds())
		}
		r, _, b, _ := image.At(64, 36).RGBA()
		if (sample.blue && b < r+30000) || (!sample.blue && r < b+30000) {
			t.Fatalf("wrong frame at %.3f seconds: red %d, blue %d", sample.at, r, b)
		}
	}
}

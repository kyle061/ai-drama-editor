package editor

import (
	"auto-studio/backend/internal/edl"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	_ "image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVideoLayersAtomicScopeRoundTripAndRollback(t *testing.T) {
	t.Setenv("AUTO_STUDIO_VIDEO_LAYERS", "1")
	_, p := fixture(t)
	overlay := p.Clips[0]
	overlay.ID = "overlay"
	overlay.VideoLayer = 1
	overlay.SourceOutMS = 1000
	overlay.Box = &VideoBox{X: 1200, Y: 80, W: 640, H: 360}
	result, err := ApplyCommands(p, []Command{{Type: "addClip", Clip: &overlay}, {Type: "trim", ClipID: "overlay", SourceOutMS: number(800)}})
	if err != nil {
		t.Fatal(err)
	}
	if result.Project.Clips[0].TimelineInMS != 0 || p.Clips[0].SourceOutMS != 3000 {
		t.Fatal("layer ripple changed main picture")
	}
	doc, err := ProjectEDL(result.Project)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := edl.Serialize(doc)
	restored, err := RestoreTimeline(result.Project, data)
	if err != nil || restored.Clips[1].VideoLayer != 1 || *restored.Clips[1].Box != *overlay.Box {
		t.Fatal("lost layout", err)
	}
	off := false
	_, err = ApplyCommands(result.Project, []Command{{Type: "setVideoLayout", ClipID: "clip", Box: json.RawMessage(`{"x":0,"y":0,"w":1921,"h":1080}`)}, {Type: "move", ClipID: "overlay", TimelineInMS: number(200), Ripple: &off}})
	if err == nil {
		t.Fatal("accepted out of bounds box")
	}
	if result.Project.Clips[0].Box != nil {
		t.Fatal("failed batch leaked")
	}
	duplicate := overlay
	duplicate.ID = "overlap"
	if _, err = ApplyCommands(result.Project, []Command{{Type: "addClip", Clip: &duplicate, Ripple: &off}}); err == nil {
		t.Fatal("same layer overlap accepted")
	}
	locked := result.Project
	locked.Clips[1].Locked = true
	if _, err = ApplyCommands(locked, []Command{{Type: "setVideoLayout", ClipID: "overlay", Box: json.RawMessage(`null`)}}); err == nil {
		t.Fatal("locked layout changed")
	}
	t.Setenv("AUTO_STUDIO_VIDEO_LAYERS", "0")
	if _, err = ApplyCommands(p, []Command{{Type: "addClip", Clip: &overlay}}); err == nil {
		t.Fatal("compatibility release enabled creation")
	}
	// Existing layered projects remain readable/exportable when creation is off.
	if _, err = ProjectEDL(result.Project); err != nil {
		t.Fatal(err)
	}
}

func TestVideoLayerActualPreviewExportAndMix(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	p, _, err := renderer.resolveSnapshot(request, true)
	if err != nil {
		t.Fatal(err)
	}
	p.Clips = p.Clips[:1]
	p.Clips[0].TransitionIn = nil
	p.Cues = []Cue{}
	imagePath := filepath.Join(directory, "imports", "overlay.png")
	if _, err = run(context.Background(), "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=160x90", "-frames:v", "1", imagePath); err != nil {
		t.Fatal(err)
	}
	p.Assets = append(p.Assets, Asset{ID: "red", Kind: "image", Path: imagePath, Name: "synthetic-red.png", DurationMS: 1000, Status: "ready"})
	overlay := Clip{ID: "overlay", AssetID: "red", Track: "video", VideoLayer: 1, TimelineInMS: 200, SourceOutMS: 600, Box: &VideoBox{X: 1200, Y: 100, W: 640, H: 360}, CropX: .5, CropY: .5, AudioStatus: "none", Volume: 1}
	p.Clips = append(p.Clips, overlay)
	broll := p.Clips[0]
	broll.ID = "broll"
	broll.VideoLayer = 2
	broll.TimelineInMS = 200
	broll.SourceOutMS = 600
	broll.Volume = .1
	broll.Box = &VideoBox{X: 100, Y: 100, W: 640, H: 360}
	p.Clips = append(p.Clips, broll)

	// Independent audio overlaps the main picture without losing either channel.
	audio := p.Clips[0]
	audio.ID = "audio"
	audio.Track = "audio"
	audio.Volume = .2
	p.Clips = append(p.Clips, audio)
	doc, err := ProjectEDL(p)
	if err != nil {
		t.Fatal(err)
	}
	request.EDL, _ = edl.Serialize(doc)
	request.Assets = p.Assets
	request.ID = "layers"
	still, err := renderer.Preview(context.Background(), RenderPreviewRequest{EDL: request.EDL, Assets: p.Assets, AtMS: 500})
	if err != nil {
		t.Fatal(err)
	}
	data, _ := base64.StdEncoding.DecodeString(strings.SplitN(still.Image, ",", 2)[1])
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	assertRed := func(img image.Image) {
		r, g, b, _ := img.At(1400, 200).RGBA()
		if r < 50000 || g > 10000 || b > 10000 {
			t.Fatalf("overlay missing: %d %d %d", r, g, b)
		}
	}
	assertRed(img)
	if _, err = renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	job := awaitRender(t, renderer, request.ID)
	if job.State != "completed" {
		t.Fatal(job.Error)
	}
	frame, err := run(context.Background(), "ffmpeg", "-v", "error", "-ss", "0.5", "-i", job.OutputPath, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1")
	if err != nil {
		t.Fatal(err)
	}
	img, _, err = image.Decode(bytes.NewReader(frame))
	if err != nil {
		t.Fatal(err)
	}
	assertRed(img)
	if _, err = run(context.Background(), "ffmpeg", "-v", "error", "-i", job.OutputPath, "-f", "null", "-"); err != nil {
		t.Fatal("decode", err)
	}
	if _, err = os.Stat(strings.TrimSuffix(job.OutputPath, ".mp4") + ".srt"); err != nil {
		t.Fatal(err)
	}
}

func TestMEPBoxAndOrderedTrackConversion(t *testing.T) {
	t.Setenv("AUTO_STUDIO_VIDEO_LAYERS", "1")
	_, p := fixture(t)
	result, err := PrepareBatch(p, batchRaw(p, `[{"op":"add","track":"top","clip":{"id":"overlay","src":"asset://asset","at":0,"time":[0,1],"box":{"x":100,"y":100,"w":640,"h":360}}},{"op":"add","track":"top","clip":{"id":"top","src":"asset://asset","at":0,"time":[0,1]}},{"op":"move","clip":"overlay","at":1.2,"track":0},{"op":"set","clip":"overlay","field":"box","value":null}]`))
	if err != nil {
		t.Fatal(err)
	}
	c := result.Project.Clips[1]
	if c.ID != "overlay" || c.VideoLayer != 2 || c.TimelineInMS != 1200 || c.Box != nil {
		t.Fatal("MEP track0 not current top", c)
	}
	if p.Clips[0].VideoLayer != 0 || len(p.Clips) != 1 {
		t.Fatal("caller changed")
	}
	for _, ops := range []string{
		`[{"op":"move","clip":"clip","at":0,"track":"bottom"}]`,
		`[{"op":"set","clip":"clip","field":"box","value":{"x":0,"y":0,"w":600,"h":300,"r":15}}]`,
		`[{"op":"set","clip":"clip","field":"box","value":{"w":600,"h":300}}]`,
		`[{"op":"set","clip":"clip","field":"box","value":{"x":1800,"y":0,"w":600,"h":300}}]`,
		`[{"op":"cut","clip":"clip","at":1,"track":0}]`,
	} {
		if _, err := PrepareBatch(p, batchRaw(p, ops)); err == nil {
			t.Fatal("unsupported or invalid layout accepted", ops)
		}
	}
}

func TestOverlayPresetUsesExistingAssetFreeLayerAndNoMainRipple(t *testing.T) {
	t.Setenv("AUTO_STUDIO_VIDEO_LAYERS", "1")
	_, p := fixture(t)
	for layer := 1; layer <= 3; layer++ {
		commands, err := OverlayCommands(p, "asset", 500)
		if err != nil {
			t.Fatal(err)
		}
		result, err := ApplyCommands(p, commands)
		if err != nil {
			t.Fatal(err)
		}
		p = result.Project
		if p.Clips[len(p.Clips)-1].VideoLayer != layer {
			t.Fatal("not first free layer")
		}
	}
	if _, err := OverlayCommands(p, "asset", 500); err == nil {
		t.Fatal("capacity ignored")
	}
	if p.Clips[0].TimelineInMS != 0 {
		t.Fatal("main rippled")
	}
	if _, err := OverlayCommands(p, "unknown", 0); err == nil {
		t.Fatal("unregistered source accepted")
	}
}

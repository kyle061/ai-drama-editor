package editor

import (
	"encoding/json"
	"errors"
	"math"
	"os"
	"sort"
)

// Enabled after the compatible reader/renderer passed native package acceptance.
func VideoLayersEnabled() bool { return os.Getenv("AUTO_STUDIO_VIDEO_LAYERS") != "0" }

func hasVideoLayout(p Project) bool {
	for _, c := range p.Clips {
		if c.VideoLayer != 0 || c.Box != nil {
			return true
		}
	}
	return false
}

// OverlayCommands prepares a single real media clip using an existing asset.
// It owns neither uploads nor project persistence.
func OverlayCommands(p Project, assetID string, at float64) ([]Command, error) {
	if !VideoLayersEnabled() {
		return nil, errors.New("画面叠加尚未启用")
	}
	if math.IsNaN(at) || math.IsInf(at, 0) || at < 0 || at > 18000000 {
		return nil, errors.New("叠加位置需为0～18000秒")
	}
	var asset Asset
	found := false
	for _, a := range p.Assets {
		if a.ID == assetID {
			asset = a
			found = true
		}
	}
	if !found || asset.Status != "ready" || (asset.Kind != "image" && asset.Kind != "video") {
		return nil, errors.New("请选择本工程可用的图片或视频")
	}
	length := math.Min(5000, asset.DurationMS)
	if asset.Kind == "image" {
		length = 5000
	}
	end := 0.
	for _, c := range p.Clips {
		if c.Track == "video" {
			end = math.Max(end, c.TimelineInMS+c.Duration())
		}
	}
	if end > at {
		length = math.Min(length, end-at)
	}
	if length < 40 {
		return nil, errors.New("叠加画面至少需要40毫秒")
	}
	layer := 0
	for n := 1; n <= 3; n++ {
		free := true
		for _, c := range p.Clips {
			if c.Track == "video" && c.VideoLayer == n && at < c.TimelineInMS+c.Duration() && c.TimelineInMS < at+length {
				free = false
			}
		}
		if free {
			layer = n
			break
		}
	}
	if layer == 0 {
		return nil, errors.New("此位置的3个叠加层均已占用，请先移动或缩短现有画面")
	}
	w, h := resolution(p.Aspect)
	box := &VideoBox{X: float64(w) * .65, Y: float64(h) * .05, W: float64(w) * .30, H: float64(h) * .30}
	audio := "none"
	if asset.HasAudio {
		audio = "native"
	}
	clip := Clip{ID: id("clip"), AssetID: asset.ID, Track: "video", VideoLayer: layer, Box: box, TimelineInMS: at, SourceOutMS: length, Volume: 1, CropX: .5, CropY: .5, AudioStatus: audio}
	off := false
	commands := []Command{{Type: "addClip", Clip: &clip, Ripple: &off}}
	if _, err := ApplyCommands(p, commands); err != nil {
		return nil, err
	}
	return commands, nil
}

func decodeVideoBox(raw json.RawMessage) (*VideoBox, error) {
	if string(raw) == "null" {
		return nil, nil
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || len(fields) != 4 {
		return nil, errors.New("画面矩形需完整x/y/w/h，不支持旋转")
	}
	for _, k := range []string{"x", "y", "w", "h"} {
		if len(fields[k]) == 0 || string(fields[k]) == "null" {
			return nil, errors.New("画面矩形需完整x/y/w/h")
		}
	}
	var box VideoBox
	if strictJSON(raw, &box) != nil {
		return nil, errors.New("画面矩形必须为有效数值")
	}
	return &box, nil
}

func mepLayers(p Project) []int {
	layers := []int{0}
	seen := map[int]bool{0: true}
	for _, c := range p.Clips {
		if c.Track == "video" && !seen[c.VideoLayer] {
			seen[c.VideoLayer] = true
			layers = append(layers, c.VideoLayer)
		}
	}
	sort.Sort(sort.Reverse(sort.IntSlice(layers)))
	return layers
}
func mepLayer(p Project, raw json.RawMessage) (int, error) {
	if !VideoLayersEnabled() {
		return 0, errors.New("画面轨道指令尚未启用")
	}
	layers := mepLayers(p)
	if string(raw) == `"top"` {
		if layers[0] >= 3 {
			return 0, errors.New("最多支持4层，无法再创建最上层")
		}
		return layers[0] + 1, nil
	}
	var index int
	if json.Unmarshal(raw, &index) != nil || index < 0 || index >= len(layers) {
		return 0, errors.New("track需为当前画面轨编号（0最上层）或top；不支持bottom/声音轨重排")
	}
	return layers[index], nil
}

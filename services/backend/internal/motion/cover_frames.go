package motion

import (
	"auto-studio/backend/internal/editor"
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"image/color"
	"image/jpeg"
	"math"
	"os"
	"sort"
	"sync"

	pigo "github.com/esimov/pigo/core"
)

// Trained frontal face cascade from Pigo v1.4.6, distributed with its MIT license.
//
//go:embed facefinder/cascade.bin
var coverFaceCascade []byte

var coverFaceDetector = sync.OnceValues(func() (*pigo.Pigo, error) {
	return pigo.NewPigo().Unpack(coverFaceCascade)
})

type CoverFrameRequest struct {
	ProjectID   string `json:"projectId"`
	TimelineTag string `json:"timelineTag"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	FPS         int    `json:"fps"`
	Fit         string `json:"fit"`
}

type CoverFrame struct {
	AtSec  float64 `json:"atSec"`
	Person bool    `json:"person"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	JPEG   []byte  `json:"jpeg"`
	score  float64
}

type CoverFrameResult struct {
	Frames  []CoverFrame `json:"frames"`
	Sampled int          `json:"sampled"`
}

type coverClip struct {
	Type        string  `json:"type"`
	Source      string  `json:"src"`
	Start       float64 `json:"start"`
	End         float64 `json:"end"`
	SourceStart float64 `json:"sourceStart"`
	AspectFit   string  `json:"aspectFitMode"`
}

func validCoverFit(fit string) bool {
	return fit == "cover" || fit == "contain" || fit == "blur"
}

func (s *Store) coverTimeline(input CoverFrameRequest) ([]byte, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	index := s.readIndexLocked()
	raw, err := os.ReadFile(s.timelinePath)
	if err != nil || index.ActiveProjectID != input.ProjectID ||
		input.TimelineTag != "\""+packageSHA(raw)+"\"" {
		return nil, errors.New("工程已更新，请重新载入后再推荐封面")
	}
	return raw, nil
}

func (s *Store) CoverFrames(ctx context.Context, input CoverFrameRequest) (CoverFrameResult, error) {
	result := CoverFrameResult{Frames: []CoverFrame{}}
	if input.ProjectID == "" || input.Width < 1 || input.Width > 8192 || input.Height < 1 || input.Height > 8192 ||
		input.FPS < 1 || input.FPS > 120 || (!validCoverFit(input.Fit) && input.Fit != "project") {
		return result, errors.New("封面画幅或帧率无效")
	}
	raw, err := s.coverTimeline(input)
	if err != nil {
		return result, err
	}
	var timeline struct {
		Duration float64     `json:"durationSec"`
		Clips    []coverClip `json:"mediaTrack"`
		Fit      string      `json:"aspectFitMode"`
	}
	if json.Unmarshal(raw, &timeline) != nil {
		return result, errors.New("无法读取用于封面的时间线")
	}
	detector, err := coverFaceDetector()
	if err != nil {
		return result, errors.New("无法加载本机人物选帧模型")
	}
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		if (asset.Kind == "video" || asset.Kind == "image") && !asset.Missing {
			assets[asset.URL] = asset
		}
	}
	clips := make([]coverClip, 0, len(timeline.Clips))
	for _, clip := range timeline.Clips {
		a := assets[clip.Source]
		if a.Kind == clip.Type && a.ID != "" && clip.Start >= 0 && clip.End > clip.Start && clip.SourceStart >= 0 {
			clips = append(clips, clip)
		}
	}
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].Start < clips[j].Start })
	// Spread actual decode work across the edit, including its first and last
	// registered shots, while bounding the number of frames decoded.
	const maxClips = 6
	if len(clips) > maxClips {
		sampled := make([]coverClip, 0, maxClips)
		for i := 0; i < maxClips; i++ {
			sampled = append(sampled, clips[i*(len(clips)-1)/(maxClips-1)])
		}
		clips = sampled
	}
	verified := map[string]string{}
	var frames []CoverFrame
	fps := float64(input.FPS)
	for _, clip := range clips {
		first := math.Ceil(clip.Start*fps - 1e-8)
		last := math.Ceil(min(clip.End, timeline.Duration)*fps-1e-8) - 1
		if last < first {
			continue
		}
		asset := assets[clip.Source]
		file := verified[asset.URL]
		if file == "" {
			file, err = s.registeredMediaFile(asset, asset.SHA256, errors.New("封面素材不可用，请检查素材库"))
			if err != nil {
				return result, err
			}
			if err := editor.VerifyVideoPauseSource(ctx, file, asset.SHA256); err != nil {
				return result, errors.New("封面素材内容已变化，请重新导入")
			}
			verified[asset.URL] = file
		}
		still := clip.Type == "image"
		points := []float64{.18, .5, .82}
		if still {
			points = []float64{.5}
		}
		composition := input
		if input.Fit == "project" {
			composition.Fit = "cover"
			if validCoverFit(timeline.Fit) {
				composition.Fit = timeline.Fit
			}
			if validCoverFit(clip.AspectFit) {
				composition.Fit = clip.AspectFit
			}
		}
		previous := -1.0
		for _, portion := range points {
			at := (first + math.Round((last-first)*portion)) / fps
			if at == previous || coverClipAt(timeline.Clips, at) != clip {
				continue
			}
			previous = at
			from, to := clip.SourceStart+at-clip.Start, clip.SourceStart+clip.End-clip.Start
			if still {
				from, to = 0, 1
			}
			jpeg, err := editor.SampleCoverFrame(ctx, file, from, to, still)
			if err != nil {
				if ctx.Err() != nil {
					return result, ctx.Err()
				}
				continue
			}
			result.Sampled++
			if frame, ok := scoreCoverFrame(detector, composition, at, jpeg); ok {
				frames = append(frames, frame)
			}
		}
	}
	for src, file := range verified {
		if err := editor.VerifyVideoPauseSource(ctx, file, assets[src].SHA256); err != nil {
			return result, errors.New("素材在选帧期间发生变化，请刷新后重试")
		}
	}
	if _, err := s.coverTimeline(input); err != nil {
		return result, err
	}
	sort.SliceStable(frames, func(i, j int) bool { return frames[i].score > frames[j].score })
	for _, frame := range frames {
		nearby := false
		for _, existing := range result.Frames {
			nearby = nearby || math.Abs(existing.AtSec-frame.AtSec) < .25
		}
		if !nearby {
			result.Frames = append(result.Frames, frame)
		}
		if len(result.Frames) == 3 {
			break
		}
	}
	return result, nil
}

func coverClipAt(clips []coverClip, at float64) coverClip {
	for _, clip := range clips {
		if at >= clip.Start && at < clip.End {
			return clip
		}
	}
	return coverClip{}
}

func scoreCoverFrame(detector *pigo.Pigo, input CoverFrameRequest, at float64, data []byte) (CoverFrame, bool) {
	frame := CoverFrame{AtSec: at, X: .5, Y: .5, JPEG: data}
	source, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return frame, false
	}
	box := source.Bounds()
	divisor := max(1, (max(box.Dx(), box.Dy())+319)/320)
	width, height := box.Dx()/divisor, box.Dy()/divisor
	if min(width, height) < 24 {
		return frame, false
	}
	pixels := make([]uint8, width*height)
	var sum, square, edges float64
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			position := y*width + x
			value := color.GrayModel.Convert(source.At(box.Min.X+x*divisor, box.Min.Y+y*divisor)).(color.Gray).Y
			pixels[position] = value
			level := float64(value)
			sum += level
			square += level * level
			if x > 0 && y > 0 {
				edges += math.Abs(level-float64(pixels[position-1])) + math.Abs(level-float64(pixels[position-width]))
			}
		}
	}
	size := float64(len(pixels))
	mean := sum / size
	contrast := math.Sqrt(max(0, square/size-mean*mean))
	if mean < 15 || mean > 242 || contrast < 6 {
		return frame, false
	}
	frame.score = min(edges/size, 55) + min(contrast, 65)*.2 - math.Abs(mean-128)*.1
	bestFace := 0.0
	faces := detector.ClusterDetections(detector.RunCascade(pigo.CascadeParams{
		MinSize: 24, MaxSize: min(width, height), ShiftFactor: .15, ScaleFactor: 1.16,
		ImageParams: pigo.ImageParams{Pixels: pixels, Rows: height, Cols: width, Dim: width},
	}, 0), .2)
	for _, face := range faces {
		if face.Q < 5 {
			continue
		}
		quality := float64(face.Q) + float64(face.Scale)*.04
		if quality <= bestFace {
			continue
		}
		bestFace = quality
		frame.Person = true
		if input.Fit == "cover" {
			scale := max(float64(input.Width)/float64(width), float64(input.Height)/float64(height))
			frame.X = coverAnchor(float64(face.Col)*scale, float64(width)*scale, float64(input.Width), .5)
			frame.Y = coverAnchor(float64(face.Row)*scale, float64(height)*scale, float64(input.Height), .41)
		}
	}
	if frame.Person {
		frame.score += 100 + min(bestFace, 60)
	}
	return frame, true
}

func coverAnchor(center, scaled, target, position float64) float64 {
	if scaled <= target+.01 {
		return .5
	}
	return max(0, min(1, (center-target*position)/(scaled-target)))
}

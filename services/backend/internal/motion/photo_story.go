package motion

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"auto-studio/backend/internal/editor"
)

const photoStorySlots = 5
const photoStoryMaxSec = 14

type PhotoStoryRequest struct {
	PhotoIDs []string `json:"photoIds"`
	MusicKey string   `json:"musicKey"`
	FPS      int      `json:"fps"`
}

type PhotoStoryPlan struct {
	Slots        []PauseRange      `json:"slots"`
	CutBeats     []float64         `json:"cutBeats"`
	Beats        []float64         `json:"beats"`
	BPM          int               `json:"bpm"`
	DurationSec  float64           `json:"durationSec"`
	SourceHashes map[string]string `json:"sourceHashes"`
}

func (s *Store) PreparePhotoStory(ctx context.Context, req PhotoStoryRequest) (PhotoStoryPlan, error) {
	if len(req.PhotoIDs) != photoStorySlots || req.FPS < 15 || req.FPS > 120 {
		return PhotoStoryPlan{}, errors.New("请选择五张不同的照片及有效的工程帧率")
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	assets := s.pauseAssets()
	hashes := make(map[string]string, photoStorySlots+1)
	for _, id := range req.PhotoIDs {
		asset := assets[id]
		var probe struct {
			Width      int64  `json:"width"`
			Height     int64  `json:"height"`
			VideoCodec string `json:"videoCodec"`
		}
		if asset.Kind != "image" || asset.Missing || hashes[id] != "" ||
			json.Unmarshal(asset.Probe, &probe) != nil || probe.Width <= 0 || probe.Height <= 0 {
			return PhotoStoryPlan{}, errors.New("请从素材库选择五张不同且可读取的 PNG、JPEG 或 WebP")
		}
		switch strings.ToLower(probe.VideoCodec) {
		case "png", "mjpeg", "webp":
		default:
			return PhotoStoryPlan{}, errors.New("请从素材库选择 PNG、JPEG 或 WebP 照片")
		}
		file, err := s.beatFile(id, assets)
		if err != nil {
			return PhotoStoryPlan{}, err
		}
		if err := editor.CheckImageFrame(ctx, file); err != nil {
			return PhotoStoryPlan{}, err
		}
		hashes[id] = asset.SHA256
	}
	if !strings.HasPrefix(req.MusicKey, "bgm:") && assets[req.MusicKey].Kind != "audio" {
		return PhotoStoryPlan{}, errors.New("请选择素材库中的音乐")
	}
	file, err := s.beatFile(req.MusicKey, assets)
	if err != nil {
		return PhotoStoryPlan{}, err
	}
	hash, err := editor.MediaSHA256(ctx, file)
	if err != nil || (assets[req.MusicKey].ID != "" && assets[req.MusicKey].SHA256 != hash) {
		return PhotoStoryPlan{}, errors.New("配乐已变化，请重新导入")
	}
	hashes[req.MusicKey] = hash
	onsets, err := editor.MeasureMusicOnsets(ctx, file)
	if err != nil {
		return PhotoStoryPlan{}, err
	}
	plan, err := planPhotoStory(onsets, req.FPS)
	if err != nil {
		return PhotoStoryPlan{}, err
	}
	if err := s.VerifyBeatSources(ctx, hashes); err != nil {
		return PhotoStoryPlan{}, err
	}
	plan.SourceHashes = hashes
	return plan, nil
}

// Choose the four measured beat frames with the smallest squared deviation
// from even spacing. Each transition needs a usable photo on both sides.
func planPhotoStory(onsets editor.MusicOnsets, fps int) (PhotoStoryPlan, error) {
	const cuts = photoStorySlots - 1
	minimum := int(math.Ceil(.6 * float64(fps)))
	total := int(math.Floor(min(photoStoryMaxSec, onsets.DurationSec)*float64(fps) + .000001))
	type candidate struct {
		frame int
		beat  float64
	}
	beats := []float64{}
	candidates := []candidate{}
	for _, onset := range onsets.Beats {
		if onset >= float64(total)/float64(fps) {
			break
		}
		beats = append(beats, onset)
		frame := int(math.Round(onset * float64(fps)))
		if frame >= minimum && total-frame >= minimum &&
			(len(candidates) == 0 || frame > candidates[len(candidates)-1].frame) {
			candidates = append(candidates, candidate{frame, onset})
		}
	}

	type choice struct {
		cost float64
		prev int
	}
	var states [cuts][]choice
	for step := range states {
		states[step] = make([]choice, len(candidates))
		target := float64(total*(step+1)) / photoStorySlots
		for i, item := range candidates {
			errorFrames := float64(item.frame) - target
			cost := errorFrames * errorFrames
			states[step][i] = choice{math.Inf(1), -1}
			if step == 0 {
				states[step][i].cost = cost
				continue
			}
			for j := 0; j < i && item.frame-candidates[j].frame >= minimum; j++ {
				prior := states[step-1][j].cost
				if prior+cost < states[step][i].cost {
					states[step][i] = choice{prior + cost, j}
				}
			}
		}
	}
	best, lowest := -1, math.Inf(1)
	for i, item := range states[cuts-1] {
		if item.cost < lowest {
			best, lowest = i, item.cost
		}
	}
	if best < 0 {
		return PhotoStoryPlan{}, errors.New("配乐没有足够的实测鼓点安排四次切换，请选择节奏更清楚或更长的音乐")
	}
	frames := make([]int, photoStorySlots+1)
	selected := make([]float64, cuts)
	frames[photoStorySlots] = total
	for step := cuts - 1; step >= 0; step-- {
		frames[step+1], selected[step] = candidates[best].frame, candidates[best].beat
		best = states[step][best].prev
	}
	slots := make([]PauseRange, photoStorySlots)
	for i := range slots {
		slots[i] = PauseRange{Start: float64(frames[i]) / float64(fps), End: float64(frames[i+1]) / float64(fps)}
	}
	return PhotoStoryPlan{Slots: slots, CutBeats: selected, Beats: beats, BPM: onsets.BPM, DurationSec: slots[len(slots)-1].End}, nil
}

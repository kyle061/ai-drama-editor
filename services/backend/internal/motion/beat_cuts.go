package motion

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"auto-studio/backend/internal/editor"
)

type BeatClip struct {
	PauseRange
	ID               string  `json:"id"`
	AssetID          string  `json:"assetId,omitempty"`
	SourceStart      float64 `json:"sourceStart,omitempty"`
	IsVideo          bool    `json:"isVideo,omitempty"`
	HasOriginalAudio bool    `json:"hasOriginalAudio,omitempty"`
	Protected        bool    `json:"protected,omitempty"`
}

type BeatCutRequest struct {
	SourceKey string       `json:"sourceKey"`
	Music     BeatClip     `json:"music"`
	FPS       int          `json:"fps"`
	Media     []BeatClip   `json:"media"`
	Motion    []BeatClip   `json:"motion"`
	Dialogue  []PauseRange `json:"dialogue"`
}

type BeatCut struct {
	Track   string  `json:"track"`
	LeftID  string  `json:"leftId"`
	RightID string  `json:"rightId"`
	FromSec float64 `json:"fromSec"`
	AtSec   float64 `json:"atSec"`
	BeatSec float64 `json:"beatSec"`
}

type BeatCutPlan struct {
	editor.MusicOnsets
	Cuts         []BeatCut         `json:"cuts"`
	SourceHashes map[string]string `json:"sourceHashes"`
}

var generatedMusicName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,100}_[0-9]{1,3}(\.[0-9])?s\.wav$`)

func (s *Store) beatFile(key string, assets map[string]AssetRecord) (string, error) {
	unavailable := errors.New("音乐卡点素材已变化或不可用，请重新导入或检测")
	if name, generated := strings.CutPrefix(key, "bgm:"); generated {
		if !generatedMusicName.MatchString(name) {
			return "", unavailable
		}
		folder := filepath.Join(s.baseDir, "bgm")
		file := filepath.Join(folder, name)
		actual, err := filepath.EvalSymlinks(file)
		root, rootErr := filepath.EvalSymlinks(s.baseDir)
		stat, statErr := os.Lstat(file)
		if err != nil || rootErr != nil || statErr != nil ||
			actual != filepath.Join(root, "bgm", name) || !stat.Mode().IsRegular() || stat.Size() > 16<<20 {
			return "", unavailable
		}
		return file, nil
	}
	asset := assets[key]
	return s.registeredMediaFile(asset, asset.SHA256, unavailable)
}

func (s *Store) DetectBeats(ctx context.Context, key string) (editor.MusicOnsets, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	file, err := s.beatFile(key, s.pauseAssets())
	if err != nil {
		return editor.MusicOnsets{}, err
	}
	return editor.MeasureMusicOnsets(ctx, file)
}

func (s *Store) VerifyBeatSources(ctx context.Context, hashes map[string]string) error {
	if len(hashes) == 0 || len(hashes) > 201 {
		return errors.New("卡点方案缺少素材校验记录")
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	assets := s.pauseAssets()
	for key, expected := range hashes {
		file, err := s.beatFile(key, assets)
		if err != nil {
			return err
		}
		current, err := editor.MediaSHA256(ctx, file)
		if err != nil || current != expected || (assets[key].ID != "" && assets[key].SHA256 != current) {
			return errors.New("音乐或画面素材已变化，请重新检测节拍")
		}
	}
	return nil
}

func (s *Store) PrepareBeatCuts(ctx context.Context, req BeatCutRequest) (BeatCutPlan, error) {
	if req.FPS < 15 || req.FPS > 120 || !req.Music.valid() || req.Music.SourceStart < 0 ||
		req.Music.SourceStart+req.Music.End-req.Music.Start > editor.MaxMusicScanSec+.001 ||
		len(req.Media)+len(req.Motion) > 200 || len(req.Dialogue) > 10000 {
		return BeatCutPlan{}, errors.New("卡点范围无效，单次最多分析配乐的前 10 分钟和 200 个画面片段")
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	assets := s.pauseAssets()
	file, err := s.beatFile(req.SourceKey, assets)
	if err != nil {
		return BeatCutPlan{}, err
	}
	hash, err := editor.MediaSHA256(ctx, file)
	if err != nil || (assets[req.SourceKey].ID != "" && assets[req.SourceKey].SHA256 != hash) {
		return BeatCutPlan{}, errors.New("背景音乐已变化，请重新导入后再检测")
	}
	found, err := editor.MeasureMusicOnsets(ctx, file)
	if err != nil {
		return BeatCutPlan{}, err
	}
	if req.Music.SourceStart >= found.DurationSec {
		return BeatCutPlan{}, errors.New("配乐源入点超出实际音频范围")
	}
	durations := make(map[string]float64)
	for _, clip := range req.Media {
		if clip.IsVideo && durations[clip.AssetID] == 0 {
			var probe struct {
				DurationSec float64 `json:"durationSec"`
			}
			asset := assets[clip.AssetID]
			if asset.Kind == "video" && !asset.Missing && json.Unmarshal(asset.Probe, &probe) == nil {
				durations[clip.AssetID] = probe.DurationSec
			}
		}
	}
	cuts := planBeatCuts(req, found.Beats, durations)
	hashes := map[string]string{req.SourceKey: hash}
	byID := make(map[string]BeatClip, len(req.Media))
	for _, clip := range req.Media {
		byID[clip.ID] = clip
	}
	for _, cut := range cuts {
		if cut.Track != "media" {
			continue
		}
		for _, id := range []string{cut.LeftID, cut.RightID} {
			clip := byID[id]
			if clip.IsVideo {
				hashes[clip.AssetID] = assets[clip.AssetID].SHA256
			}
		}
	}
	// Both source-length assumptions and the detected audio are bound to the plan.
	if err := s.VerifyBeatSources(ctx, hashes); err != nil {
		return BeatCutPlan{}, err
	}
	return BeatCutPlan{MusicOnsets: found, Cuts: cuts, SourceHashes: hashes}, nil
}

func planBeatCuts(req BeatCutRequest, sourceBeats []float64, durations map[string]float64) []BeatCut {
	beats := make([]float64, 0, len(sourceBeats))
	for _, source := range sourceBeats {
		at := req.Music.Start + source - req.Music.SourceStart
		if at >= req.Music.Start && at < req.Music.End {
			beats = append(beats, at)
		}
	}
	sort.Float64s(beats)
	cuts := []BeatCut{}
	snap := func(track string, clips []BeatClip) {
		ordered := append([]BeatClip(nil), clips...)
		sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].Start < ordered[j].Start })
		fps := float64(req.FPS)
		for i := 0; i+1 < len(ordered) && len(cuts) < 100; i++ {
			left, right := &ordered[i], &ordered[i+1]
			if !left.valid() || !right.valid() || left.Protected || right.Protected || math.Abs(left.End-right.Start) > .001 {
				continue
			}
			best := BeatCut{}
			// An existing cut on the beat's frame wins over any further move.
			distance := .3000001
			for k := sort.SearchFloat64s(beats, left.End-.3); k < len(beats) && beats[k] <= left.End+.3; k++ {
				beat := beats[k]
				at := math.Round(beat*fps) / fps
				if at < req.Music.Start || at >= req.Music.End ||
					at-left.Start < .35 || right.End-at < .35 || math.Abs(at-left.End) > .3 {
					continue
				}
				if !beatCutFits(*left, *right, at, durations, req.Dialogue) {
					continue
				}
				if near := math.Abs(beat - left.End); near < distance {
					distance = near
					best = BeatCut{Track: track, LeftID: left.ID, RightID: right.ID, FromSec: left.End, AtSec: at, BeatSec: beat}
				}
			}
			if best.Track == "" || math.Abs(best.AtSec-left.End) < .000001 {
				continue
			}
			cuts = append(cuts, best)
			if right.IsVideo {
				right.SourceStart += best.AtSec - right.Start
			}
			left.End, right.Start = best.AtSec, best.AtSec
		}
	}
	snap("media", req.Media)
	snap("motion", req.Motion)
	return cuts
}

func beatCutFits(left, right BeatClip, at float64, durations map[string]float64, dialogue []PauseRange) bool {
	for _, clip := range []BeatClip{left, right} {
		if !clip.IsVideo {
			continue
		}
		limit := durations[clip.AssetID]
		if limit <= 0 || clip.SourceStart+clip.End-clip.Start > limit+.001 {
			return false
		}
	}
	if left.IsVideo && left.SourceStart+at-left.Start > durations[left.AssetID]+.001 {
		return false
	}
	if right.IsVideo && right.SourceStart+at-right.Start < -.000001 {
		return false
	}
	if left.HasOriginalAudio || right.HasOriginalAudio {
		swept := PauseRange{Start: math.Min(at, left.End), End: math.Max(at, left.End)}
		if swept.End > swept.Start {
			for _, cue := range dialogue {
				if swept.overlaps(cue) {
					return false
				}
			}
		}
	}
	return true
}

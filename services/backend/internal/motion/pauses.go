package motion

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"sort"
	"time"

	"auto-studio/backend/internal/editor"
)

type PauseRange struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type PauseClip struct {
	PauseRange
	ID          string  `json:"id"`
	AssetID     string  `json:"assetId"`
	SourceStart float64 `json:"sourceStart"`
}

type PauseRequest struct {
	Scope          PauseRange        `json:"scope"`
	Clips          []PauseClip       `json:"clips"`
	Protected      []PauseProtection `json:"protected"`
	Review         bool              `json:"review,omitempty"`
	RetakeCaptions []RetakeCaption   `json:"retakeCaptions,omitempty"`
}

type PauseProtection struct {
	PauseRange
	Kind string `json:"kind"`
	ID   string `json:"id,omitempty"`
}

type PauseCut struct {
	PauseRange
	ClipID string          `json:"clipId"`
	Retake *RetakeEvidence `json:"retake,omitempty"`
}

type PauseResult struct {
	Cuts         []PauseCut        `json:"cuts"`
	SourceHashes map[string]string `json:"sourceHashes"`
	Kept         []KeptPause       `json:"kept,omitempty"`
}

type KeptPause struct {
	PauseCut
	Reason string `json:"reason"`
}

const (
	motionPauseSourceLimit = 16
	motionPauseCutLimit    = 100
	motionPauseRetained    = 0.25
	motionPausePadding     = 120
	motionPauseMin         = 800
	motionReviewCutMin     = 450
)

var motionPauseOptions = editor.RoughCutOptions{
	ThresholdDB: -38, MinSilenceMS: motionPauseMin, PaddingMS: motionPausePadding,
}

func (span PauseRange) valid() bool {
	return span.Start >= 0 && span.End > span.Start && !math.IsInf(span.End, 0)
}

func (span PauseRange) overlaps(other PauseRange) bool {
	return span.Start < other.End && span.End > other.Start
}

func (s *Store) PauseCuts(ctx context.Context, req PauseRequest) (PauseResult, error) {
	if !req.Scope.valid() || len(req.Clips) > 200 || len(req.Protected) > 10000 || len(req.RetakeCaptions) > 5000 {
		return PauseResult{}, errors.New("去停顿范围无效或片段过多，请缩小范围")
	}
	ctx, cancel := context.WithTimeout(ctx, 110*time.Second)
	defer cancel()
	assets := s.pauseAssets()
	measured := map[string][]editor.PauseSpan{}
	durations := map[string]float64{}
	result := PauseResult{Cuts: []PauseCut{}, SourceHashes: map[string]string{}}
	var totalDuration float64

	clips := append([]PauseClip(nil), req.Clips...)
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].Start < clips[j].Start })
	seen := map[string]bool{}
	previousEnd := 0.0
	options := motionPauseOptions
	if req.Review {
		options.MinSilenceMS, options.PaddingMS = 200, 60
	}
	for _, clip := range clips {
		if !clip.valid() || clip.ID == "" || seen[clip.ID] || clip.Start < previousEnd-0.001 ||
			!clip.overlaps(req.Scope) || clip.SourceStart < 0 {
			return PauseResult{}, errors.New("剪辑片段无法映射到指定去停顿范围")
		}
		seen[clip.ID] = true
		previousEnd = clip.End
		if clip.AssetID == "" {
			return PauseResult{}, errors.New("范围内有未登记的视频，请在素材库重新导入或链接")
		}
		asset := assets[clip.AssetID]
		if asset.Kind != "video" || asset.Missing {
			return PauseResult{}, errors.New("视频素材不可用，请在素材库重新导入或链接")
		}
		spans, scanned := measured[asset.ID]
		if !scanned {
			var probe struct {
				HasAudio    bool    `json:"hasAudio"`
				DurationSec float64 `json:"durationSec"`
			}
			if json.Unmarshal(asset.Probe, &probe) != nil || probe.DurationSec <= 0 {
				return PauseResult{}, errors.New("视频素材时长不可用，请重新导入")
			}
			totalDuration += probe.DurationSec
			if len(measured) >= motionPauseSourceLimit || totalDuration > 3600 {
				return PauseResult{}, errors.New("单次最多检测 16 个视频素材，源素材合计最长 60 分钟")
			}
			durations[asset.ID] = probe.DurationSec
			if probe.HasAudio {
				file, err := s.pauseFile(asset, asset.SHA256)
				if err != nil {
					return PauseResult{}, err
				}
				spans, err = editor.MeasureVideoPauses(ctx, file, probe.DurationSec*1000, asset.SHA256, options, req.Review)
				if err != nil {
					return PauseResult{}, err
				}
				result.SourceHashes[asset.ID] = asset.SHA256
			}
			measured[asset.ID] = spans
		}
		if clip.SourceStart+clip.End-clip.Start > durations[asset.ID]+0.001 {
			return PauseResult{}, errors.New("视频片段超出源素材时长，请先修正裁切范围")
		}
		cursor := clip.Start
		for _, span := range spans {
			cut, reason, ok := measuredPauseCut(clip, req, span, cursor, options)
			if !ok || (reason != "" && !req.Review) {
				continue
			}
			if len(result.Cuts)+len(result.Kept) >= motionPauseCutLimit {
				return PauseResult{}, errors.New("去停顿结果超过 100 处，请缩小编辑范围")
			}
			if reason != "" {
				result.Kept = append(result.Kept, KeptPause{PauseCut: cut, Reason: reason})
				continue
			}
			result.Cuts = append(result.Cuts, cut)
			cursor = cut.End
		}
		if req.Review && len(req.RetakeCaptions) > 0 && result.SourceHashes[clip.AssetID] != "" {
			cuts, kept := retakeCuts(clip, req)
			result.Cuts = append(result.Cuts, cuts...)
			result.Kept = append(result.Kept, kept...)
			if len(result.Cuts)+len(result.Kept) > motionPauseCutLimit {
				return PauseResult{}, errors.New("口播候选超过 100 处，请缩小编辑范围")
			}
		}
	}
	sort.SliceStable(result.Cuts, func(i, j int) bool { return result.Cuts[i].Start < result.Cuts[j].Start })
	sort.SliceStable(result.Kept, func(i, j int) bool { return result.Kept[i].Start < result.Kept[j].Start })
	return result, ctx.Err()
}

func pauseProtectionReason(kind string) string {
	switch kind {
	case "caption":
		return "与字幕重叠"
	case "voice":
		return "与独立人声重叠"
	case "sfx":
		return "与音效重叠"
	case "anchor":
		return "该句绑定了动效"
	default:
		return "与音轨重叠"
	}
}

func measuredPauseCut(clip PauseClip, req PauseRequest, span editor.PauseSpan, cursor float64, options editor.RoughCutOptions) (PauseCut, string, bool) {
	offset := clip.Start - clip.SourceStart
	start := offset + span.StartMS/1000
	end := offset + span.EndMS/1000
	leading := req.Review && start == clip.Start
	trailing := req.Review && end >= clip.End
	if trailing {
		end = clip.End
	}
	if (!leading && start <= clip.Start) || (!trailing && end >= clip.End) || start < req.Scope.Start || end > req.Scope.End ||
		(end-start)*1000 < float64(options.MinSilenceMS)-1 {
		return PauseCut{}, "", false
	}
	padding := float64(options.PaddingMS)
	cut := PauseRange{Start: math.Ceil(start*1000+padding) / 1000, End: math.Floor(end*1000-padding) / 1000}
	if leading {
		cut.Start = clip.Start
	}
	measured := PauseCut{PauseRange: PauseRange{Start: start, End: end}, ClipID: clip.ID}
	protection := cut
	if trailing || (req.Review && (end-start)*1000 < motionReviewCutMin-1) {
		protection = measured.PauseRange
	}
	for _, protected := range req.Protected {
		if protection.overlaps(protected.PauseRange) {
			return measured, pauseProtectionReason(protected.Kind), true
		}
	}
	if trailing {
		return measured, "保留片尾留白", true
	}
	if req.Review && (end-start)*1000 < motionReviewCutMin-1 {
		return measured, "停顿较短", true
	}
	if (!leading && cut.Start-cursor < motionPauseRetained) || clip.End-cut.End < motionPauseRetained {
		return PauseCut{}, "", false
	}
	return PauseCut{PauseRange: cut, ClipID: clip.ID}, "", true
}

func (s *Store) VerifyPauseSources(ctx context.Context, hashes map[string]string) error {
	if len(hashes) == 0 || len(hashes) > motionPauseSourceLimit {
		return errors.New("去停顿方案缺少素材校验记录，请重新检测")
	}
	ctx, cancel := context.WithTimeout(ctx, 110*time.Second)
	defer cancel()
	assets := s.pauseAssets()
	for id, hash := range hashes {
		file, err := s.pauseFile(assets[id], hash)
		if err != nil {
			return err
		}
		if err := editor.VerifyVideoPauseSource(ctx, file, hash); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) pauseAssets() map[string]AssetRecord {
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		assets[asset.ID] = asset
	}
	return assets
}

func (s *Store) pauseFile(asset AssetRecord, expected string) (string, error) {
	unavailable := errors.New("去停顿素材已变化或不可用，请重新导入或链接后再试")
	if asset.Kind != "video" {
		return "", unavailable
	}
	return s.registeredMediaFile(asset, expected, unavailable)
}

func (s *Store) registeredMediaFile(asset AssetRecord, expected string, unavailable error) (string, error) {
	hash, hashErr := hex.DecodeString(expected)
	if asset.Missing || hashErr != nil || len(hash) != 32 ||
		asset.SHA256 != expected || !filepath.IsAbs(asset.LocalPath) {
		return "", unavailable
	}
	file := filepath.Clean(asset.LocalPath)
	switch asset.Mode {
	case "copy":
		mediaDir := filepath.Join(s.baseDir, "media")
		if asset.StoredName == "" || filepath.Base(asset.StoredName) != asset.StoredName ||
			file != filepath.Join(mediaDir, asset.StoredName) {
			return "", unavailable
		}
		realRoot, rootErr := filepath.EvalSymlinks(s.baseDir)
		realDir, dirErr := filepath.EvalSymlinks(mediaDir)
		if rootErr != nil || dirErr != nil || realDir != filepath.Join(realRoot, "media") {
			return "", unavailable
		}
	case "linked":
		// Linked files may live outside the workspace. The path comes only
		// from the existing asset registration, never the analysis request.
	default:
		return "", unavailable
	}
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 2<<30 {
		return "", unavailable
	}
	return file, nil
}

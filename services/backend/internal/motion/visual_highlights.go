package motion

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"auto-studio/backend/internal/editor"
)

type VisualFrame struct {
	SourceMS float64 `json:"sourceMs"`
	SHA256   string  `json:"sha256"`
}

type VisualImage struct {
	Label string `json:"label"`
	Data  []byte `json:"data"`
}

type VisualHighlightContext struct {
	HighlightContext
	Images          []VisualImage `json:"images"`
	TotalCandidates int           `json:"totalCandidates"`
	SceneScanCapped bool          `json:"sceneScanCapped"`
}

type visualSource struct {
	asset    AssetRecord
	file     string
	duration float64
}

func (s *Store) VisualHighlightCandidates(ctx context.Context, input HighlightInput) (VisualHighlightContext, error) {
	result := VisualHighlightContext{
		HighlightContext: HighlightContext{Candidates: []HighlightCandidate{}, SourceHashes: map[string]string{}},
		Images:           []VisualImage{},
	}
	if !input.Scope.valid() {
		return result, errors.New("请输入有效的画面高光范围")
	}
	if err := validateHighlightCueBounds(input); err != nil {
		return result, err
	}
	groups := groupHighlightCues(input.Cues)
	for _, group := range groups {
		if group.overlaps(input.Scope) && (group.Start < input.Scope.Start || group.End > input.Scope.End) {
			return result, errors.New("选区边界穿过连续台词，请将范围调整至完整句段")
		}
	}

	ctx, cancel := context.WithTimeout(ctx, 105*time.Second)
	defer cancel()
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		assets[asset.URL] = asset
	}
	clips := append([]HighlightClip(nil), input.Clips...)
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].Start < clips[j].Start })
	sources := map[string]visualSource{}
	var candidates []HighlightCandidate
	previousEnd := input.Scope.Start
	for _, clip := range clips {
		if !clip.overlaps(input.Scope) {
			continue
		}
		if !clip.valid() || clip.SourceStart < 0 || clip.ID == "" {
			return result, errors.New("所选视频片段的时间无效")
		}
		bounds := PauseRange{Start: math.Max(clip.Start, input.Scope.Start), End: math.Min(clip.End, input.Scope.End)}
		if bounds.Start < previousEnd-0.001 {
			return result, errors.New("所选范围含重叠视频。请缩小范围至单一画面")
		}
		previousEnd = bounds.End

		asset := assets[clip.Src]
		source, ok := sources[asset.ID]
		if !ok {
			var err error
			source, err = s.visualSource(ctx, asset)
			if err != nil {
				return result, err
			}
			sources[asset.ID] = source
		}
		offset := clip.Start - clip.SourceStart
		sourceStart, sourceEnd := bounds.Start-offset, bounds.End-offset
		if sourceStart < 0 || sourceEnd > source.duration+0.001 {
			return result, errors.New("画面高光选区超出源视频时长")
		}
		transitions, capped, err := editor.MeasureSceneTransitions(ctx, source.file, sourceStart, sourceEnd-sourceStart)
		if err != nil {
			return result, err
		}
		result.SceneScanCapped = result.SceneScanCapped || capped
		edges := []float64{bounds.Start}
		for _, sample := range transitions {
			at := math.Round((bounds.Start+sample.SourceMS/1000)*1000) / 1000
			if at-edges[len(edges)-1] >= 0.25 && bounds.End-at >= 0.25 && !highlightBoundaryInCue(at, input.Cues, groups) {
				edges = append(edges, at)
			}
		}
		// A capped scan has unknown transitions in the unsampled tail.
		if !capped {
			edges = append(edges, bounds.End)
		}
		for i := 1; i < len(edges); i++ {
			span := PauseRange{Start: edges[i-1], End: edges[i]}
			if span.End-span.Start < 0.25 || highlightBoundaryInCue(span.Start, input.Cues, groups) ||
				highlightBoundaryInCue(span.End, input.Cues, groups) {
				continue
			}
			cues := []HighlightCue{}
			for _, cue := range input.Cues {
				cue.Text = strings.TrimSpace(cue.Text)
				if cue.Start >= span.Start && cue.End <= span.End && cue.Text != "" {
					cues = append(cues, cue)
				}
			}
			candidates = append(candidates, HighlightCandidate{
				PauseRange: span, ID: fmt.Sprintf("H%03d", len(candidates)+1), ClipID: clip.ID, AssetID: asset.ID,
				SourceStart: span.Start - offset, SourceEnd: span.End - offset, Cues: cues,
			})
		}
	}
	result.TotalCandidates = len(candidates)
	if len(candidates) == 0 {
		return result, errors.New("没有可抽样的完整视频范围，请检查选区")
	}
	for _, candidate := range sampleVisualCandidates(candidates) {
		source := sources[candidate.AssetID]
		for index, portion := range []float64{0.2, 0.8} {
			sourceSec := math.Round((candidate.SourceStart+(candidate.SourceEnd-candidate.SourceStart)*portion)*1000) / 1000
			data, err := editor.SampleVisualFrame(ctx, source.file, sourceSec, candidate.SourceEnd)
			if err != nil {
				return result, err
			}
			digest := sha256.Sum256(data)
			label := fmt.Sprintf("候选 %s · 画面 %d · 源位置 %.3f 秒", candidate.ID, index+1, sourceSec)
			result.Images = append(result.Images, VisualImage{Label: label, Data: data})
			candidate.Frames = append(candidate.Frames, VisualFrame{SourceMS: math.Round(sourceSec * 1000), SHA256: hex.EncodeToString(digest[:])})
		}
		result.Candidates = append(result.Candidates, candidate)
	}
	for id, source := range sources {
		if err := s.verifyHighlightSource(ctx, source.asset, source.asset.SHA256); err != nil {
			return result, err
		}
		result.SourceHashes[id] = source.asset.SHA256
	}
	return result, nil
}

func (s *Store) visualSource(ctx context.Context, asset AssetRecord) (visualSource, error) {
	unavailable := errors.New("画面高光需要已登记的可用视频，请重新导入素材")
	var probe struct {
		Duration float64 `json:"durationSec"`
	}
	if asset.Kind != "video" || json.Unmarshal(asset.Probe, &probe) != nil || probe.Duration <= 0 {
		return visualSource{}, unavailable
	}
	file, err := s.registeredMediaFile(asset, asset.SHA256, unavailable)
	if err != nil {
		return visualSource{}, err
	}
	if err := editor.VerifyVideoPauseSource(ctx, file, asset.SHA256); err != nil {
		return visualSource{}, err
	}
	return visualSource{asset, file, probe.Duration}, nil
}

func highlightBoundaryInCue(at float64, cues []HighlightCue, groups []HighlightCandidate) bool {
	for _, cue := range cues {
		if cue.Start < at && at < cue.End {
			return true
		}
	}
	for _, group := range groups {
		if group.Start < at && at < group.End {
			return true
		}
	}
	return false
}

func sampleVisualCandidates(candidates []HighlightCandidate) []HighlightCandidate {
	// Maximum eight real frames in the existing gateway, two per range.
	const count = 4
	if len(candidates) <= count {
		return candidates
	}
	indices := []HighlightCandidate{}
	for i := 0; i < count; i++ {
		at := int(math.Round(float64(i) * float64(len(candidates)-1) / float64(count-1)))
		indices = append(indices, candidates[at])
	}
	return indices
}

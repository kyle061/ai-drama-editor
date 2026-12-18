package motion

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"auto-studio/backend/internal/editor"
)

type HighlightClip struct {
	PauseRange
	ID          string  `json:"id"`
	Src         string  `json:"src"`
	SourceStart float64 `json:"sourceStart"`
}

type HighlightCue struct {
	PauseRange
	ID   string `json:"id"`
	Text string `json:"text"`
}

type HighlightInput struct {
	Scope PauseRange      `json:"scope"`
	Clips []HighlightClip `json:"clips"`
	Cues  []HighlightCue  `json:"cues"`
}

type HighlightCandidate struct {
	PauseRange
	ID          string         `json:"id"`
	ClipID      string         `json:"clipId"`
	AssetID     string         `json:"assetId"`
	SourceStart float64        `json:"sourceStart"`
	SourceEnd   float64        `json:"sourceEnd"`
	Cues        []HighlightCue `json:"cues"`
	Frames      []VisualFrame  `json:"frames,omitempty"`
}

type HighlightContext struct {
	Candidates   []HighlightCandidate `json:"candidates"`
	SourceHashes map[string]string    `json:"sourceHashes"`
}

type HighlightSelection struct {
	HighlightCandidate
	Score  int    `json:"score"`
	Reason string `json:"reason"`
}

type HighlightRankRequest struct {
	Candidates []HighlightCandidate `json:"candidates"`
	Reply      string               `json:"reply"`
	TargetSec  float64              `json:"targetSec"`
	KeepOrder  bool                 `json:"keepOrder,omitempty"`
}

func (s *Store) HighlightCandidates(ctx context.Context, input HighlightInput) (HighlightContext, error) {
	result := HighlightContext{Candidates: []HighlightCandidate{}, SourceHashes: map[string]string{}}
	if !input.Scope.valid() {
		return result, errors.New("请输入有效的高光剪辑范围")
	}
	if err := validateHighlightCueBounds(input); err != nil {
		return result, err
	}
	candidates := groupHighlightCues(input.Cues)

	ctx, cancel := context.WithTimeout(ctx, 100*time.Second)
	defer cancel()
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		assets[asset.URL] = asset
	}
	durations := map[string]float64{}
	for _, candidate := range candidates {
		if !candidate.overlaps(input.Scope) {
			continue
		}
		if candidate.Start < input.Scope.Start || candidate.End > input.Scope.End {
			return result, errors.New("选区边界穿过连续台词，请将范围调整至完整句段")
		}
		if candidate.End-candidate.Start < 0.25 {
			continue
		}
		clip := highlightClipForCandidate(input.Clips, candidate.PauseRange)
		if clip == nil {
			continue
		}
		asset := assets[clip.Src]
		duration, scanned := durations[asset.ID]
		if !scanned {
			var probe struct {
				Duration float64 `json:"durationSec"`
			}
			if json.Unmarshal(asset.Probe, &probe) != nil || probe.Duration <= 0 {
				return result, errors.New("高光范围内的视频未登记或无法读取，请重新导入素材")
			}
			if err := s.verifyHighlightSource(ctx, asset, asset.SHA256); err != nil {
				return result, err
			}
			duration = probe.Duration
			durations[asset.ID] = duration
			result.SourceHashes[asset.ID] = asset.SHA256
		}
		candidate.ClipID = clip.ID
		candidate.AssetID = asset.ID
		candidate.SourceStart = clip.SourceStart + candidate.Start - clip.Start
		candidate.SourceEnd = clip.SourceStart + candidate.End - clip.Start
		if candidate.SourceStart < 0 || candidate.SourceEnd > duration+0.001 {
			return result, errors.New("完整字幕超出源视频时长，请检查素材的源入点和裁切")
		}
		candidate.ID = fmt.Sprintf("H%03d", len(result.Candidates)+1)
		result.Candidates = append(result.Candidates, candidate)
	}
	if len(result.Candidates) == 0 {
		return result, errors.New("请先导入或转写校对字幕。高光片段需要与已登记视频对应的完整台词")
	}
	return result, nil
}

func validateHighlightCueBounds(input HighlightInput) error {
	for _, cue := range input.Cues {
		if cue.overlaps(input.Scope) && (!cue.valid() || cue.Start < input.Scope.Start || cue.End > input.Scope.End) {
			return errors.New("选区边界穿过字幕，请将范围调整至完整句段")
		}
	}
	return nil
}

func groupHighlightCues(input []HighlightCue) []HighlightCandidate {
	cues := append([]HighlightCue(nil), input...)
	sort.SliceStable(cues, func(i, j int) bool { return cues[i].Start < cues[j].Start })
	var candidates []HighlightCandidate
	previousText := ""
	for _, cue := range cues {
		cue.Text = strings.TrimSpace(cue.Text)
		if !cue.valid() || cue.ID == "" || cue.Text == "" || strings.HasPrefix(cue.Text, "[语音分段 #") {
			previousText = ""
			continue
		}
		last := len(candidates) - 1
		if last >= 0 && (cue.Start < candidates[last].End ||
			(previousText != "" && cue.Start-candidates[last].End <= 0.3 && !endsHighlightSentence(previousText))) {
			candidates[last].End = math.Max(candidates[last].End, cue.End)
			candidates[last].Cues = append(candidates[last].Cues, cue)
		} else {
			candidates = append(candidates, HighlightCandidate{PauseRange: cue.PauseRange, Cues: []HighlightCue{cue}})
		}
		previousText = cue.Text
	}

	return candidates
}

func endsHighlightSentence(text string) bool {
	text = strings.TrimRight(text, " \t\r\n」』”’）】〕〉》)]")
	last, _ := utf8.DecodeLastRuneInString(text)
	return strings.ContainsRune("。！？!?；;.…", last)
}

func highlightClipForCandidate(clips []HighlightClip, span PauseRange) *HighlightClip {
	var match *HighlightClip
	for i := range clips {
		clip := &clips[i]
		if !clip.valid() || clip.ID == "" || clip.SourceStart < 0 || !clip.overlaps(span) {
			continue
		}
		if match != nil || clip.Start > span.Start || clip.End < span.End {
			return nil
		}
		match = clip
	}
	return match
}

func (s *Store) verifyHighlightSource(ctx context.Context, asset AssetRecord, hash string) error {
	unavailable := errors.New("高光源视频已变化或不可用，请重新导入素材")
	if asset.Kind != "video" {
		return unavailable
	}
	file, err := s.registeredMediaFile(asset, hash, unavailable)
	if err != nil {
		return err
	}
	return editor.VerifyVideoPauseSource(ctx, file, hash)
}

func (s *Store) VerifyHighlightSources(ctx context.Context, hashes map[string]string) error {
	if len(hashes) == 0 {
		return errors.New("缺少高光源视频校验记录")
	}
	ctx, cancel := context.WithTimeout(ctx, 100*time.Second)
	defer cancel()
	assets := s.pauseAssets()
	for id, hash := range hashes {
		if err := s.verifyHighlightSource(ctx, assets[id], hash); err != nil {
			return err
		}
	}
	return nil
}

// SelectHighlights validates the model's choices against local candidate IDs.
// Use source order unless the operator requested the model's narrative order.
func SelectHighlights(req HighlightRankRequest) ([]HighlightSelection, error) {
	if req.TargetSec < 0 || math.IsNaN(req.TargetSec) || math.IsInf(req.TargetSec, 0) {
		return nil, errors.New("高光目标时长无效")
	}
	reply := strings.TrimSpace(req.Reply)
	if strings.HasPrefix(reply, "```") {
		reply = strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(reply, "```"), "json"), "```")
	}
	var output struct {
		Choices []struct {
			ID     string `json:"id"`
			Score  *int   `json:"score"`
			Reason string `json:"reason"`
		} `json:"choices"`
	}
	decoder := json.NewDecoder(strings.NewReader(reply))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&output); err != nil || decoder.Decode(new(any)) != io.EOF || output.Choices == nil {
		return nil, errors.New("模型高光报告的 JSON 格式无效")
	}
	candidates := make(map[string]HighlightCandidate, len(req.Candidates))
	for _, candidate := range req.Candidates {
		candidates[candidate.ID] = candidate
	}
	ordered := make([]HighlightSelection, 0, len(output.Choices))
	for _, choice := range output.Choices {
		candidate, ok := candidates[choice.ID]
		reason := strings.TrimSpace(choice.Reason)
		if !ok || choice.Score == nil || *choice.Score < 0 || *choice.Score > 100 || reason == "" || len([]rune(reason)) > 200 {
			return nil, errors.New("模型返回了无效、重复或未登记的高光候选")
		}
		delete(candidates, choice.ID)
		ordered = append(ordered, HighlightSelection{HighlightCandidate: candidate, Score: *choice.Score, Reason: reason})
	}
	if req.TargetSec == 0 {
		sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].Score > ordered[j].Score })
		return ordered, nil
	}
	if len(ordered) > 0 {
		best := ordered[0]
		for _, selection := range ordered[1:] {
			if selection.Score > best.Score {
				best = selection
			}
		}
		if best.End-best.Start > req.TargetSec+0.000001 {
			return nil, fmt.Errorf("最高分完整句段位于 %.2f–%.2f 秒，超过 %.2f 秒目标。请增大高光目标时长", best.Start, best.End, req.TargetSec)
		}
	}
	var duration float64
	for _, candidate := range ordered {
		duration += candidate.End - candidate.Start
	}
	if duration > req.TargetSec+0.000001 {
		return nil, fmt.Errorf("模型选出的完整高光合计 %.2f 秒，超过 %.2f 秒目标。请调整目标时长或选择更小的范围", duration, req.TargetSec)
	}
	if !req.KeepOrder {
		sort.SliceStable(ordered, func(i, j int) bool {
			if ordered[i].Start == ordered[j].Start {
				return ordered[i].Score > ordered[j].Score
			}
			return ordered[i].Start < ordered[j].Start
		})
	}
	return ordered, nil
}

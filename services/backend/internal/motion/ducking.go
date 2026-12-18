package motion

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"sort"
	"time"

	"auto-studio/backend/internal/editor"
)

type DuckingTrack struct {
	PauseRange
	Src string `json:"src"`
	editor.ClipGainInput
	Volume  float64 `json:"volume"`
	FadeIn  float64 `json:"fadeInSec"`
	FadeOut float64 `json:"fadeOutSec"`
}

type DuckingPlan struct {
	Ranges     []PauseRange `json:"ranges"`
	Attack     float64      `json:"attackSec"`
	Release    float64      `json:"releaseSec"`
	Gain       float64      `json:"gain"`
	Unresolved int          `json:"unresolved"`
	Filter     string       `json:"filter,omitempty"`
}

type voiceScanKey struct {
	file, sha string
	settings  string
}

type voiceScan struct {
	info  os.FileInfo
	spans []editor.PauseSpan
}

var voiceScanSlots = make(chan struct{}, 2)

func (s *Store) PrepareDucking(ctx context.Context, tracks []DuckingTrack) (DuckingPlan, error) {
	plan := DuckingPlan{Ranges: []PauseRange{}, Attack: 0.08, Release: 0.24, Gain: 0.35}
	if len(tracks) == 0 {
		return plan, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 100*time.Second)
	defer cancel()
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		assets[asset.URL] = asset
	}
	var ranges []PauseRange
	for _, track := range tracks {
		if !track.valid() || track.SourceStart < 0 || track.Volume <= 0 || track.Volume > 2 ||
			track.FadeIn < 0 || track.FadeIn > 10 || track.FadeOut < 0 || track.FadeOut > 10 {
			return plan, errors.New("人声音轨的音量、时间或淡变无效")
		}
		spans, err := s.voiceActivity(ctx, assets[track.Src], track)
		if ctx.Err() != nil {
			return plan, ctx.Err()
		}
		if err != nil {
			plan.Unresolved++
			continue
		}
		for _, span := range spans {
			start := math.Round((track.Start+span.StartMS/1000)*1000) / 1000
			end := math.Round((track.Start+span.EndMS/1000)*1000) / 1000
			if end > start {
				ranges = append(ranges, PauseRange{Start: start, End: end})
			}
		}
	}
	sort.Slice(ranges, func(i, j int) bool { return ranges[i].Start < ranges[j].Start })
	for _, span := range ranges {
		last := len(plan.Ranges) - 1
		if last >= 0 && span.Start <= plan.Ranges[last].End+plan.Attack+plan.Release {
			plan.Ranges[last].End = math.Max(plan.Ranges[last].End, span.End)
		} else {
			plan.Ranges = append(plan.Ranges, span)
		}
	}
	if len(plan.Ranges) > 0 {
		plan.Filter = "volume='" + plan.volumeExpression(plan.Ranges) + "':eval=frame"
	}
	return plan, nil
}

func (s *Store) voiceActivity(ctx context.Context, asset AssetRecord, track DuckingTrack) ([]editor.PauseSpan, error) {
	unavailable := errors.New("原声音轨素材未登记或已不可用")
	if asset.Kind != "audio" && asset.Kind != "video" {
		return nil, unavailable
	}
	var probe struct {
		Duration float64 `json:"durationSec"`
		HasAudio bool    `json:"hasAudio"`
	}
	if json.Unmarshal(asset.Probe, &probe) != nil || !probe.HasAudio || probe.Duration <= 0 {
		return nil, unavailable
	}
	if track.SourceStart >= probe.Duration {
		return []editor.PauseSpan{}, nil
	}
	file, err := s.registeredMediaFile(asset, asset.SHA256, unavailable)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(file)
	if err != nil {
		return nil, err
	}
	duration := math.Min(track.End-track.Start, probe.Duration-track.SourceStart)
	input := track
	input.Start, input.End = 0, duration
	settings, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	key := voiceScanKey{file: file, sha: asset.SHA256, settings: string(settings)}
	s.mu.RLock()
	cached, ok := s.voiceScans[key]
	s.mu.RUnlock()
	if ok && os.SameFile(info, cached.info) && info.Size() == cached.info.Size() && info.ModTime() == cached.info.ModTime() {
		return cached.spans, nil
	}

	select {
	case voiceScanSlots <- struct{}{}:
		defer func() { <-voiceScanSlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if err := editor.VerifyVideoPauseSource(ctx, file, asset.SHA256); err != nil {
		return nil, err
	}
	// Decode only as long as the trimmed track can exist; time after EOF is quiet.
	spans, err := editor.MeasureVoiceActivity(ctx, file, track.ClipGainInput, duration, track.Volume, track.FadeIn, track.FadeOut)
	if err != nil {
		return nil, err
	}
	after, err := os.Stat(file)
	if err != nil || !os.SameFile(info, after) || info.Size() != after.Size() || info.ModTime() != after.ModTime() {
		return nil, unavailable
	}
	s.mu.Lock()
	if len(s.voiceScans) >= 256 {
		clear(s.voiceScans)
	}
	s.voiceScans[key] = voiceScan{info: info, spans: spans}
	s.mu.Unlock()
	return spans, nil
}

// Split the timeline at attack boundaries to keep per-frame evaluation
// logarithmic even on projects with many speech intervals.
func (plan DuckingPlan) volumeExpression(ranges []PauseRange) string {
	if len(ranges) > 1 {
		mid := len(ranges) / 2
		return fmt.Sprintf("if(lt(t,%.3f),%s,%s)", ranges[mid].Start-plan.Attack,
			plan.volumeExpression(ranges[:mid]), plan.volumeExpression(ranges[mid:]))
	}
	span := ranges[0]
	attackStart, releaseEnd := math.Max(0, span.Start-plan.Attack), span.End+plan.Release
	return fmt.Sprintf("if(between(t,%.3f,%.3f),%.4f+%.4f*if(lt(t,%.3f),(%.3f-t)/%.3f,max(0,t-%.3f)/%.3f),1)",
		attackStart, releaseEnd, plan.Gain, 1-plan.Gain, span.Start,
		span.Start, math.Max(0.001, span.Start-attackStart), span.End, plan.Release)
}

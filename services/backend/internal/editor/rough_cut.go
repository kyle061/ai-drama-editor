package editor

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

type RoughCutOptions struct {
	ThresholdDB  int `json:"thresholdDb"`
	MinSilenceMS int `json:"minSilenceMs"`
	PaddingMS    int `json:"paddingMs"`
}

type RoughCutResult struct {
	AssistantResult
	SourceHashes map[string]string   `json:"sourceHashes,omitempty"`
	Candidates   []RoughCutCandidate `json:"candidates"`
}

type RoughCutCandidate struct {
	ID                  string  `json:"id"`
	ClipID              string  `json:"clipId"`
	AssetID             string  `json:"assetId"`
	DetectedSourceInMS  float64 `json:"detectedSourceInMs"`
	DetectedSourceOutMS float64 `json:"detectedSourceOutMs"`
	SourceInMS          float64 `json:"sourceInMs"`
	SourceOutMS         float64 `json:"sourceOutMs"`
	TimelineInMS        float64 `json:"timelineInMs"`
	TimelineOutMS       float64 `json:"timelineOutMs"`
}

type RoughCutReview struct {
	Options     RoughCutOptions     `json:"options"`
	Candidates  []RoughCutCandidate `json:"candidates"`
	ExcludedIDs []string            `json:"excludedIds"`
}

type sourceInterval struct{ start, end float64 }

type roughCutTimeline struct {
	clips         []Clip
	assets        map[string]Asset
	cues          map[string][]Cue
	lockedThrough int
	durationMS    float64
}

const (
	roughCutSourceLimit = 16
	roughCutDurationMS  = 60 * 60 * 1000
	roughCutRangeLimit  = 100
	roughCutMinimumMS   = 200
)

func prepareRoughCutTimeline(p Project, options RoughCutOptions) (roughCutTimeline, error) {
	if options.ThresholdDB < -60 || options.ThresholdDB > -18 || options.MinSilenceMS < 250 || options.MinSilenceMS > 3000 || options.PaddingMS < 0 || options.PaddingMS > 500 {
		return roughCutTimeline{}, errors.New("请检查去停顿设置：音量阈值 -60～-18 dB，最短停顿 250～3000 毫秒，两侧保留 0～500 毫秒")
	}
	if p.FormatVersion != 1 || p.Mode != "edit" {
		return roughCutTimeline{}, errors.New("请在素材剪辑工程中使用一键去停顿")
	}
	if _, err := protocol(p); err != nil {
		return roughCutTimeline{}, err
	}
	if hasVideoLayout(p) {
		return roughCutTimeline{}, errors.New("时间线含叠加画面，去停顿会改变同步位置，请先处理画面图层或手动剪辑")
	}
	clips := append([]Clip(nil), p.Clips...)
	if len(clips) == 0 || len(clips) > roughCutRangeLimit {
		return roughCutTimeline{}, errors.New("去停顿支持 1～100 段连续画面，请先导入素材或缩小工程范围")
	}
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].TimelineInMS < clips[j].TimelineInMS })
	timeline := roughCutTimeline{clips: clips, assets: make(map[string]Asset, len(p.Assets)), cues: make(map[string][]Cue), lockedThrough: -1}
	for _, asset := range p.Assets {
		timeline.assets[asset.ID] = asset
	}
	for i, clip := range clips {
		if clip.Track != "video" {
			return roughCutTimeline{}, errors.New("时间线含独立音轨，去停顿会改变同步位置，请先处理独立音轨或手动剪辑")
		}
		if math.Abs(clip.TimelineInMS-timeline.durationMS) > 0.001 {
			return roughCutTimeline{}, errors.New("时间线含空白或不连续片段，请先处理空白或手动剪辑")
		}
		if timeline.assets[clip.AssetID].Status != "ready" {
			return roughCutTimeline{}, errors.New("时间线有素材缺失，请重新导入后再去停顿")
		}
		timeline.durationMS = clip.TimelineInMS + clip.Duration()
		if clip.Locked {
			timeline.lockedThrough = i
		}
	}
	for _, cue := range p.Cues {
		if cue.ClipID == "" {
			return roughCutTimeline{}, errors.New("时间线含绝对时间字幕，去停顿会改变同步位置，请先处理字幕或手动剪辑")
		}
		timeline.cues[cue.ClipID] = append(timeline.cues[cue.ClipID], cue)
	}
	return timeline, nil
}

func (t roughCutTimeline) editable(i int) bool {
	clip := t.clips[i]
	asset := t.assets[clip.AssetID]
	return i > t.lockedThrough && !clip.MustKeep && clip.TransitionIn == nil && clip.AudioFadeInMS <= 0 && clip.AudioFadeOutMS <= 0 && clip.Volume > 0 && clip.AudioStatus == "native" && asset.HasAudio && asset.Kind == "video"
}

func newRoughCutCandidate(clip Clip, cues []Cue, pause sourceInterval, cursor float64, options RoughCutOptions) (RoughCutCandidate, bool) {
	// Quiet audio on an already trimmed boundary may be a deliberate hold.
	if !(pause.start > clip.SourceInMS && pause.end < clip.SourceOutMS) || pause.end-pause.start < float64(options.MinSilenceMS)-1 {
		return RoughCutCandidate{}, false
	}
	start := math.Ceil(pause.start + float64(options.PaddingMS))
	end := math.Floor(pause.end - float64(options.PaddingMS))
	if start-cursor < roughCutMinimumMS || clip.SourceOutMS-end < roughCutMinimumMS || end-start < roughCutMinimumMS || overlapsCue(clip, cues, start, end) {
		return RoughCutCandidate{}, false
	}
	key := fmt.Sprintf("%q:%q:%g:%g:%.0f:%.0f", clip.ID, clip.AssetID, pause.start, pause.end, start, end)
	return RoughCutCandidate{
		ID:                  fmt.Sprintf("%x", sha256.Sum256([]byte(key))),
		ClipID:              clip.ID,
		AssetID:             clip.AssetID,
		DetectedSourceInMS:  pause.start,
		DetectedSourceOutMS: pause.end,
		SourceInMS:          start,
		SourceOutMS:         end,
		TimelineInMS:        clip.TimelineInMS + (start - clip.SourceInMS),
		TimelineOutMS:       clip.TimelineInMS + (end - clip.SourceInMS),
	}, true
}

// PrepareRoughCut measures interior quiet pauses once, then uses the existing
// range compiler. It never opens the Project Store or writes it.
func (s *Renderer) PrepareRoughCut(ctx context.Context, p Project, options RoughCutOptions) (RoughCutResult, error) {
	if err := ctx.Err(); err != nil {
		return RoughCutResult{}, err
	}
	timeline, err := prepareRoughCutTimeline(p, options)
	if err != nil {
		return RoughCutResult{}, err
	}
	directory, err := s.roughCutDirectory(p)
	if err != nil {
		return RoughCutResult{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	pauses := make(map[string][]sourceInterval)
	digests := make(map[string]string)
	sourceDuration := 0.0
	candidates := []RoughCutCandidate{}
	for i, clip := range timeline.clips {
		if err := ctx.Err(); err != nil {
			return RoughCutResult{}, err
		}
		if !timeline.editable(i) {
			continue
		}
		asset := timeline.assets[clip.AssetID]
		measured, exists := pauses[asset.ID]
		if !exists {
			sourceDuration += asset.DurationMS
			if len(digests) >= roughCutSourceLimit || asset.DurationMS <= 0 || sourceDuration > roughCutDurationMS {
				return RoughCutResult{}, errors.New("单次去停顿最多分析 16 个视频素材，源素材合计最长 60 分钟")
			}
			file, err := roughCutFile(p, directory, asset)
			if err != nil {
				return RoughCutResult{}, err
			}
			var digest string
			measured, digest, err = measureRoughCutPauses(ctx, file, asset, options, false)
			if err != nil {
				return RoughCutResult{}, err
			}
			pauses[asset.ID] = measured
			digests[asset.ID] = digest
		}
		cursor := clip.SourceInMS
		for _, pause := range measured {
			candidate, ok := newRoughCutCandidate(clip, timeline.cues[clip.ID], pause, cursor, options)
			if !ok {
				continue
			}
			if len(timeline.clips)+len(candidates) >= roughCutRangeLimit {
				return RoughCutResult{}, errors.New("去停顿结果超过 100 个保留片段，请提高最短停顿或缩小工程范围")
			}
			candidates = append(candidates, candidate)
			cursor = candidate.SourceOutMS
		}
	}
	return buildRoughCutResult(ctx, p, options, timeline, candidates, digests, nil)
}

// SelectRoughCut recompiles an immutable candidate set from the current preview.
// The caller binds it to the original project fingerprint. This step does not
// rescan media or touch the Project Store. Confirm still verifies source hashes.
func SelectRoughCut(ctx context.Context, p Project, options RoughCutOptions, candidates []RoughCutCandidate, sourceHashes map[string]string, excludedIDs []string) (RoughCutResult, error) {
	if err := ctx.Err(); err != nil {
		return RoughCutResult{}, err
	}
	timeline, err := prepareRoughCutTimeline(p, options)
	if err != nil {
		return RoughCutResult{}, err
	}
	if len(candidates) == 0 || len(candidates)+len(timeline.clips) > roughCutRangeLimit || len(excludedIDs) > len(candidates) || len(sourceHashes) == 0 || len(sourceHashes) > roughCutSourceLimit {
		return RoughCutResult{}, errors.New("去停顿候选已失效，请重新检测")
	}
	for id, expected := range sourceHashes {
		if !validRoughCutSourceHash(timeline.assets[id], expected) {
			return RoughCutResult{}, errors.New("去停顿方案的素材记录已过期，请重新预览")
		}
	}
	positions := make(map[string]int, len(timeline.clips))
	for i, clip := range timeline.clips {
		positions[clip.ID] = i
	}
	ids := make(map[string]bool, len(candidates))
	previous := -1
	cursor := 0.0
	for _, candidate := range candidates {
		i, ok := positions[candidate.ClipID]
		if !ok || i < previous || !timeline.editable(i) || sourceHashes[candidate.AssetID] == "" || ids[candidate.ID] {
			return RoughCutResult{}, errors.New("去停顿候选与工程不一致，请重新检测")
		}
		clip := timeline.clips[i]
		if i != previous {
			cursor = clip.SourceInMS
		}
		pause := sourceInterval{candidate.DetectedSourceInMS, candidate.DetectedSourceOutMS}
		canonical, valid := newRoughCutCandidate(clip, timeline.cues[clip.ID], pause, cursor, options)
		if !valid || candidate != canonical {
			return RoughCutResult{}, errors.New("去停顿候选与工程不一致，请重新检测")
		}
		ids[candidate.ID] = true
		previous, cursor = i, candidate.SourceOutMS
	}
	excluded := make(map[string]bool, len(excludedIDs))
	for _, id := range excludedIDs {
		if !ids[id] || excluded[id] {
			return RoughCutResult{}, errors.New("所选停顿不属于当前候选，或已重复选择")
		}
		excluded[id] = true
	}
	return buildRoughCutResult(ctx, p, options, timeline, candidates, sourceHashes, excluded)
}

func buildRoughCutResult(ctx context.Context, p Project, options RoughCutOptions, timeline roughCutTimeline, candidates []RoughCutCandidate, sourceHashes map[string]string, excluded map[string]bool) (RoughCutResult, error) {
	if err := ctx.Err(); err != nil {
		return RoughCutResult{}, err
	}
	cuts := make(map[string][]RoughCutCandidate)
	for _, candidate := range candidates {
		if !excluded[candidate.ID] {
			cuts[candidate.ClipID] = append(cuts[candidate.ClipID], candidate)
		}
	}
	proposal := assistantReply{}
	for _, clip := range timeline.clips {
		cursor := clip.SourceInMS
		reason := "保留原片段"
		for _, cut := range cuts[clip.ID] {
			proposal.Keep = append(proposal.Keep, keepRange(clip, cursor, cut.SourceInMS, reason))
			cursor = cut.SourceOutMS
			reason = fmt.Sprintf("剪去本素材 %.3f–%.3f 秒的低音量停顿后保留", cut.SourceInMS/1000, cut.SourceOutMS/1000)
		}
		proposal.Keep = append(proposal.Keep, keepRange(clip, cursor, clip.SourceOutMS, reason))
	}
	result := RoughCutResult{
		AssistantResult: AssistantResult{CommandResult: CommandResult{Project: p, Operations: []AtomicRecord{}}},
		Candidates:      candidates,
		SourceHashes:    sourceHashes,
	}
	removedCount := len(candidates) - len(excluded)
	if removedCount == 0 {
		proposal.Summary = "没有找到满足设置且可安全剪除的内部停顿。片段首尾、已有字幕、锁定和淡入淡出会保留。"
		if len(candidates) > 0 {
			proposal.Summary = fmt.Sprintf("已保留全部 %d 段候选停顿。", len(candidates))
		} else {
			if len(sourceHashes) == 0 {
				proposal.Summary = "没有可分析的原声片段。请使用带原声且未静音的视频，检查锁定、必留和淡入淡出设置。"
			}
			result.SourceHashes = nil
		}
		result.Report = assistantReportFor(p, p, proposal)
		result.Report.SummarySource = "validated-result"
		return result, nil
	}
	compiled, err := compileAssistantRanges(p, result.AssistantResult, proposal, timeline.durationMS)
	if err != nil {
		return RoughCutResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return RoughCutResult{}, err
	}
	result.AssistantResult = compiled
	result.Report.SummarySource = "validated-result"
	var summary string
	if len(excluded) > 0 {
		summary = fmt.Sprintf("将剪除 %d 段停顿，保留 %d 段。", removedCount, len(excluded))
	} else {
		summary = fmt.Sprintf("检测到 %d 段可剪停顿。", removedCount)
	}
	result.Report.Summary = summary + fmt.Sprintf("预计从 %.2f 秒缩短到 %.2f 秒，减少 %.2f 秒。剪除处保留停顿两侧至少 %d 毫秒。", timeline.durationMS/1000, result.Report.DurationMS/1000, (timeline.durationMS-result.Report.DurationMS)/1000, options.PaddingMS)
	return result, nil
}

func keepRange(clip Clip, start, end float64, reason string) assistantKeep {
	return assistantKeep{ClipID: clip.ID, SourceInMS: start, SourceOutMS: end, Reason: reason}
}

func overlapsCue(clip Clip, cues []Cue, start, end float64) bool {
	for _, cue := range cues {
		cueStart := clip.SourceInMS + cue.OffsetMS
		if start < cueStart+cue.DurationMS && end > cueStart {
			return true
		}
	}
	return false
}

func (s *Renderer) roughCutDirectory(p Project) (string, error) {
	if !renderIdentifier.MatchString(p.ID) {
		return "", errors.New("无效的工程标识")
	}
	directory := filepath.Join(s.directory, "projects", p.ID)
	real, err := filepath.EvalSymlinks(directory)
	if err != nil || real != directory || !within(s.directory, real) {
		return "", errors.New("工程目录缺失或指向外部路径")
	}
	return real, nil
}

func roughCutFile(p Project, directory string, asset Asset) (string, error) {
	file, err := filepath.Abs(asset.Path)
	if err != nil {
		return "", errors.New("素材路径不可用")
	}
	real, err := filepath.EvalSymlinks(file)
	if err != nil || !within(directory, real) {
		return "", errors.New("素材缺失或不属于当前工程")
	}
	logical, err := filepath.Abs(p.Directory)
	if err != nil {
		return "", errors.New("工程目录不可用")
	}
	expected := file
	if within(logical, file) {
		relative, _ := filepath.Rel(logical, file)
		expected = filepath.Join(directory, relative)
	}
	if real != expected {
		return "", errors.New("素材是符号链接，请重新导入")
	}
	info, err := os.Stat(real)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 1<<30 {
		return "", errors.New("素材须为不超过 1GB 的有效视频文件")
	}
	return real, nil
}

func roughCutHash(ctx context.Context, file string, asset Asset) (string, error) {
	digest, err := qualityHash(ctx, file)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil || (asset.ContentSHA256 != "" && asset.ContentSHA256 != digest) {
		return "", errors.New("素材已变化或无法读取，请重新导入后再试")
	}
	return digest, nil
}

// VerifyRoughCutSources checks staged evidence at confirmation. No analysis,
// time range recomputation, or Store write takes place during this check.
func (s *Renderer) VerifyRoughCutSources(ctx context.Context, p Project, sourceHashes map[string]string) error {
	if len(sourceHashes) == 0 || len(sourceHashes) > roughCutSourceLimit {
		return errors.New("去停顿方案缺少有效的素材记录，请重新预览")
	}
	directory, err := s.roughCutDirectory(p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	assets := make(map[string]Asset, len(p.Assets))
	for _, asset := range p.Assets {
		assets[asset.ID] = asset
	}
	for id, expected := range sourceHashes {
		asset := assets[id]
		if !validRoughCutSourceHash(asset, expected) {
			return errors.New("去停顿方案的素材记录已过期，请重新预览")
		}
		file, err := roughCutFile(p, directory, asset)
		if err != nil {
			return err
		}
		digest, err := roughCutHash(ctx, file, asset)
		if err != nil {
			return err
		}
		if digest != expected {
			return errors.New("源素材已变化，请重新导入并预览去停顿方案")
		}
	}
	return nil
}

func validRoughCutSourceHash(asset Asset, expected string) bool {
	_, err := hex.DecodeString(expected)
	return len(expected) == 64 && err == nil && asset.Status == "ready" && asset.Kind == "video" && asset.HasAudio && (asset.ContentSHA256 == "" || asset.ContentSHA256 == expected)
}

// PauseSpan is a measured interval in source time, expressed in milliseconds.
type PauseSpan struct {
	StartMS float64
	EndMS   float64
}

// MeasureVideoPauses shares the original-audio detector with the editor rough cut.
// Callers resolve and validate the video against their own asset registry first.
func MeasureVideoPauses(ctx context.Context, file string, durationMS float64, expectedHash string, options RoughCutOptions, includeTrailing bool) ([]PauseSpan, error) {
	spans, _, err := measureRoughCutPauses(ctx, file, Asset{DurationMS: durationMS, ContentSHA256: expectedHash}, options, includeTrailing)
	if err != nil {
		return nil, err
	}
	result := make([]PauseSpan, 0, len(spans))
	for _, span := range spans {
		result = append(result, PauseSpan{StartMS: span.start, EndMS: span.end})
	}
	return result, nil
}

func VerifyVideoPauseSource(ctx context.Context, file string, expectedHash string) error {
	_, err := roughCutHash(ctx, file, Asset{ContentSHA256: expectedHash})
	return err
}

func measureRoughCutPauses(ctx context.Context, file string, asset Asset, options RoughCutOptions, includeTrailing bool) ([]sourceInterval, string, error) {
	before, err := roughCutHash(ctx, file, asset)
	if err != nil {
		return nil, "", err
	}
	spans, err := detectAudioPauses(ctx, file, asset.DurationMS, options, includeTrailing)
	if err != nil {
		return nil, "", err
	}
	if err := VerifyVideoPauseSource(ctx, file, before); err != nil {
		return nil, "", err
	}
	return spans, before, nil
}

func detectAudioPauses(ctx context.Context, file string, durationMS float64, options RoughCutOptions, includeTrailing bool) ([]sourceInterval, error) {
	filter := fmt.Sprintf("silencedetect=noise=%ddB:d=%s,ametadata=mode=print:file=-", options.ThresholdDB, f(float64(options.MinSilenceMS)/1000))
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi", "-t", f((durationMS+1000)/1000), "-i", file, "-map", "0:a:0", "-vn", "-sn", "-dn", "-af", filter, "-f", "null", "-")
	return scanQuietIntervals(ctx, cmd, durationMS, includeTrailing)
}

func scanQuietIntervals(ctx context.Context, cmd *exec.Cmd, durationMS float64, includeTrailing bool) ([]sourceInterval, error) {
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, errors.New("无法读取静音检测结果")
	}
	if err := cmd.Start(); err != nil {
		return nil, errors.New("无法启动本地静音检测")
	}
	spans, scanErr := parseQuietIntervals(pipe, durationMS, includeTrailing)
	if scanErr != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if scanErr != nil {
		return nil, scanErr
	}
	if waitErr != nil {
		return nil, errors.New("无法解码素材原声，请检查视频格式或重新导入")
	}
	return spans, nil
}

func parseAudioPauses(source io.Reader, durationMS float64) ([]sourceInterval, error) {
	return parseQuietIntervals(source, durationMS, false)
}

func parseQuietIntervals(source io.Reader, durationMS float64, includeTrailing bool) ([]sourceInterval, error) {
	spans := []sourceInterval{}
	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 1024), 8<<10)
	start := -1.0
	for scanner.Scan() {
		key, value, found := strings.Cut(scanner.Text(), "=")
		if !found || (key != "lavfi.silence_start" && key != "lavfi.silence_end") {
			continue
		}
		at, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(at) || math.IsInf(at, 0) {
			return nil, errors.New("静音检测返回了无效时间")
		}
		at *= 1000
		if key == "lavfi.silence_start" {
			start = math.Max(0, at)
			continue
		}
		if start >= 0 && at > start && at <= durationMS {
			if len(spans) >= 2000 {
				return nil, errors.New("低音量区间过多，请提高最短停顿或缩小工程范围")
			}
			spans = append(spans, sourceInterval{start, at})
		}
		start = -1
	}
	if err := scanner.Err(); err != nil {
		return nil, errors.New("无法完整读取静音检测结果")
	}
	if includeTrailing && start >= 0 && start < durationMS {
		spans = append(spans, sourceInterval{start, durationMS})
	}
	return spans, nil
}

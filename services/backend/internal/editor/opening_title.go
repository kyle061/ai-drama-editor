package editor

import (
	"auto-studio/backend/internal/edl"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

type OpeningTitleOptions struct {
	Text       string `json:"text"`
	DurationMS int    `json:"durationMs"`
}

// PrepareOpeningTitle uses an editable cue bound to the first main-layer clip.
// The caller stages the returned command through the existing approval flow.
func PrepareOpeningTitle(p Project, opts OpeningTitleOptions) (AssistantResult, error) {
	text := strings.TrimSpace(opts.Text)
	if !utf8.ValidString(opts.Text) || utf8.RuneCountInString(text) < 1 || utf8.RuneCountInString(text) > 60 || strings.ContainsFunc(opts.Text, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r)
	}) {
		return AssistantResult{}, errors.New("请输入 1–60 个字符的单行标题")
	}
	if opts.DurationMS < 1000 || opts.DurationMS > 8000 {
		return AssistantResult{}, errors.New("标题时长应为 1–8 秒")
	}
	end := float64(opts.DurationMS)
	var opening Clip
	for _, clip := range p.Clips {
		if clip.Track == "video" && clip.VideoLayer == 0 && ticks(clip.TimelineInMS) == 0 {
			opening = clip
			break
		}
	}
	if opening.ID == "" {
		return AssistantResult{}, errors.New("请先在主画面轨的 00:00 放入视频或图片")
	}
	if err := mutable(opening, false); err != nil {
		return AssistantResult{}, err
	}
	if ticks(opening.SourceOutMS)-ticks(opening.SourceInMS) < ticks(end) {
		return AssistantResult{}, errors.New("片头标题需在首个画面片段内结束，请缩短标题时长")
	}
	ready := false
	for _, asset := range p.Assets {
		if asset.ID == opening.AssetID {
			ready = asset.Status == "ready" && (asset.Kind == "video" || asset.Kind == "image")
			break
		}
	}
	if !ready {
		return AssistantResult{}, errors.New("请先重新链接片头的画面素材")
	}
	for _, cue := range p.Cues {
		start, ok := cueStart(p, cue)
		if !ok || ticks(start) >= ticks(end) || ticks(start)+ticks(cue.DurationMS) <= 0 || len(cue.Style) == 0 || strings.TrimSpace(cue.Text) == "" {
			continue
		}
		var style edl.EdlCueStyle
		if err := json.Unmarshal(cue.Style, &style); err != nil {
			return AssistantResult{}, err
		}
		if style.Position == "top" {
			return AssistantResult{}, errors.New("片头时段已有顶部文字，请先调整字幕位置或时间")
		}
	}
	style := defaultCueStyle()
	style.FontSize = 60
	style.Position = "top"
	style.MaxLines = 2
	width, _ := resolution(p.Aspect)
	if _, err := assText(text, width, style); err != nil {
		return AssistantResult{}, errors.New("标题在当前画幅中超过两行，请缩短文字")
	}
	data, err := json.Marshal(style)
	if err != nil {
		return AssistantResult{}, err
	}
	cue := Cue{ID: id("cue"), GroupID: id("group"), Language: p.SourceLanguage, Role: "source", Text: text, ClipID: opening.ID, DurationMS: end, ManualProof: true, Origin: "manual", Quality: "source", Style: data}
	result, err := ApplyCommands(p, []Command{{Type: "addCue", Cue: &cue}})
	if err != nil {
		return AssistantResult{}, err
	}
	report := assistantReportFor(p, result.Project, assistantReply{})
	report.Summary = fmt.Sprintf("在 00:00 添加 %g 秒的顶部片头标题，可在字幕轨继续编辑。", end/1000)
	return AssistantResult{CommandResult: result, Report: report}, nil
}

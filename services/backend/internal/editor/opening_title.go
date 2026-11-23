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
	Text       string  `json:"text"`
	DurationMS int     `json:"durationMs"`
	Animation  *string `json:"animation,omitempty"`
	CueID      string  `json:"cueId,omitempty"`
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
	style := defaultCueStyle()
	style.FontSize = 60
	style.Position = "top"
	style.MaxLines = 2
	foundTarget := false
	for _, cue := range p.Cues {
		if opts.CueID != "" && cue.ID == opts.CueID {
			var targetStyle edl.EdlCueStyle
			if cue.ClipID != opening.ID || cue.AbsoluteMS != nil || ticks(cue.OffsetMS) != 0 ||
				json.Unmarshal(cue.Style, &targetStyle) != nil || targetStyle.Position != "top" {
				return AssistantResult{}, errors.New("请选择绑定首个主画面片段且从 00:00 开始的顶部标题")
			}
			style = targetStyle
			foundTarget = true
			continue
		}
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
	if opts.CueID != "" && !foundTarget {
		return AssistantResult{}, errors.New("找不到要编辑的片头标题")
	}
	style.Animation = opts.Animation
	if err := validateCueStyle(style); err != nil {
		return AssistantResult{}, err
	}
	width, _ := resolution(p.Aspect)
	if _, err := assText(text, width, style); err != nil {
		return AssistantResult{}, errors.New("标题在当前画幅中超过样式允许的行数，请缩短文字")
	}
	data, err := json.Marshal(style)
	if err != nil {
		return AssistantResult{}, err
	}
	verb := "添加"
	command := Command{Type: "updateCue", CueID: opts.CueID, Text: &text, DurationMS: &end, Style: data}
	if opts.CueID == "" {
		cue := Cue{ID: id("cue"), GroupID: id("group"), Language: p.SourceLanguage, Role: "source", Text: text, ClipID: opening.ID, DurationMS: end, ManualProof: true, Origin: "manual", Quality: "source", Style: data}
		command = Command{Type: "addCue", Cue: &cue}
	} else {
		verb = "更新"
	}
	result, err := ApplyCommands(p, []Command{command})
	if err != nil {
		return AssistantResult{}, err
	}
	report := assistantReportFor(p, result.Project, assistantReply{})
	motion := ""
	if opts.Animation != nil {
		motion = fmt.Sprintf("，前 %.1f 秒淡入", float64(captionFadeInMS)/1000)
	}
	report.Summary = fmt.Sprintf("在 00:00 %s %g 秒的顶部片头标题%s。可在字幕轨继续编辑。", verb, end/1000, motion)
	return AssistantResult{CommandResult: result, Report: report}, nil
}

package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

var subtitleColor = regexp.MustCompile(`^#[a-fA-F0-9]{6}([a-fA-F0-9]{2})?$`)

const captionFadeInMS = 300

func defaultCueStyle() edl.EdlCueStyle {
	return edl.EdlCueStyle{FontFamily: "sans-serif", FontSize: 52, Color: "#ffffff", Background: "#00000099", Position: "bottom", MaxLines: 3}
}

func validateCueStyle(style edl.EdlCueStyle) error {
	if len(style.FontFamily) == 0 || len(style.FontFamily) > 100 || !subtitleColor.MatchString(style.Color) || !subtitleColor.MatchString(style.Background) || math.IsNaN(style.FontSize) || style.FontSize < 12 || style.FontSize > 200 || style.MaxLines < 1 || style.MaxLines > 6 {
		return errors.New("字幕样式无效：字号需为 12～200，行数 1～6，颜色使用 #RRGGBB 或 #RRGGBBAA")
	}
	for _, r := range style.FontFamily {
		if !unicode.IsLetter(r) && !unicode.IsNumber(r) && !strings.ContainsRune(" .-_", r) {
			return errors.New("字体名称包含不支持的字符")
		}
	}
	if style.Position != "top" && style.Position != "bottom" && style.Position != "center" {
		return errors.New("字幕位置无效")
	}
	if style.Animation != nil && *style.Animation != "fade-in" && !isVisualCue(&style) {
		return errors.New("暂不支持所选字幕动效")
	}
	if isTechTitle(&style) && style.Position != "top" {
		return errors.New("科技线条标题需要放在顶部")
	}
	return validateTechFlow(style)
}

func ApplyCaptionStyle(p Project, style edl.EdlCueStyle) (CommandResult, error) {
	if err := validateCueStyle(style); err != nil {
		return CommandResult{}, err
	}
	data, err := json.Marshal(style)
	if err != nil {
		return CommandResult{}, err
	}
	if len(p.Cues) == 0 || len(p.Cues) > 5000 {
		return CommandResult{}, errors.New("请先添加字幕，单次最多设置 5000 条")
	}
	current := p
	records := []AtomicRecord{}
	for index := 0; index < len(p.Cues); index += 200 {
		commands := []Command{}
		for _, cue := range p.Cues[index:min(index+200, len(p.Cues))] {
			cueData := data
			if style.Animation == nil && len(cue.Style) > 0 {
				var previous edl.EdlCueStyle
				if err := json.Unmarshal(cue.Style, &previous); err != nil {
					return CommandResult{}, err
				}
				if isVisualCue(&previous) {
					continue
				}
				if previous.Animation != nil {
					updated := style
					updated.Animation = previous.Animation
					cueData, err = json.Marshal(updated)
					if err != nil {
						return CommandResult{}, err
					}
				}
			}
			commands = append(commands, Command{Type: "updateCue", CueID: cue.ID, Style: cueData})
		}
		if len(commands) == 0 {
			continue
		}
		result, err := ApplyCommands(current, commands)
		if err != nil {
			return CommandResult{}, err
		}
		current, records = result.Project, append(records, result.Operations...)
	}
	return CommandResult{current, records}, nil
}

func assColor(color string) string {
	alpha := uint64(255)
	if len(color) == 9 {
		alpha, _ = strconv.ParseUint(color[7:9], 16, 8)
	}
	return fmt.Sprintf("&H%02X%s%s%s", 255-alpha, strings.ToUpper(color[5:7]), strings.ToUpper(color[3:5]), strings.ToUpper(color[1:3]))
}

func assTime(ms float64) int64 { return int64(math.Round(ms / 10)) }

func assStamp(ms float64) string {
	n := assTime(ms)
	return fmt.Sprintf("%d:%02d:%02d.%02d", n/360000, (n/6000)%60, (n/100)%60, n%100)
}

// Explicit wrapping never silently drops caption text. Oversize text requires
// the operator to split the cue or adjust its font/line count before export.
func assText(text string, width int64, style edl.EdlCueStyle) (string, error) {
	lines, line, units := []string{}, []rune{}, 0.0
	capacity := float64(width) * .84 / style.FontSize
	for _, r := range strings.ReplaceAll(text, "\r", "") {
		size := .6
		if r > 255 {
			size = 1
		}
		if r == '\n' || (units+size > capacity && len(line) > 0) {
			lines = append(lines, string(line))
			line, units = nil, 0
			if r == '\n' {
				continue
			}
		}
		if unicode.IsControl(r) {
			continue
		}
		line, units = append(line, r), units+size
	}
	lines = append(lines, string(line))
	if len(lines) > int(style.MaxLines) {
		return "", errors.New("字幕超出最大行数，请拆分长句、减小字号或增加行数后重试")
	}
	for i, line := range lines {
		// Escape braces as literals; break only backslash control sequences with
		// U+FEFF so user text cannot become ASS commands such as \N or \pos.
		lines[i] = escapeASSText(line)
	}
	return strings.Join(lines, "\\N"), nil
}

func escapeASSText(text string) string {
	text = strings.ReplaceAll(text, "\\", "\\\ufeff")
	text = strings.ReplaceAll(text, "{", "\\{")
	return strings.ReplaceAll(text, "}", "\\}")
}

type timedASSCue struct {
	edl.EdlSubtitle
	start, stop float64
}

func timedASSCues(doc edl.Edl) ([]timedASSCue, error) {
	clips := map[string]edl.EdlClip{}
	end := 0.0
	for _, track := range doc.Tracks {
		for _, c := range track.Clips {
			clips[c.Id] = c
			if track.Type == "video" {
				end = math.Max(end, millis(c.TimelineStart+c.TimelineDuration))
			}
		}
	}
	cues := make([]timedASSCue, 0, len(doc.Subtitles))
	for _, cue := range doc.Subtitles {
		start := 0.0
		if cue.ClipId != nil {
			clip, ok := clips[*cue.ClipId]
			if !ok {
				return nil, errors.New("字幕关联片段不存在")
			}
			start = millis(clip.TimelineStart + cue.OffsetTicks)
		} else if cue.AbsoluteStart != nil {
			start = millis(*cue.AbsoluteStart)
		}
		stop := math.Min(end, start+millis(cue.DurationTicks))
		if start >= stop || strings.TrimSpace(cue.Text) == "" {
			continue
		}
		cues = append(cues, timedASSCue{cue, start, stop})
	}
	return cues, nil
}

func assCaptionLayer(doc edl.Edl) int {
	if slices.ContainsFunc(doc.Subtitles, func(cue edl.EdlSubtitle) bool { return isTechFlow(cue.Style) }) {
		// Dialogue remains readable even when centered over a flow page.
		return 5
	}
	return 0
}

func subtitleASS(doc edl.Edl) (string, error) {
	cues, err := timedASSCues(doc)
	if err != nil {
		return "", err
	}
	return formatSubtitleASS(doc, cues, assCaptionLayer(doc))
}

func formatSubtitleASS(doc edl.Edl, cues []timedASSCue, captionLayer int) (string, error) {
	var head, events strings.Builder
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	fmt.Fprintf(&head, "[Script Info]\nScriptType: v4.00+\nPlayResX: %d\nPlayResY: %d\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n", w, h)
	for i, cue := range cues {
		start, stop := cue.start, cue.stop
		style := defaultCueStyle()
		if cue.Style != nil {
			style = *cue.Style
		}
		if err := validateCueStyle(style); err != nil {
			return "", err
		}
		text := cue.Text
		if !isTechFlow(&style) {
			var err error
			text, err = assText(cue.Text, w, style)
			if err != nil {
				return "", fmt.Errorf("字幕 %s：%w", cue.Id, err)
			}
		} else if !isFlowLine(text, 60) {
			return "", errors.New("科技流程图标题需为 1–60 个字符的单行文字")
		}
		if isVisualCue(&style) {
			fmt.Fprintf(&head, "Style: cue%d,%s,%s,%s,%s,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1\n",
				i, style.FontFamily, f(style.FontSize), assColor(style.Color), assColor(style.Color))
			if isTechFlow(&style) {
				appendTechFlowASS(&events, i, start, stop, w, h, style, text)
			} else {
				appendTechTitleASS(&events, i, start, stop, w, h, style, text)
			}
			continue
		}
		if style.Animation != nil {
			text = fmt.Sprintf(`{\fad(%d,0)}%s`, captionFadeInMS, text)
		}
		alignment := map[string]int{"bottom": 2, "top": 8, "center": 5}[style.Position]
		fmt.Fprintf(&head, "Style: cue%d,%s,%s,%s,%s,%s,%s,0,0,0,0,100,100,0,0,3,4,0,%d,%d,%d,%d,1\n", i, style.FontFamily, f(style.FontSize), assColor(style.Color), assColor(style.Color), assColor(style.Background), assColor(style.Background), alignment, w*8/100, w*8/100, h*8/100)
		fmt.Fprintf(&events, "Dialogue: %d,%s,%s,cue%d,,0,0,0,,%s\n", captionLayer, assStamp(start), assStamp(stop), i, text)
	}
	return head.String() + "\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" + events.String(), nil
}

func exportSubtitleCues(doc edl.Edl) []edl.EdlSubtitle {
	if doc.Render.SubtitleMode != nil && *doc.Render.SubtitleMode == "burn-in" {
		return doc.Subtitles
	}
	var titles []edl.EdlSubtitle
	for _, cue := range doc.Subtitles {
		if isVisualCue(cue.Style) {
			titles = append(titles, cue)
		}
	}
	return titles
}

func subtitleFilter(doc edl.Edl, directory string) (string, error) {
	doc.Subtitles = exportSubtitleCues(doc)
	if len(doc.Subtitles) == 0 && (doc.Render.SubtitleMode == nil || *doc.Render.SubtitleMode != "burn-in") {
		return "", nil
	}
	text, err := subtitleASS(doc)
	if err != nil {
		return "", err
	}
	return writeASSFilter(text, directory)
}

func writeASSFilter(text, directory string) (string, error) {
	file := filepath.Join(directory, "captions.ass")
	if err := os.WriteFile(file, []byte(text), 0600); err != nil {
		return "", err
	}
	// Escaping both the filter-value and filter-graph layers keeps local paths
	// containing quotes, commas, colons or backslashes out of filter syntax.
	escape := func(value string) string {
		return strings.NewReplacer("\\", "\\\\", "'", "\\'", ":", "\\:", ",", "\\,", "[", "\\[", "]", "\\]", ";", "\\;").Replace(value)
	}
	return "ass=" + escape(escape(file)), nil
}

type RenderPreviewRequest struct {
	EDL    json.RawMessage `json:"edl"`
	Assets []Asset         `json:"assets"`
	AtMS   float64         `json:"atMs"`
	Mode   string          `json:"mode,omitempty"`
}
type RenderPreview struct {
	Image    string   `json:"image"`
	AtMS     float64  `json:"atMs"`
	Width    int64    `json:"width"`
	Height   int64    `json:"height"`
	Empty    bool     `json:"empty"`
	Captions []string `json:"captions"`
}

func (s *Renderer) Preview(ctx context.Context, request RenderPreviewRequest) (RenderPreview, error) {
	if request.Mode != "" && request.Mode != "operation" {
		return RenderPreview{}, errors.New("不支持的预览模式")
	}
	operation := request.Mode == "operation"
	p, doc, err := s.resolveSnapshot(RenderRequest{EDL: request.EDL, Assets: request.Assets}, !operation)
	if err != nil {
		return RenderPreview{}, err
	}
	if math.IsNaN(request.AtMS) || math.IsInf(request.AtMS, 0) || request.AtMS < 0 || (!operation && request.AtMS >= duration(p)) {
		return RenderPreview{}, errors.New("预览时间超出时间线范围")
	}
	temp, err := os.MkdirTemp(p.Directory, ".render-preview-")
	if err != nil {
		return RenderPreview{}, err
	}
	defer os.RemoveAll(temp)
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	if operation {
		switch p.Aspect {
		case "9:16":
			w, h = 540, 960
		case "1:1":
			w, h = 720, 720
		default:
			w, h = 960, 540
		}
	}
	if hasVideoLayout(p) {
		return s.previewLayers(ctx, p, doc, request, temp, w, h)
	}
	args := []string{"-hide_banner", "-loglevel", "error"}
	filter := coverVideoFilter(w, h, .5, .5)
	found := false
	for _, c := range p.Clips {
		if c.Track != "video" || request.AtMS < c.TimelineInMS || request.AtMS >= c.TimelineInMS+c.Duration() {
			continue
		}
		for _, a := range p.Assets {
			if a.ID == c.AssetID {
				if a.Kind != "image" {
					args = append(args, "-ss", f((c.SourceInMS+request.AtMS-c.TimelineInMS)/1000))
				}
				args = append(args, "-i", a.Path)
				found = true
				filter = coverVideoFilter(w, h, c.CropX, c.CropY)
				if c.TransitionIn != nil {
					gain := math.Min(1, (request.AtMS-c.TimelineInMS)/c.TransitionIn.DurationMS)
					filter += fmt.Sprintf(",lutrgb=r=val*%s:g=val*%s:b=val*%s", f(gain), f(gain), f(gain))
				}
			}
		}
		break
	}
	if !found {
		args = append(args, "-f", "lavfi", "-i", fmt.Sprintf("color=c=black:s=%dx%d:r=1", w, h))
	}
	// Operation comparisons keep editable caption text as separate metadata;
	// export previews burn the exact full-resolution ASS selected for export.
	if operation {
		doc.Render.SubtitleMode = nil
	}
	subtitles, err := subtitleFilter(doc, temp)
	if err != nil {
		return RenderPreview{}, err
	}
	if subtitles != "" {
		filter += ",setpts=PTS-STARTPTS+" + f(request.AtMS/1000) + "/TB," + subtitles
	}
	codec, mime := "png", "image/png"
	if operation {
		codec, mime = "mjpeg", "image/jpeg"
	}
	args = append(args, "-vf", filter, "-frames:v", "1", "-an", "-c:v", codec, "-f", "image2pipe", "pipe:1")
	data, err := run(ctx, "ffmpeg", args...)
	if err != nil {
		return RenderPreview{}, err
	}
	captions := []string{}
	for _, cue := range p.Cues {
		start, ok := cueStart(p, cue)
		if ok && request.AtMS >= start && request.AtMS < start+cue.DurationMS && !visualProjectCue(cue) {
			captions = append(captions, cue.Text)
		}
	}
	return RenderPreview{Image: "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data), AtMS: request.AtMS, Width: w, Height: h, Empty: !found, Captions: captions}, nil
}

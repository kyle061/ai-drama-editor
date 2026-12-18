package editor

import (
	"auto-studio/backend/internal/edl"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"unicode"
	"unicode/utf8"
)

const TechFlowAnimation = "tech-flow"
const TechFlowPageSize = 5

func isTechFlow(style *edl.EdlCueStyle) bool {
	return style != nil && style.Animation != nil && *style.Animation == TechFlowAnimation
}

func isVisualCue(style *edl.EdlCueStyle) bool { return isTechTitle(style) || isTechFlow(style) }

func isFlowLine(text string, limit int) bool {
	return strings.TrimSpace(text) != "" && utf8.RuneCountInString(text) <= limit &&
		!strings.ContainsFunc(text, func(r rune) bool {
			return unicode.IsControl(r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r)
		})
}

func visualProjectCue(cue Cue) bool {
	var style edl.EdlCueStyle
	return len(cue.Style) > 0 && json.Unmarshal(cue.Style, &style) == nil && isVisualCue(&style)
}

func validateTechFlow(style edl.EdlCueStyle) error {
	flow := style.TechFlow
	if !isTechFlow(&style) {
		if flow != nil {
			return errors.New("流程图属性需要配合科技流程图动效")
		}
		return nil
	}
	if flow == nil || style.Position != "top" || flow.FirstStep < 1 || flow.FirstStep > 21-int64(len(flow.Nodes)) ||
		len(flow.Nodes) < 1 || len(flow.Nodes) > TechFlowPageSize || len(flow.AccentColor) != 7 || !subtitleColor.MatchString(flow.AccentColor) ||
		!(flow.StrokeWidth >= 1.5 && flow.StrokeWidth <= 6) || !(flow.Speed >= .5 && flow.Speed <= 2.5) {
		return errors.New("科技流程图需要有效的顶部位置、节点、颜色、线宽和速度")
	}
	for _, node := range flow.Nodes {
		if !isFlowLine(node, 28) {
			return errors.New("流程图节点需为 1–28 个字符的单行文字")
		}
	}
	return nil
}

type ArticleFlowPage struct {
	ClipID    string
	FirstStep int64
	Nodes     []string
}

func PrepareArticleTechFlow(p Project, heading string, pages []ArticleFlowPage) (CommandResult, error) {
	commands := make([]Command, 0, len(pages))
	for _, page := range pages {
		var clip Clip
		for _, c := range p.Clips {
			if c.ID == page.ClipID && c.Track == "video" && c.VideoLayer == 0 {
				clip = c
				break
			}
		}
		if clip.ID == "" || clip.Duration() < 100 {
			return CommandResult{}, errors.New("流程图需要至少 100 毫秒的主画面片段")
		}
		animation := TechFlowAnimation
		style := defaultCueStyle()
		style.Animation, style.Position, style.MaxLines = &animation, "top", 2
		style.Background, style.Color, style.FontSize = "#0d1928e6", "#e9fffa", 48
		style.TechFlow = &edl.EdlTechFlow{Nodes: page.Nodes, FirstStep: page.FirstStep, AccentColor: "#79f2ce", StrokeWidth: 3, Speed: 1}
		data, err := json.Marshal(style)
		if err != nil {
			return CommandResult{}, err
		}
		cue := Cue{
			ID: id("cue"), GroupID: id("group"), Language: p.SourceLanguage, Role: "source",
			Text: heading, ClipID: clip.ID, DurationMS: math.Min(3600, clip.Duration()),
			Origin: "auto", Quality: "source", Style: data,
		}
		commands = append(commands, Command{Type: "addCue", Cue: &cue})
	}
	return ApplyCommands(p, commands)
}

// Geometry and node activation match TechFlowOverlay.tsx. One ASS event per
// drawing or text layer keeps the export cost independent of the frame count.
func appendTechFlowASS(events *strings.Builder, index int, start, stop float64, w, h int64, style edl.EdlCueStyle, text string) {
	flow := style.TechFlow
	x := func(percent float64) int64 { return int64(math.Round(float64(w) * percent / 100)) }
	y := func(percent float64) int64 { return int64(math.Round(float64(h) * percent / 100)) }
	duration := stop - start
	fade := fmt.Sprintf(`\fad(%d,%d)`, int(math.Round(math.Min(180, duration/4))), int(math.Round(math.Min(140, duration/4))))
	write := func(layer int, tags, content string) {
		fmt.Fprintf(events, "Dialogue: %d,%s,%s,cue%d,,0,0,0,,{%s}%s\n", layer, assStamp(start), assStamp(stop), index, tags+fade, content)
	}
	shape := func(layer int, color, path, animation string) {
		c := assColor(color)
		write(layer, fmt.Sprintf(`\an7\pos(0,0)\bord0\shad0\1c&H%s&\1a&H%s&%s\p1`, c[4:], c[2:4], animation), path)
	}
	rect := func(left, top, width, height int64) string {
		return fmt.Sprintf("m %d %d l %d %d %d %d %d %d ", left, top, left+width, top, left+width, top+height, left, top+height)
	}
	accent := flow.AccentColor
	stroke := max(1, int64(math.Round(flow.StrokeWidth*float64(min(w, h))/1080)))
	shape(1, style.Background, rect(x(8), y(8), x(84), y(68)), "")
	frame := rect(x(8), y(8), x(84), stroke) + rect(x(8), y(76)-stroke, x(84), stroke)
	for _, side := range []int64{x(8), x(92) - stroke} {
		frame += rect(side, y(8), stroke, y(5)) + rect(side, y(71), stroke, y(5))
	}
	shape(2, accent+"88", frame, "")
	headingFont := math.Min(math.Min(style.FontSize, float64(h)*.07), float64(w)*.80/flowTextWidth(text))
	write(4, fmt.Sprintf(`\an5\pos(%d,%d)\bord0\shad0\fs%.2f`, x(50), y(16), headingFont), escapeASSText(text))
	slot := 48.0 / float64(len(flow.Nodes))
	span := math.Min(.82, .75/flow.Speed) * duration
	for i, title := range flow.Nodes {
		top := 23 + float64(i)*slot
		center := top + slot/2
		active := int(math.Round(span * (float64(i) + .25) / float64(len(flow.Nodes))))
		full := max(active+1, active+int(math.Round(math.Min(190, duration/8))))
		appear := fmt.Sprintf(`\t(%d,%d,\1a&H00&)`, active, full)
		shape(2, accent+"24", rect(x(22), y(top+1), x(65), y(slot-2)), "")
		shape(3, accent+"55", rect(x(22), y(top+1), stroke, y(slot-2)), appear)
		shape(3, accent+"66", rect(x(15)-stroke*2, y(center)-stroke*2, stroke*4, stroke*4), appear)
		if i+1 < len(flow.Nodes) {
			rail := flowCircuitPath(x, y, center, slot, stroke)
			shape(2, accent+"33", rail, "")
			shape(3, accent+"00", rail, appear)
		}
		prefix := fmt.Sprintf(`\an4\bord0\shad0\1a&H89&%s`, appear)
		write(4, fmt.Sprintf(`%s\pos(%d,%d)\fs%.2f`, prefix, x(25), y(center), flowNodeFont(w, h, "00")), fmt.Sprintf("%02d", flow.FirstStep+int64(i)))
		write(4, fmt.Sprintf(`%s\pos(%d,%d)\fs%.2f`, prefix, x(33), y(center), flowNodeFont(w, h, title)), escapeASSText(title))
	}
}

func flowNodeFont(w, h int64, text string) float64 {
	return math.Min(math.Min(float64(w)*.031, float64(h)*.043), float64(w)*.50/flowTextWidth(text))
}

func flowTextWidth(text string) float64 {
	size := 0.0
	for _, r := range text {
		switch {
		case r > 255:
			size += 1.15
		case strings.ContainsRune("MWmw@%&", r) || r >= 'A' && r <= 'Z':
			size += 1.1
		default:
			size += .75
		}
	}
	return math.Max(size, 1)
}

func flowCircuitPath(x, y func(float64) int64, start, span float64, stroke int64) string {
	// Same circuit elbows as Motion Studio.
	x1, x2 := x(15), x(18)
	p0, p1, p2 := y(start), y(start+span*.22), y(start+span*.38)
	p3, p4, p5 := y(start+span*.62), y(start+span*.78), y(start+span)
	return fmt.Sprintf("m %d %d l %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d",
		x1, p0, x1, p1, x2, p2, x2, p3, x1, p4, x1, p5,
		x1+stroke, p5, x1+stroke, p4, x2+stroke, p3, x2+stroke, p2, x1+stroke, p1, x1+stroke, p0)
}

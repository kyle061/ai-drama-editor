package editor

import (
	"auto-studio/backend/internal/edl"
	"fmt"
	"math"
	"strings"
)

const TechTitleAnimation = "tech-line"

func isTechTitle(style *edl.EdlCueStyle) bool {
	return style != nil && style.Animation != nil && *style.Animation == TechTitleAnimation
}

// The preview in TechTitleOverlay.tsx uses the same viewport percentages,
// bounded fades and scan duration. Drawing stays on the picture's clock.
func appendTechTitleASS(events *strings.Builder, index int, start, stop float64, w, h int64, style edl.EdlCueStyle, text string) {
	x := func(percent float64) int64 { return int64(math.Round(float64(w) * percent / 100)) }
	y := func(percent float64) int64 { return int64(math.Round(float64(h) * percent / 100)) }
	t := max(2, min(w, h)/360)
	duration := stop - start
	fade := fmt.Sprintf(`\fad(%d,%d)`, int(math.Round(math.Min(180, duration/4))), int(math.Round(math.Min(140, duration/4))))
	write := func(layer int, tags, content string) {
		fmt.Fprintf(events, "Dialogue: %d,%s,%s,cue%d,,0,0,0,,{%s}%s\n", layer, assStamp(start), assStamp(stop), index, tags+fade, content)
	}
	shape := func(layer int, position, color, path string) {
		ass := assColor(color)
		write(layer, fmt.Sprintf(`\an7%s\bord0\shad0\1c&H%s&\1a&H%s&\p1`, position, ass[4:], ass[2:4]), path)
	}
	rect := func(left, top, width, height int64) string {
		return fmt.Sprintf("m %d %d l %d %d %d %d %d %d ", left, top, left+width, top, left+width, top+height, left, top+height)
	}
	const fixed = `\pos(0,0)`
	left, right, top, bottom := x(8), x(92), y(8), y(28)
	shape(1, fixed, style.Background, rect(left, top, right-left, bottom-top))
	border := rect(left, top, right-left, t) + rect(left, bottom-t, right-left, t)
	shape(2, fixed, "#79F2CE55", border)
	var corners strings.Builder
	for _, cx := range []int64{left, right - x(3)} {
		corners.WriteString(rect(cx, top, x(3), t))
		corners.WriteString(rect(cx, bottom-t, x(3), t))
	}
	for _, cx := range []int64{left, right - t} {
		corners.WriteString(rect(cx, top, t, y(3)))
		corners.WriteString(rect(cx, bottom-y(3), t, y(3)))
	}
	// Short circuit rail with two elbows below the title.
	rail := fmt.Sprintf("m %d %d l %d %d %d %d %d %d %d %d %d %d %d %d %d %d",
		x(13), y(24), x(20), y(24), x(21), y(25), x(29), y(25),
		x(29), y(25)+t, x(21)-t, y(25)+t, x(20)-t, y(24)+t, x(13), y(24)+t)
	shape(2, fixed, "#79F2CE", corners.String()+rail)
	scan := fmt.Sprintf(`\move(%d,%d,%d,%d,0,%d)`, left+x(3), top, right-x(8), top, int(math.Round(math.Min(700, duration))))
	shape(3, scan, "#D8FFF2", rect(0, 0, x(5), t))
	write(4, fmt.Sprintf(`\an5\pos(%d,%d)\bord0\shad0`, x(50), y(17)), text)
}

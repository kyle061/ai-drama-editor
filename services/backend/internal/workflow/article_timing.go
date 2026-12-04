package workflow

import (
	"auto-studio/backend/internal/editor"
	"math"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

const minimumAssemblyShotMS = 100

// Ignore differences introduced by ASR in punctuation, spacing and case.
func spokenText(text string) string {
	var normalized strings.Builder
	for _, r := range norm.NFKC.String(text) {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsMark(r) {
			normalized.WriteRune(unicode.ToLower(r))
		}
	}
	return normalized.String()
}

func alignArticleShots(shots []AssemblyShot, segments []editor.TranscriptSegment, duration int64, receiptSHA string) ([]AssemblyShot, editor.ArticleVoiceTiming) {
	timing := editor.ArticleVoiceTiming{
		CutCount: max(0, len(shots)-1), TranscriptSHA256: receiptSHA, Anchors: []editor.ArticleVoiceAnchor{},
	}
	if len(shots) <= 1 {
		return shots, timing
	}

	// An anchor needs a source timestamp at the exact passage boundary. A
	// subtitle segment spanning two passages cannot anchor the interior cut.
	var narration strings.Builder
	boundaries := make(map[int]int, len(shots)-1)
	for i, shot := range shots {
		text := spokenText(shot.Narration)
		if text == "" {
			timing.Fallback = "transcript-mismatch"
			return shots, timing
		}
		if i > 0 {
			boundaries[narration.Len()] = i
		}
		narration.WriteString(text)
	}

	type cut struct {
		shot int
		at   int64
	}
	cuts := []cut{{}}
	anchors := make([]editor.ArticleVoiceAnchor, 0, len(shots)-1)
	expected := narration.String()
	remaining := expected
	lastStart, lastEnd := -1.0, 0.0
	for i, segment := range segments {
		if !(segment.StartMS >= lastStart && segment.EndMS > segment.StartMS && segment.StartMS >= 0 && segment.EndMS <= float64(duration)+1) {
			timing.Fallback = "invalid-timestamps"
			return shots, timing
		}
		text := spokenText(segment.Text)
		if !strings.HasPrefix(remaining, text) {
			timing.Fallback = "transcript-mismatch"
			return shots, timing
		}
		if shot, found := boundaries[len(expected)-len(remaining)]; text != "" && found && segment.StartMS >= lastEnd {
			at := int64(math.Round(segment.StartMS))
			cuts = append(cuts, cut{shot: shot, at: at})
			anchors = append(anchors, editor.ArticleVoiceAnchor{
				SegmentID: shots[shot].SegmentID, ShotNumber: shot + 1, AtMS: at, TranscriptSegment: i + 1,
			})
		}
		remaining = remaining[len(text):]
		lastStart, lastEnd = segment.StartMS, math.Max(lastEnd, segment.EndMS)
	}
	if remaining != "" {
		timing.Fallback = "transcript-mismatch"
		return shots, timing
	}
	if len(anchors) == 0 {
		timing.Fallback = "no-segment-boundary"
		return shots, timing
	}

	// Keep the original planned proportions between observed cuts. Work on a
	// copy so an infeasible cut cannot partially retime the automatic edit.
	cuts = append(cuts, cut{shot: len(shots), at: duration})
	aligned := slices.Clone(shots)
	for i := 1; i < len(cuts); i++ {
		before, after := cuts[i-1], cuts[i]
		group := aligned[before.shot:after.shot]
		span := after.at - before.at
		planned := int64(0)
		for _, shot := range group {
			planned += shot.DurationMS
		}
		scaleAssemblyShots(group, span, planned)
		for _, shot := range group {
			if shot.DurationMS < minimumAssemblyShotMS {
				timing.Fallback = "insufficient-shot-duration"
				return shots, timing
			}
		}
	}
	timing.Anchors = anchors
	return aligned, timing
}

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

type articleWordBoundary struct {
	offset      int
	start       float64
	previousEnd float64
	index       int
}

func verifiedArticleWords(segment editor.TranscriptSegment, expected string) []articleWordBoundary {
	if len(segment.Words) == 0 {
		return nil
	}
	var joined strings.Builder
	var result []articleWordBoundary
	last := segment.StartMS
	for i, word := range segment.Words {
		if !(word.StartMS >= last && word.EndMS > word.StartMS && word.EndMS <= segment.EndMS) {
			return nil
		}
		if text := spokenText(word.Text); text != "" {
			result = append(result, articleWordBoundary{
				offset: joined.Len(), start: word.StartMS, previousEnd: last, index: i + 1,
			})
			joined.WriteString(text)
		}
		last = word.EndMS
	}
	if joined.String() != expected {
		return nil
	}
	return result
}

func alignArticleShots(shots []AssemblyShot, segments []editor.TranscriptSegment, duration int64, receiptSHA string) ([]AssemblyShot, editor.ArticleVoiceTiming) {
	timing := editor.ArticleVoiceTiming{
		CutCount: max(0, len(shots)-1), TranscriptSHA256: receiptSHA, Anchors: []editor.ArticleVoiceAnchor{},
	}
	if len(shots) <= 1 {
		return shots, timing
	}

	// Anchor only exact matches at a subtitle boundary or inside a fully
	// verified sequence of word timestamps.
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
		offset := len(expected) - len(remaining)
		add := func(shot int, start float64, word int) {
			at := int64(math.Round(start))
			cuts = append(cuts, cut{shot: shot, at: at})
			anchors = append(anchors, editor.ArticleVoiceAnchor{
				SegmentID: shots[shot].SegmentID, ShotNumber: shot + 1, AtMS: at,
				TranscriptSegment: i + 1, TranscriptWord: word,
			})
		}
		if shot, found := boundaries[offset]; text != "" && found && segment.StartMS >= lastEnd {
			add(shot, segment.StartMS, 0)
		}
		for _, word := range verifiedArticleWords(segment, text) {
			if shot, found := boundaries[offset+word.offset]; found && word.offset > 0 && word.start >= lastEnd {
				add(shot, word.start, word.index)
			}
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

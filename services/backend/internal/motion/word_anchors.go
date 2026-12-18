package motion

import (
	"math"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

type wordAnchor struct {
	Phrase    string  `json:"phrase"`
	CueID     string  `json:"cueId,omitempty"`
	OffsetSec float64 `json:"offsetSec"`
}

type anchorWord struct {
	Text  string  `json:"text"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type anchorCue struct {
	ID    string       `json:"id"`
	Text  string       `json:"text"`
	Start float64      `json:"start"`
	End   float64      `json:"end"`
	Words []anchorWord `json:"words,omitempty"`
}

type anchorClip struct {
	ID     string      `json:"id"`
	Start  float64     `json:"start"`
	End    float64     `json:"end"`
	HasSFX bool        `json:"hasSfx"`
	Anchor *wordAnchor `json:"wordAnchor,omitempty"`
}

type WordAnchorInput struct {
	Clips        []anchorClip `json:"clips"`
	Cues         []anchorCue  `json:"cues"`
	MotionLocked bool         `json:"motionLocked"`
	AudioLocked  bool         `json:"audioLocked"`
}

type WordAnchorResolution struct {
	ClipID string  `json:"clipId"`
	CueID  string  `json:"cueId,omitempty"`
	Start  float64 `json:"start"`
	End    float64 `json:"end"`
	Status string  `json:"status"`
}

func normalizedWords(text string) string {
	var out strings.Builder
	for _, r := range norm.NFKC.String(text) {
		if !unicode.IsSpace(r) && !unicode.IsPunct(r) {
			out.WriteRune(unicode.ToLower(r))
		}
	}
	return out.String()
}

type anchorCueText struct {
	cue  anchorCue
	text string
}

func wordTimestamp(cue anchorCueText, at int) (float64, bool) {
	var words strings.Builder
	found := false
	start := 0.0
	previous := cue.cue.Start
	for _, word := range cue.cue.Words {
		text := normalizedWords(word.Text)
		if text == "" {
			continue
		}
		if word.Start < previous-0.001 || word.End <= word.Start || word.End > cue.cue.End+0.001 {
			return 0, false
		}
		if words.Len() <= at && at < words.Len()+len(text) {
			start, found = word.Start, true
		}
		words.WriteString(text)
		previous = word.Start
	}
	return start, found && strings.HasPrefix(cue.text, words.String())
}

func resolveAnchor(clip anchorClip, cues []anchorCueText, byID map[string]anchorCueText) WordAnchorResolution {
	anchor := clip.Anchor
	result := WordAnchorResolution{ClipID: clip.ID, CueID: anchor.CueID, Start: clip.Start, End: clip.End, Status: "missing"}
	phrase := normalizedWords(anchor.Phrase)
	if phrase == "" {
		return result
	}
	if anchor.CueID != "" {
		cue, ok := byID[anchor.CueID]
		if !ok {
			return result
		}
		cues = []anchorCueText{cue}
	}
	var matched anchorCueText
	position := -1
	for _, cue := range cues {
		at := strings.Index(cue.text, phrase)
		if at < 0 {
			continue
		}
		if position >= 0 || strings.LastIndex(cue.text, phrase) != at {
			result.Status = "ambiguous"
			return result
		}
		position, matched = at, cue
	}
	if position < 0 {
		return result
	}
	result.CueID = matched.cue.ID
	start, timed := wordTimestamp(matched, position)
	result.Status = "word"
	if !timed {
		result.Status = "cue"
		ratio := float64(utf8.RuneCountInString(matched.text[:position])) / float64(utf8.RuneCountInString(matched.text))
		start = matched.cue.Start + ratio*(matched.cue.End-matched.cue.Start)
	}
	result.Start = math.Round(math.Max(0, start+anchor.OffsetSec)*1000) / 1000
	result.End = result.Start + (clip.End - clip.Start)
	return result
}

// ResolveWordAnchors proposes derived positions on the existing motion track.
// Invalid, ambiguous and blocked bindings retain their existing positions.
func ResolveWordAnchors(input WordAnchorInput) []WordAnchorResolution {
	cues := make([]anchorCueText, 0, len(input.Cues))
	byID := make(map[string]anchorCueText, len(input.Cues))
	for _, cue := range input.Cues {
		if cue.ID == "" || cue.End <= cue.Start || cue.Start < 0 {
			continue
		}
		item := anchorCueText{cue: cue, text: normalizedWords(cue.Text)}
		cues = append(cues, item)
		byID[cue.ID] = item
	}

	results := []WordAnchorResolution{}
	type placement struct {
		start, end float64
		changed    bool
	}
	placements := make([]placement, 0, len(input.Clips))
	original := make(map[string]anchorClip, len(input.Clips))
	for _, clip := range input.Clips {
		place := placement{start: clip.Start, end: clip.End}
		if clip.Anchor != nil {
			resolved := resolveAnchor(clip, cues, byID)
			place.changed = math.Abs(resolved.Start-clip.Start) > 0.000001
			if place.changed && (input.MotionLocked || input.AudioLocked && clip.HasSFX) {
				resolved.Status = "locked"
				resolved.Start, resolved.End = clip.Start, clip.End
				place.changed = false
			}
			place.start, place.end = resolved.Start, resolved.End
			results = append(results, resolved)
			original[clip.ID] = clip
		}
		placements = append(placements, place)
	}
	sort.Slice(placements, func(i, j int) bool { return placements[i].start < placements[j].start })
	changedEnd, end := 0.0, 0.0
	for _, place := range placements {
		if place.changed && place.start < end-.001 || place.start < changedEnd-.001 {
			// Moving a subset after a conflict may create a new collision with
			// a clip restored to its old position, so keep this set together.
			for i := range results {
				r := &results[i]
				clip := original[r.ClipID]
				if math.Abs(clip.Start-r.Start) > 0.000001 {
					r.Start, r.End, r.Status = clip.Start, clip.End, "overlap"
				}
			}
			break
		}
		if place.changed {
			changedEnd = math.Max(changedEnd, place.end)
		}
		end = math.Max(end, place.end)
	}
	return results
}

package motion

import (
	"sort"
	"strings"
	"unicode/utf16"
)

type RetakeCaption struct {
	PauseRange
	ID        string `json:"id"`
	Text      string `json:"text"`
	Temporary bool   `json:"temporary,omitempty"`
}

type RetakeEvidence struct {
	CueID     string  `json:"cueId,omitempty"`
	Text      string  `json:"text"`
	KeepCueID string  `json:"keepCueId,omitempty"`
	KeepText  string  `json:"keepText"`
	KeepStart float64 `json:"keepStart"`
	KeepEnd   float64 `json:"keepEnd"`
}

func (cue RetakeCaption) savedID() string {
	if cue.Temporary {
		return ""
	}
	return cue.ID
}

func nearbyRetake(earlier, later RetakeCaption) bool {
	gap := later.Start - earlier.End
	if gap < 0 || gap > 2 {
		return false
	}
	a, b := []rune(normalizedWords(earlier.Text)), []rune(normalizedWords(later.Text))
	if min(len(a), len(b)) < 8 || max(len(a), len(b)) > 160 {
		return false
	}
	limit := min(3, max(1, min(len(a), len(b))/6))
	if max(len(a), len(b))-min(len(a), len(b)) > limit {
		return false
	}
	row := make([]int, len(b)+1)
	for j := range row {
		row[j] = j
	}
	for i, letter := range a {
		diagonal := row[0]
		row[0] = i + 1
		for j, other := range b {
			cost := 0
			if letter != other {
				cost = 1
			}
			above := row[j+1]
			row[j+1] = min(row[j]+1, above+1, diagonal+cost)
			diagonal = above
		}
	}
	return row[len(b)] <= limit
}

func retakeCuts(clip PauseClip, req PauseRequest) ([]PauseCut, []KeptPause) {
	within := PauseRange{Start: max(clip.Start, req.Scope.Start), End: min(clip.End, req.Scope.End)}
	captions := make([]RetakeCaption, 0)
	for _, caption := range req.RetakeCaptions {
		if caption.PauseRange.valid() && caption.Start >= within.Start && caption.End <= within.End &&
			caption.ID != "" && strings.TrimSpace(caption.Text) != "" && len(utf16.Encode([]rune(caption.Text))) <= 200 {
			captions = append(captions, caption)
		}
	}
	sort.SliceStable(captions, func(i, j int) bool { return captions[i].Start < captions[j].Start })
	var cuts []PauseCut
	var kept []KeptPause
	for first := 0; first+1 < len(captions); {
		last := first
		for last+1 < len(captions) && nearbyRetake(captions[last], captions[last+1]) {
			last++
		}
		final := captions[last]
		for _, cue := range captions[first:last] {
			candidate := PauseCut{PauseRange: cue.PauseRange, ClipID: clip.ID, Retake: &RetakeEvidence{
				CueID: cue.savedID(), Text: cue.Text, KeepCueID: final.savedID(), KeepText: final.Text,
				KeepStart: final.Start, KeepEnd: final.End,
			}}
			reason := ""
			for _, item := range req.Protected {
				if candidate.overlaps(item.PauseRange) && !(item.Kind == "caption" && item.ID == cue.ID &&
					item.PauseRange == cue.PauseRange) {
					reason = pauseProtectionReason(item.Kind)
					break
				}
			}
			if reason != "" {
				kept = append(kept, KeptPause{PauseCut: candidate, Reason: reason})
			} else {
				cuts = append(cuts, candidate)
			}
		}
		first = last + 1
	}
	return cuts, kept
}

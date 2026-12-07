package workflow

import (
	"auto-studio/backend/internal/editor"
	"reflect"
	"testing"
)

func TestArticleTimingUsesVerifiedNarrationStarts(t *testing.T) {
	shots := []AssemblyShot{
		{SegmentID: "first", Narration: "ＡＩ 调整。", DurationMS: 2000},
		{SegmentID: "second", Narration: "A red card.", DurationMS: 2000},
		{SegmentID: "third", Narration: "最后一幕。", DurationMS: 4000},
	}
	segments := []editor.TranscriptSegment{
		{StartMS: 200, EndMS: 620, Text: "ai 调整"},
		{StartMS: 800, EndMS: 1500, Text: "A RED"},
		{StartMS: 1600, EndMS: 1950, Text: "card"},
		{StartMS: 3650, EndMS: 5300, Text: "最后一幕！"},
	}
	got, timing := alignArticleShots(shots, segments, 5400, "saved-transcript")
	wantAnchors := []editor.ArticleVoiceAnchor{
		{SegmentID: "second", ShotNumber: 2, AtMS: 800, TranscriptSegment: 2},
		{SegmentID: "third", ShotNumber: 3, AtMS: 3650, TranscriptSegment: 4},
	}
	if timing.CutCount != 2 || timing.Fallback != "" || timing.TranscriptSHA256 != "saved-transcript" || !reflect.DeepEqual(timing.Anchors, wantAnchors) {
		t.Fatal("unexpected timing evidence", timing)
	}
	wantDurations := []int64{800, 2850, 1750}
	for i, shot := range got {
		if shot.DurationMS != wantDurations[i] || shot.SegmentID != shots[i].SegmentID {
			t.Fatal("shot timing disagrees with saved voice", shot)
		}
	}
	if shots[0].DurationMS != 2000 || shots[2].DurationMS != 4000 {
		t.Fatal("changed source storyboard")
	}
}

func TestArticleTimingSeparatesUnverifiedFromObservedCuts(t *testing.T) {
	shots := []AssemblyShot{
		{SegmentID: "first", Narration: "First.", DurationMS: 1000},
		{SegmentID: "second", Narration: "Second.", DurationMS: 2000},
		{SegmentID: "third", Narration: "Third.", DurationMS: 3000},
	}
	for _, tc := range []struct {
		name     string
		segments []editor.TranscriptSegment
		reason   string
	}{
		{
			name: "spanning caption",
			segments: []editor.TranscriptSegment{
				{StartMS: 100, EndMS: 2200, Text: "First. Second."},
				{StartMS: 3600, EndMS: 4500, Text: "Third."},
			},
		},
		{
			name: "spanning all captions",
			segments: []editor.TranscriptSegment{
				{StartMS: 100, EndMS: 4500, Text: "First. Second. Third."},
			},
			reason: "no-segment-boundary",
		},
		{
			name: "mixed transcript",
			segments: []editor.TranscriptSegment{
				{StartMS: 100, EndMS: 600, Text: "First"},
				{StartMS: 1000, EndMS: 1900, Text: "Second"},
				{StartMS: 3000, EndMS: 3500, Text: "Changed"},
			},
			reason: "transcript-mismatch",
		},
		{
			name: "unordered segments",
			segments: []editor.TranscriptSegment{
				{StartMS: 700, EndMS: 900, Text: "First"},
				{StartMS: 400, EndMS: 600, Text: "Second"},
				{StartMS: 3000, EndMS: 3500, Text: "Third"},
			},
			reason: "invalid-timestamps",
		},
		{
			name: "cut too early",
			segments: []editor.TranscriptSegment{
				{StartMS: 1, EndMS: 44, Text: "First"},
				{StartMS: 54, EndMS: 1800, Text: "Second"},
				{StartMS: 3000, EndMS: 3500, Text: "Third"},
			},
			reason: "insufficient-shot-duration",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, timing := alignArticleShots(shots, tc.segments, 6000, "saved")
			if timing.Fallback != tc.reason || timing.CutCount != 2 {
				t.Fatal("incorrect alignment fallback", timing)
			}
			if tc.reason != "" {
				if len(timing.Anchors) != 0 || !reflect.DeepEqual(got, shots) {
					t.Fatal("partially applied unverifiable cuts", got, timing)
				}
				return
			}
			if len(timing.Anchors) != 1 || timing.Anchors[0].ShotNumber != 3 ||
				got[0].DurationMS != 1200 || got[1].DurationMS != 2400 || got[2].DurationMS != 2400 {
				t.Fatal("unobserved boundary changed or counted as measured", got, timing)
			}
		})
	}
}

func TestArticleTimingUsesVerifiedInteriorWordStarts(t *testing.T) {
	shots := []AssemblyShot{
		{SegmentID: "first", Narration: "第一点。", DurationMS: 2000},
		{SegmentID: "second", Narration: "第二点。", DurationMS: 2000},
		{SegmentID: "third", Narration: "第三点。", DurationMS: 2000},
	}
	segments := []editor.TranscriptSegment{{
		StartMS: 180, EndMS: 5800, Text: "第一点 第二点 第三点",
		Words: []editor.TranscriptWord{
			{StartMS: 220, EndMS: 1500, Text: "第一点"},
			{StartMS: 1820, EndMS: 3740, Text: "第二点"},
			{StartMS: 4200, EndMS: 5760, Text: "第三点"},
		},
	}}
	aligned, timing := alignArticleShots(shots, segments, 6000, "original-receipt")
	want := []editor.ArticleVoiceAnchor{
		{SegmentID: "second", ShotNumber: 2, AtMS: 1820, TranscriptSegment: 1, TranscriptWord: 2},
		{SegmentID: "third", ShotNumber: 3, AtMS: 4200, TranscriptSegment: 1, TranscriptWord: 3},
	}
	if !reflect.DeepEqual(timing.Anchors, want) || aligned[0].DurationMS != 1820 ||
		aligned[1].DurationMS != 2380 || aligned[2].DurationMS != 1800 {
		t.Fatal("recorded word starts were not used", timing, aligned)
	}

	segments[0].Words[1].Text = "不匹配"
	unaligned, fallback := alignArticleShots(shots, segments, 6000, "other-receipt")
	if len(fallback.Anchors) != 0 || !reflect.DeepEqual(unaligned, shots) {
		t.Fatal("mismatched words supplied timing evidence", fallback)
	}
}

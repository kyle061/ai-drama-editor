package editor

import (
	"encoding/json"
	"testing"
)

func TestTranscriptMapsTrimSplitAndReorderWithoutChangingManualCues(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Clips[0].SourceInMS, p.Clips[0].SourceOutMS, p.Clips[0].TimelineInMS = 500, 1500, 3000
	right := p.Clips[0]
	right.ID, right.SourceInMS, right.SourceOutMS, right.TimelineInMS = "right", 1500, 3000, 0
	p.Clips = append(p.Clips, right)
	p.Cues[0].OffsetMS, p.Cues[0].DurationMS = 0, 500
	before, _ := json.Marshal(p)
	segment := TranscriptSegment{StartMS: 1000, EndMS: 2200, Text: "explicit ASR test response", Language: "en"}
	result, err := TranscriptCommands(p, "asset", []TranscriptSegment{segment, segment})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Cues) != 3 || len(result.Operations) != 2 {
		t.Fatal("duplicate or missing cues", result)
	}
	left, second := result.Project.Cues[1], result.Project.Cues[2]
	if left.ClipID != "clip" || left.OffsetMS != 500 || left.DurationMS != 500 || second.ClipID != "right" || second.OffsetMS != 0 || second.DurationMS != 700 {
		t.Fatal("incorrect source to clip mapping", left, second)
	}
	if !result.Project.Cues[0].ManualProof || left.ManualProof || !left.Uncertain || left.Origin != "auto" {
		t.Fatal("proof flags were lost")
	}
	after, _ := json.Marshal(p)
	if string(before) != string(after) {
		t.Fatal("transcript mapping mutated caller")
	}
	if _, err = TranscriptCommands(result.Project, "asset", []TranscriptSegment{segment}); err == nil {
		t.Fatal("identical result added twice")
	}
}

func TestTranscriptLockedBatchRollsBackAndRejectsInvalidSourceTimes(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	right := p.Clips[0]
	p.Clips[0].SourceOutMS = 1500
	p.Cues = nil
	right.ID, right.SourceInMS, right.TimelineInMS, right.Locked = "locked", 1500, 1500, true
	p.Clips = append(p.Clips, right)
	if result, err := TranscriptCommands(p, "asset", []TranscriptSegment{{StartMS: 500, EndMS: 2000, Text: "test", Language: "zh"}}); err == nil || result.Project.ID != "" {
		t.Fatal("locked cue batch partially succeeded")
	}
	if len(p.Cues) != 0 {
		t.Fatal("failed mapping modified caller")
	}
	p.Clips[1].Locked = false
	for _, segment := range []TranscriptSegment{{StartMS: 0, EndMS: 4000, Text: "beyond source"}, {StartMS: -1, EndMS: 10, Text: "negative"}, {StartMS: 1, EndMS: 1, Text: "empty"}} {
		if _, err := TranscriptCommands(p, "asset", []TranscriptSegment{segment}); err == nil {
			t.Fatal("invalid timestamp accepted")
		}
	}
}

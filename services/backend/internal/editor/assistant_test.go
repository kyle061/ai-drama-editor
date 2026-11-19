package editor

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAssistantCombinesCaptionsAndCutsDetached(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Cues = nil
	right := p.Clips[0]
	right.ID = "right"
	right.SourceInMS = 1500
	right.TimelineInMS = 1500
	p.Clips[0].SourceOutMS = 1500
	p.Clips = append(p.Clips, right)
	before, _ := json.Marshal(p)
	input := AssistantInput{AutoCut: true, Subtitles: true, DurationMS: 2600, Goal: "explicit test"}
	transcripts := []AssistantTranscript{{AssetID: "asset", Segments: []TranscriptSegment{{StartMS: 200, EndMS: 1000, Text: "First fixture", Language: "en"}, {StartMS: 1700, EndMS: 2500, Text: "Second fixture", Language: "en"}}}}
	reply := `{"keep":[{"clipId":"right","sourceInMs":1500,"sourceOutMs":3000},{"clipId":"clip","sourceInMs":0,"sourceOutMs":1100}],"conflict":""}`
	result, err := PrepareAssistant(p, input, transcripts, reply)
	if err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(p)
	if string(before) != string(after) {
		t.Fatal("modified caller before confirmation")
	}
	if len(result.Project.Cues) != 2 || len(result.Operations) < 3 {
		t.Fatal("missing real captions or edits")
	}
	for _, c := range result.Project.Clips {
		if c.ID == "right" && c.TimelineInMS != 0 {
			t.Fatal("reorder failed")
		}
		if c.ID == "clip" && (c.TimelineInMS != 1500 || c.SourceOutMS != 1100) {
			t.Fatal("trim/ripple/move failed", c)
		}
	}
	for _, c := range result.Project.Cues {
		if c.ClipID == "right" && c.OffsetMS != 200 {
			t.Fatal("caption lost source mapping")
		}
	}
}

func TestAssistantRejectsDestructiveOrInventedProposals(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	input := AssistantInput{AutoCut: true, DurationMS: 3000}
	for _, reply := range []string{
		`{"keep":[{"clipId":"absent","sourceInMs":0,"sourceOutMs":3000}]}`,
		`{"keep":[{"clipId":"clip","sourceInMs":-1,"sourceOutMs":3000}]}`,
		`{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":4000}]}`,
		`{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000},{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000}]}`,
		`{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000}],"conflict":""}`,
		`{"keep":[],"conflict":"Complete dialogue cannot fit"}`,
		`{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":3000}]} trailing`,
	} {
		if _, err := PrepareAssistant(p, input, nil, reply); err == nil {
			t.Fatal("accepted invalid proposal", reply)
		}
	}
	p.Cues = nil
	p.Clips[0].MustKeep = true
	if _, err := PrepareAssistant(p, input, nil, `{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000}]}`); err == nil {
		t.Fatal("trimmed must-keep")
	}
	p.Clips[0].MustKeep = false
	p.Clips[0].Locked = true
	if _, err := PrepareAssistant(p, input, nil, `{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000}]}`); err == nil {
		t.Fatal("trimmed locked")
	}
	p.Clips[0].Locked = false
	audio := p.Clips[0]
	audio.ID = "audio"
	audio.Track = "audio"
	p.Clips = append(p.Clips, audio)
	if _, err := PrepareAssistant(p, input, nil, `{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000}]}`); err == nil || !strings.Contains(err.Error(), "独立音轨") {
		t.Fatal("silently desynced audio", err)
	}
}

func TestAssistantContextDoesNotSendLocalPaths(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	ctx, err := AssistantContextFor(p, AssistantInput{AutoCut: true, Subtitles: true, DurationMS: 3000}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(ctx.Assets) != 1 || strings.Contains(ctx.Input, p.Directory) || strings.Contains(ctx.Input, p.Assets[0].Path) {
		t.Fatal("missing source or leaked path")
	}
	if _, err = AssistantContextFor(p, AssistantInput{DurationMS: 3000}, nil); err == nil {
		t.Fatal("accepted empty feature selection")
	}
}

func TestAssistantReturnsCompleteReportForFencedNoChangeProposal(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	reply := "```json\n" + `{"summary":"完整保留当前表达，不需要裁切。","keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":3000,"reason":"完整保留"}],"conflict":""}` + "\n```"
	result, err := PrepareAssistant(p, AssistantInput{AutoCut: true, DurationMS: 3000}, nil, reply)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Operations) != 0 || result.Report.SummarySource != "model" || result.Report.Summary != "完整保留当前表达，不需要裁切。" || len(result.Report.Clips) != 1 || result.Report.Clips[0].Reason != "完整保留" {
		t.Fatal("lost unchanged model proposal", result.Report)
	}
	for _, raw := range []string{reply + " trailing", "Explanation\n" + reply, "```json\n{\"keep\":["} {
		if _, err = PrepareAssistant(p, AssistantInput{AutoCut: true, DurationMS: 3000}, nil, raw); err == nil {
			t.Fatal("accepted incomplete/mixed response")
		}
	}
}

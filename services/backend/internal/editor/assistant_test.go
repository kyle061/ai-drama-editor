package editor

import (
	"encoding/json"
	"reflect"
	"sort"
	"strings"
	"testing"
)

func TestAssistantActuallySplitsOneSourceIntoOrderedRanges(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Cues = nil
	p.Clips[0].Volume = .7
	p.Clips[0].CropX = .3
	before, _ := json.Marshal(p)
	input := AssistantInput{AutoCut: true, Subtitles: true, DurationMS: 2000, Goal: "删除中间完整句，末段在前"}
	transcripts := []AssistantTranscript{{AssetID: "asset", Segments: []TranscriptSegment{
		{StartMS: 200, EndMS: 800, Text: "First complete phrase", Language: "en"},
		{StartMS: 1200, EndMS: 1800, Text: "Middle complete phrase", Language: "en"},
		{StartMS: 2200, EndMS: 2800, Text: "Last complete phrase", Language: "en"},
	}}}
	reply := `{"summary":"完整句多段剪辑","keep":[{"clipId":"clip","sourceInMs":2000,"sourceOutMs":3000,"reason":"先保留结尾"},{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000,"reason":"接开头"}],"conflict":""}`
	result, err := PrepareAssistant(p, input, transcripts, reply)
	if err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(p)
	if string(before) != string(after) {
		t.Fatal("changed caller before preview confirmation")
	}
	if len(result.Project.Clips) != 2 || len(result.Project.Cues) != 2 || len(result.Report.Clips) != 2 {
		t.Fatal("did not really split and remove internal content")
	}
	clips := append([]Clip(nil), result.Project.Clips...)
	sort.Slice(clips, func(i, j int) bool { return clips[i].TimelineInMS < clips[j].TimelineInMS })
	if clips[0].SourceInMS != 2000 || clips[0].TimelineInMS != 0 || clips[1].SourceOutMS != 1000 || clips[1].TimelineInMS != 1000 || clips[0].ID == clips[1].ID {
		t.Fatal("incorrect range order", clips)
	}
	for _, clip := range clips {
		if clip.AssetID != "asset" || clip.Volume != .7 || clip.CropX != .3 {
			t.Fatal("lost original media/settings")
		}
	}
	for _, cue := range result.Project.Cues {
		if cue.Text == "Middle complete phrase" || cue.OffsetMS != 200 || cue.DurationMS != 600 {
			t.Fatal("caption source mapping is wrong", cue)
		}
	}
	split := false
	for _, op := range result.Operations {
		split = split || op.Type == "split"
	}
	if !split || result.Report.Clips[0].Reason != "先保留结尾" {
		t.Fatal("missing real split record or selection reason")
	}
	again, err := PrepareAssistant(p, input, transcripts, reply)
	if err != nil || !reflect.DeepEqual(result.Report, again.Report) {
		t.Fatal("saved multi-range proposal is not deterministic", err)
	}
}

func TestAssistantMultiRangeRejectsOverlapSentenceCutsAndProtectedContent(t *testing.T) {
	s, original := fixture(t)
	defer s.Close()
	input := AssistantInput{AutoCut: true, DurationMS: 3000}
	valid := `{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000},{"clipId":"clip","sourceInMs":2000,"sourceOutMs":3000}]}`
	for _, mode := range []string{"overlap", "sentence", "locked", "mustKeep", "audio", "absolute", "fade"} {
		t.Run(mode, func(t *testing.T) {
			p, _ := clone(original)
			p.Cues = nil
			reply := valid
			switch mode {
			case "overlap":
				reply = `{"keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":2200},{"clipId":"clip","sourceInMs":2000,"sourceOutMs":2800}]}`
			case "sentence":
				p.Cues = []Cue{{ID: "cue", ClipID: "clip", GroupID: "group", Language: "en", Role: "source", Text: "Do not split this sentence", OffsetMS: 500, DurationMS: 1800}}
			case "locked":
				p.Clips[0].Locked = true
			case "mustKeep":
				p.Clips[0].MustKeep = true
			case "audio":
				c := p.Clips[0]
				c.ID = "music"
				c.Track = "audio"
				p.Clips = append(p.Clips, c)
			case "absolute":
				p.Cues = []Cue{{ID: "absolute", GroupID: "group", Language: "en", Role: "source", Text: "absolute", DurationMS: 500}}
			case "fade":
				p.Clips[0].AudioFadeOutMS = 1500
			}
			before, _ := json.Marshal(p)
			if _, err := PrepareAssistant(p, input, nil, reply); err == nil {
				t.Fatal("unsafe multi-range proposal accepted")
			}
			after, _ := json.Marshal(p)
			if string(before) != string(after) {
				t.Fatal("rejected proposal changed project")
			}
		})
	}
}

func TestAssistantThreeRangesFromTrimmedSourceKeepManualProof(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Clips[0].SourceInMS = 600
	p.Clips[0].TimelineInMS = 500
	p.Cues = []Cue{{ID: "manual", GroupID: "group", ClipID: "clip", Language: "en", Role: "source", Text: "Keep human correction", OffsetMS: 1100, DurationMS: 200, ManualProof: true, Origin: "manual", Quality: "source"}}
	reply := `{"keep":[{"clipId":"clip","sourceInMs":2500,"sourceOutMs":3000},{"clipId":"clip","sourceInMs":600,"sourceOutMs":1100},{"clipId":"clip","sourceInMs":1600,"sourceOutMs":2100}]}`
	result, err := PrepareAssistant(p, AssistantInput{AutoCut: true, DurationMS: 1500}, nil, reply)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Report.Clips) != 3 || result.Report.DurationMS != 1500 || result.Report.Clips[0].SourceInMS != 2500 || result.Report.Clips[1].SourceInMS != 600 || result.Report.Clips[2].SourceInMS != 1600 {
		t.Fatal("three-range order or nonzero source offset lost", result.Report)
	}
	if len(result.Project.Cues) != 1 || !result.Project.Cues[0].ManualProof || result.Project.Cues[0].Text != "Keep human correction" || result.Project.Cues[0].OffsetMS != 100 {
		t.Fatal("lost manual proof or source mapping", result.Project.Cues)
	}
}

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

package editor

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func approvedFixture(t *testing.T) (Project, CommandResult) {
	t.Helper()
	s, p := fixture(t)
	t.Cleanup(s.Close)
	result, err := ApplyCommands(p, []Command{
		{Type: "split", ClipID: "clip", AtMS: number(1500), RightID: "right"},
		{Type: "trim", ClipID: "right", SourceInMS: number(2000)},
		{Type: "move", ClipID: "right", TimelineInMS: number(1500)},
		{Type: "setVolume", ClipID: "right", Volume: number(.4)},
	})
	if err != nil {
		t.Fatal(err)
	}
	return p, result
}
func TestApprovedExecutionStagesActualCommandsAndNeverSaves(t *testing.T) {
	p, expected := approvedFixture(t)
	file := filepath.Join(p.Directory, "project.json")
	original, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	r := NewExecutionRunner()
	v, err := r.Begin("preview", p, expected.Project, expected.Operations, time.Now().Add(time.Minute))
	if err != nil || v.Cursor != 0 || v.State != "running" {
		t.Fatal(v, err)
	}
	if _, err = r.Result("preview", p.ID); err == nil {
		t.Fatal("published before execution")
	}
	v, err = r.Control("preview", p.ID, v.Version, "advance")
	if err != nil || v.Cursor != 1 || len(v.Timeline.Clips) != 2 || len(v.Timeline.Cues) != 2 || v.Last.Type != "split" {
		t.Fatal(v, err)
	}
	oldVersion := v.Version
	v, err = r.Control("preview", p.ID, v.Version, "pause")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = r.Control("preview", p.ID, v.Version, "advance"); err == nil {
		t.Fatal("advanced paused execution")
	}
	if _, err = r.Control("preview", p.ID, oldVersion, "resume"); err == nil {
		t.Fatal("accepted stale control")
	}
	// Published views must not alias the server's execution state.
	v.Timeline.Clips[0].Volume = 99
	v, err = r.Control("preview", p.ID, v.Version, "resume")
	if err != nil || v.Timeline.Clips[0].Volume == 99 {
		t.Fatal(v, err)
	}
	for v.State == "running" {
		v, err = r.Control("preview", p.ID, v.Version, "advance")
		if err != nil {
			t.Fatal(err)
		}
	}
	if v.State != "ready" || v.Cursor != 4 {
		t.Fatal(v)
	}
	result, err := r.Result("preview", p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(result.Project.Clips, expected.Project.Clips) || !reflect.DeepEqual(result.Project.Cues, expected.Project.Cues) || !reflect.DeepEqual(result.Operations, expected.Operations) {
		t.Fatal("actual receipt differs from preview", result.Operations, expected.Operations)
	}
	current, err := os.ReadFile(file)
	if err != nil || string(original) != string(current) {
		t.Fatal("detached execution touched Project Store", err)
	}
	if _, err = r.Control("preview", "other-project", v.Version, "cancel"); err == nil {
		t.Fatal("cross project control")
	}
	r.Discard("preview", p.ID)
	if _, err = r.View("preview", p.ID); err == nil {
		t.Fatal("discard retained execution")
	}
}
func TestExecutionCancellationTakeoverAndRestartNeverCommitPartial(t *testing.T) {
	for _, action := range []string{"cancel", "takeover"} {
		t.Run(action, func(t *testing.T) {
			p, expected := approvedFixture(t)
			r := NewExecutionRunner()
			expiry := time.Now().Add(time.Minute)
			v, err := r.Begin("preview", p, expected.Project, expected.Operations, expiry)
			if err != nil {
				t.Fatal(err)
			}
			v, err = r.Control("preview", p.ID, v.Version, "advance")
			if err != nil {
				t.Fatal(err)
			}
			again, err := r.Begin("preview", p, expected.Project, expected.Operations, expiry)
			if err != nil || again.Cursor != 1 {
				t.Fatal("start replayed", again, err)
			}
			changed := append([]AtomicRecord{}, expected.Operations...)
			changed[0].TargetID = "other"
			if _, err = r.Begin("preview", p, expected.Project, changed, expiry); err == nil {
				t.Fatal("start silently changed approval")
			}
			v, err = r.Control("preview", p.ID, v.Version, action)
			if err != nil || v.State != "cancelled" {
				t.Fatal(v, err)
			}
			if _, err = r.Result("preview", p.ID); err == nil {
				t.Fatal("committed cancelled partial")
			}
			if _, err = r.Control("preview", p.ID, v.Version, "resume"); err == nil {
				t.Fatal("resumed cancellation")
			}
			if _, err = NewExecutionRunner().View("preview", p.ID); err == nil {
				t.Fatal("restart recreated an execution")
			}
		})
	}
}
func TestExecutionRejectsTamperedResultsAndCommands(t *testing.T) {
	p, expected := approvedFixture(t)
	raw, _ := json.Marshal(expected.Operations)
	var altered []AtomicRecord
	if err := json.Unmarshal(raw, &altered); err != nil {
		t.Fatal(err)
	}
	altered[0].After.Clips[0].Volume = .6
	r := NewExecutionRunner()
	v, err := r.Begin("preview", p, expected.Project, altered, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	v, err = r.Control("preview", p.ID, v.Version, "advance")
	if err != nil || v.State != "failed" || v.Cursor != 0 || len(v.Timeline.Clips) != 1 || v.Error == "" {
		t.Fatal("tampered result applied", v, err)
	}
	if _, err = r.Result("preview", p.ID); err == nil {
		t.Fatal("tampered batch published")
	}
	for _, mutate := range []func(*AtomicRecord){
		func(op *AtomicRecord) {
			op.Parameters = json.RawMessage(`{"type":"split","clipId":"clip","rightId":"right","atMs":1500,"script":"untrusted"}`)
		},
		func(op *AtomicRecord) { op.ProjectID = "other" },
		func(op *AtomicRecord) { op.TargetID = "other" },
		func(op *AtomicRecord) { op.Type = "run_script" },
	} {
		ops := append([]AtomicRecord{}, expected.Operations...)
		mutate(&ops[0])
		if CanExecute(p, expected.Project, ops) {
			t.Fatal("unsupported operation accepted")
		}
	}
}
func TestExecutionAllowsTemporaryOverlapButValidatesEntireFinalEDL(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Cues = []Cue{}
	second := p.Clips[0]
	second.ID = "second"
	second.TimelineInMS = 3000
	p.Clips = append(p.Clips, second)
	off := false
	expected, err := ApplyCommands(p, []Command{{Type: "move", ClipID: "clip", TimelineInMS: number(3000), Ripple: &off}, {Type: "move", ClipID: "second", TimelineInMS: number(0), Ripple: &off}})
	if err != nil {
		t.Fatal(err)
	}
	r := NewExecutionRunner()
	v, err := r.Begin("preview", p, expected.Project, expected.Operations, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	v, err = r.Control("preview", p.ID, v.Version, "advance")
	if err != nil || v.State != "running" || v.Cursor != 1 {
		t.Fatal(v, err)
	}
	if _, err = r.Result("preview", p.ID); err == nil {
		t.Fatal("invalid prefix released")
	}
	v, err = r.Control("preview", p.ID, v.Version, "advance")
	if err != nil || v.State != "ready" {
		t.Fatal(v, err)
	}
}
func TestExecutionConcurrentAdvanceRunsOnlyOnce(t *testing.T) {
	p, expected := approvedFixture(t)
	r := NewExecutionRunner()
	v, err := r.Begin("preview", p, expected.Project, expected.Operations, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	var won atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, e := r.Control("preview", p.ID, v.Version, "advance"); e == nil {
				won.Add(1)
			}
		}()
	}
	wg.Wait()
	latest, err := r.View("preview", p.ID)
	if err != nil || won.Load() != 1 || latest.Cursor != 1 {
		t.Fatal(won.Load(), latest, err)
	}
}

func TestVideoLayoutUsesApprovedStepExecution(t *testing.T) {
	t.Setenv("AUTO_STUDIO_VIDEO_LAYERS", "1")
	s, p := fixture(t)
	defer s.Close()
	layer := 1
	off := false
	expected, err := ApplyCommands(p, []Command{
		{Type: "split", ClipID: "clip", AtMS: number(1500), RightID: "overlay"},
		{Type: "setVideoLayout", ClipID: "overlay", VideoLayer: &layer, Box: json.RawMessage(`{"x":1200,"y":100,"w":640,"h":360}`)},
		{Type: "move", ClipID: "overlay", TimelineInMS: number(0), Ripple: &off},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !CanExecute(p, expected.Project, expected.Operations) {
		t.Fatal("layout preview cannot execute")
	}
	r := NewExecutionRunner()
	v, err := r.Begin("layout", p, expected.Project, expected.Operations, time.Now().Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	for v.State == "running" {
		v, err = r.Control("layout", p.ID, v.Version, "advance")
		if err != nil {
			t.Fatal(err)
		}
	}
	if v.State != "ready" || v.Cursor != 3 || v.Timeline.Clips[1].VideoLayer != 1 || v.Timeline.Clips[1].Box.X != 1200 {
		t.Fatal(v)
	}
	result, err := r.Result("layout", p.ID)
	if err != nil || !reflect.DeepEqual(result.Project.Clips, expected.Project.Clips) {
		t.Fatal("result differs from approved layout", err)
	}
	if p.Clips[0].VideoLayer != 0 || p.Clips[0].Box != nil || len(p.Clips) != 1 {
		t.Fatal("execution saved early")
	}
}

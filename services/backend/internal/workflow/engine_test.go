package workflow

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func fixture(t *testing.T) (*Engine, string) {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "projects", "prj_test")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	data := `{"formatVersion":1,"id":"prj_test","name":"工作流测试工程","mode":"edit","aspect":"16:9","fps":30,"revision":1,"sourceLanguage":"zh","assets":[],"clips":[],"cues":[]}`
	if err := os.WriteFile(filepath.Join(dir, "project.json"), []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	e, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(e.Close)
	return e, root
}
func create(t *testing.T, e *Engine, key string) Task {
	t.Helper()
	v, err := e.Create(CreateRequest{"prj_test", "project-readiness", 1, key})
	if err != nil {
		t.Fatal(err)
	}
	return v
}
func control(t *testing.T, e *Engine, task Task, action string) Task {
	t.Helper()
	v, err := e.Control(task.ID, Control{Action: action, Revision: task.Revision, NodeID: "review"})
	if err != nil {
		t.Fatal(err)
	}
	return v
}
func await(t *testing.T, e *Engine, id string, state State, timeout ...time.Duration) Task {
	t.Helper()
	limit := 3 * time.Second
	if len(timeout) > 0 {
		limit = timeout[0]
	}
	deadline := time.Now().Add(limit)
	for time.Now().Before(deadline) {
		v, err := e.Get(id)
		if err != nil {
			t.Fatal(err)
		}
		if v.State == state {
			e.mu.Lock()
			active := e.active[id] != nil
			e.mu.Unlock()
			if !active {
				return v
			}
		}
		time.Sleep(time.Millisecond)
	}
	v, _ := e.Get(id)
	t.Fatalf("expected %s, got %s: %s", state, v.State, v.Error)
	return Task{}
}
func TestRealReadinessReviewReportAndRestart(t *testing.T) {
	e, root := fixture(t)
	file := filepath.Join(root, "projects", "prj_test", "project.json")
	before, _ := os.ReadFile(file)
	task := create(t, e, "real-readiness")
	same, err := e.Create(CreateRequest{"prj_test", "project-readiness", 1, "real-readiness"})
	if err != nil || same.ID != task.ID {
		t.Fatal("create not idempotent", err)
	}
	if _, err = e.Create(CreateRequest{"other", "project-readiness", 1, "real-readiness"}); err == nil {
		t.Fatal("idempotency collision accepted")
	}
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Waiting)
	if len(task.Steps[0].Attempts) != 1 || task.Steps[1].State != Succeeded || task.Steps[2].State != Succeeded || task.Steps[4].State != Pending {
		t.Fatal("dependency/approval gate bypassed")
	}
	if _, err = e.Control(task.ID, Control{Action: "approve", Revision: task.Revision - 1, NodeID: "review"}); err == nil {
		t.Fatal("stale approval accepted")
	}
	e.Close()
	next, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	task, err = next.Get(task.ID)
	if err != nil || task.State != Waiting {
		t.Fatal("lost approval on restart", err)
	}
	task = control(t, next, task, "approve")
	task = await(t, next, task.ID, Succeeded)
	if len(task.Approvals) != 1 || len(task.Steps[0].Attempts) != 1 || !json.Valid(task.Steps[4].Output) {
		t.Fatal("completion output not retained")
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("workflow modified the project")
	}
	data, err := os.ReadFile(filepath.Join(root, "production", "tasks", task.ID+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var persisted Task
	if err = json.Unmarshal(data, &persisted); err != nil || persisted.State != Succeeded {
		t.Fatal("completed task not saved", err)
	}
}
func TestDAGValidationAndImmutableTemplateVersions(t *testing.T) {
	e, _ := fixture(t)
	d := defaultDefinition()
	d.ID = "custom"
	d.Name = "自定义"
	v, err := e.SaveTemplate(d)
	if err != nil {
		t.Fatal(err)
	}
	d.Name = "changed"
	if _, err = e.SaveTemplate(d); err == nil {
		t.Fatal("overwrote immutable template")
	}
	d.Version = 2
	if _, err = e.SaveTemplate(d); err != nil {
		t.Fatal(err)
	}
	first := create(t, e, "versioned")
	if first.Workflow.Version != 1 {
		t.Fatal("built-in changed")
	}
	for _, change := range []func(*Definition){func(d *Definition) { d.Nodes[0].Needs = []string{"report"} }, func(d *Definition) { d.Nodes[1].Needs = []string{"missing"} }, func(d *Definition) { d.Nodes[1].ID = d.Nodes[0].ID }, func(d *Definition) { d.Nodes[1].Kind = "generate_video" }, func(d *Definition) { d.Nodes[1].TimeoutMS = 0 }} {
		broken := copyValue(v)
		broken.ID = "invalid"
		change(&broken)
		if _, err = e.SaveTemplate(broken); err == nil {
			t.Fatal("invalid DAG accepted")
		}
	}
}
func TestParallelDependenciesPauseCancelAndRecovery(t *testing.T) {
	e, root := fixture(t)
	started := make(chan string, 8)
	release := make(chan struct{})
	local := e.runner
	e.runner = func(ctx context.Context, n Node, i Input, d map[string]json.RawMessage) (json.RawMessage, error) {
		if n.Kind == "validate_edl" || n.Kind == "check_assets" {
			started <- n.ID
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-release:
			}
		}
		return local(ctx, n, i, d)
	}
	task := control(t, e, create(t, e, "parallel"), "start")
	for count := 0; count < 2; count++ {
		select {
		case <-started:
		case <-time.After(2 * time.Second):
			t.Fatal("independent DAG nodes did not run in parallel")
		}
	}
	task, _ = e.Get(task.ID)
	task = control(t, e, task, "pause")
	if task.State != Paused || task.Steps[0].State != Succeeded || task.Steps[1].State != Paused || task.Steps[2].State != Paused {
		t.Fatal("pause returned before workers stopped")
	}
	e.Close()
	next, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	task, _ = next.Get(task.ID)
	task = control(t, next, task, "resume")
	task = await(t, next, task.ID, Waiting)
	if len(task.Steps[0].Attempts) != 1 || len(task.Steps[1].Attempts) != 2 {
		t.Fatal("resume reran completed nodes or lost attempt trace")
	}
	task = control(t, next, task, "cancel")
	if task.State != Cancelled {
		t.Fatal("cancel failed")
	}
	if _, err = next.Control(task.ID, Control{Action: "resume", Revision: task.Revision}); err == nil {
		t.Fatal("cancelled task resumed")
	}
}
func TestFailureManualRetryTimeoutAndNoReplay(t *testing.T) {
	e, _ := fixture(t)
	local := e.runner
	var calls atomic.Int32
	e.runner = func(ctx context.Context, n Node, i Input, d map[string]json.RawMessage) (json.RawMessage, error) {
		if n.Kind == "project_summary" && calls.Add(1) == 1 {
			return nil, errors.New("explicit test failure")
		}
		return local(ctx, n, i, d)
	}
	task := control(t, e, create(t, e, "manual-retry"), "start")
	task = await(t, e, task.ID, Failed)
	if calls.Load() != 1 || len(task.Steps[0].Attempts) != 1 {
		t.Fatal("failure was automatically retried")
	}
	task = control(t, e, task, "retry")
	task = await(t, e, task.ID, Waiting)
	if task.RetryCount != 1 || len(task.Steps[0].Attempts) != 2 {
		t.Fatal("manual retry did not checkpoint")
	}
	// Timeouts are cooperative cancellation; no detached worker may write later.
	d := defaultDefinition()
	d.ID = "timeout"
	d.Nodes = d.Nodes[:1]
	d.Nodes[0].TimeoutMS = 100
	if _, err := e.SaveTemplate(d); err != nil {
		t.Fatal(err)
	}
	e.runner = func(ctx context.Context, n Node, i Input, d map[string]json.RawMessage) (json.RawMessage, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	request, err := e.Create(CreateRequest{"prj_test", "timeout", 1, "timeout-request"})
	if err != nil {
		t.Fatal(err)
	}
	request = control(t, e, request, "start")
	request = await(t, e, request.ID, Failed)
	if request.Steps[0].Error != "context deadline exceeded" {
		t.Fatal("timeout not recorded")
	}
}
func TestStorageFailureNeverExecutesAndStaleProjectCannotApprove(t *testing.T) {
	e, root := fixture(t)
	task := create(t, e, "stale")
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Waiting)
	file := filepath.Join(root, "projects", "prj_test", "project.json")
	data, _ := os.ReadFile(file)
	if err := os.WriteFile(file, append(data, ' '), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Control(task.ID, Control{Action: "approve", Revision: task.Revision, NodeID: "review"}); err == nil {
		t.Fatal("changed project approved")
	}
	second := create(t, e, "write-failure")
	var calls atomic.Int32
	e.runner = func(context.Context, Node, Input, map[string]json.RawMessage) (json.RawMessage, error) {
		calls.Add(1)
		return json.RawMessage(`{}`), nil
	}
	e.write = func(string, []byte) error { return errors.New("disk full") }
	if _, err := e.Control(second.ID, Control{Action: "start", Revision: second.Revision}); err == nil {
		t.Fatal("storage failure hidden")
	}
	if calls.Load() != 0 || e.tasks[second.ID].State != Pending {
		t.Fatal("started uncheckpointed execution")
	}
}
func TestInterruptedRunningTaskRequiresExplicitResume(t *testing.T) {
	e, root := fixture(t)
	task := create(t, e, "crash")
	task.State = Running
	task.Steps[0].State = Running
	task.Steps[0].Attempts = []Attempt{{Number: 1, StartedAt: now()}}
	if err := e.save(task); err != nil {
		t.Fatal(err)
	}
	e.Close()
	next, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	task, err = next.Get(task.ID)
	if err != nil || task.State != Paused || task.Steps[0].State != Paused || task.Steps[0].Attempts[0].FinishedAt == "" {
		t.Fatal("unsafe restart", err)
	}
	task = control(t, next, task, "resume")
	await(t, next, task.ID, Waiting)
}

func TestDurableQueueAdmissionAndCancellationStartsNextTask(t *testing.T) {
	e, root := fixture(t)
	started := make(chan struct{}, 3)
	e.runner = func(ctx context.Context, n Node, i Input, d map[string]json.RawMessage) (json.RawMessage, error) {
		started <- struct{}{}
		<-ctx.Done()
		return nil, ctx.Err()
	}
	first := control(t, e, create(t, e, "queue-first"), "start")
	second := control(t, e, create(t, e, "queue-second"), "start")
	for i := 0; i < 2; i++ {
		select {
		case <-started:
		case <-time.After(time.Second):
			t.Fatal("queue workers did not start")
		}
	}
	third := control(t, e, create(t, e, "queue-third"), "start")
	if third.State != Queued {
		t.Fatal("task concurrency limit exceeded")
	}
	bytes, err := os.ReadFile(filepath.Join(root, "production", "tasks", third.ID+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var persisted Task
	if err = json.Unmarshal(bytes, &persisted); err != nil || persisted.State != Queued {
		t.Fatal("queue state not durable")
	}
	first, _ = e.Get(first.ID)
	control(t, e, first, "cancel")
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("queued work never admitted")
	}
	for _, id := range []string{second.ID, third.ID} {
		v, _ := e.Get(id)
		v = control(t, e, v, "cancel")
		if v.Steps[0].State != Cancelled {
			t.Fatal("cancel did not wait for active node")
		}
	}
}

func TestManualRetryBoundAndInvalidOutput(t *testing.T) {
	e, _ := fixture(t)
	e.runner = func(context.Context, Node, Input, map[string]json.RawMessage) (json.RawMessage, error) {
		return json.RawMessage(`not-json`), nil
	}
	task := control(t, e, create(t, e, "invalid-output"), "start")
	task = await(t, e, task.ID, Failed)
	if task.Steps[0].Output != nil || task.Steps[0].Error == "" {
		t.Fatal("unvalidated output was published")
	}
	for i := 0; i < 3; i++ {
		task = control(t, e, task, "retry")
		task = await(t, e, task.ID, Failed)
	}
	if _, err := e.Control(task.ID, Control{Action: "retry", Revision: task.Revision}); err == nil {
		t.Fatal("unbounded retry allowed")
	}
	if task.RetryCount != 3 || len(task.Steps[0].Attempts) != 4 {
		t.Fatal("retry audit lost")
	}
}

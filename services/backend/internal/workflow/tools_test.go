package workflow

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const scriptReceipt = `{"result":{"title":"fixture","summary":"fixture","narration":"fixture","segments":[{"id":"s1","text":"fixture","visual":"fixture","durationMs":10000}]},"providerId":"fixture","model":"fixture-model","usage":{"inputTokens":20,"outputTokens":10},"costUSD":null}`
const boardReceipt = `{"result":{"summary":"fixture","shots":[{"segmentId":"s1","description":"fixture","narration":"fixture","durationMs":10000}]},"providerId":"fixture","model":"fixture-model","usage":{"inputTokens":25,"outputTokens":10},"costUSD":null}`

func TestAgentSchemasContextAuditAndManualFailureRecovery(t *testing.T) {
	e, root := fixture(t)
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	var calls atomic.Int32
	var fail atomic.Bool
	fail.Store(true)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+strings.Repeat("x", 32) {
			t.Error("private auth missing")
		}
		calls.Add(1)
		if fail.Load() {
			w.WriteHeader(422)
			w.Write([]byte(`{"error":"fixture model failure","receipt":{"usage":{"inputTokens":5}}}`))
			return
		}
		var body struct {
			ToolID string                     `json:"toolId"`
			Input  map[string]json.RawMessage `json:"input"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		if body.ToolID == "generate_script" {
			w.Write([]byte(scriptReceipt))
		} else {
			if !strings.Contains(string(body.Input["dependencies"]), "fixture-model") {
				t.Error("saved context absent")
			}
			w.Write([]byte(boardReceipt))
		}
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	req := AgentRequest{ProjectID: "prj_test", RequestID: "agent-test", Mode: "copilot", Goal: "fixture goal", Article: "fixture article", ProviderID: "fixture", TargetSeconds: 10}
	task, err := e.CreateAgent(req)
	if err != nil {
		t.Fatal(err)
	}
	same, _ := e.CreateAgent(req)
	if same.ID != task.ID {
		t.Fatal("not idempotent")
	}
	req.Article = "different"
	if _, err = e.CreateAgent(req); err == nil {
		t.Fatal("changed request accepted")
	}
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Paused)
	if calls.Load() != 1 || !task.Steps[1].RequiresRetry || task.Steps[1].Attempts[0].Tool == nil {
		t.Fatal("failure/retry audit missing")
	}
	if _, err = e.Control(task.ID, Control{Action: "resume", Revision: task.Revision}); err == nil {
		t.Fatal("unknown paid call replayed by resume")
	}
	if len(task.Steps[1].Attempts[0].Receipt) == 0 {
		t.Fatal("failure usage receipt lost")
	}
	fail.Store(false)
	task = control(t, e, task, "retry")
	task = await(t, e, task.ID, Waiting)
	if calls.Load() != 3 || len(task.Steps[0].Attempts) != 1 || len(task.Steps[1].Attempts) != 2 {
		t.Fatal("completed steps replayed")
	}
	task = control(t, e, task, "approve")
	task = await(t, e, task.ID, Succeeded)
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("agent wrote engineering project")
	}
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	saved, _ := reopened.Get(task.ID)
	if saved.Input.Agent.ID == "" || len(saved.Approvals) != 1 {
		t.Fatal("session/approval not durable")
	}
}

func TestInterruptedModelCallRequiresExplicitRetryAfterReopen(t *testing.T) {
	e, root := fixture(t)
	entered := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		n := calls.Add(1)
		if n == 1 {
			w.Write([]byte(scriptReceipt))
			return
		}
		if n == 2 {
			close(entered)
			select {
			case <-r.Context().Done():
			case <-release:
			}
			return
		}
		w.Write([]byte(boardReceipt))
	}))
	defer server.Close()
	defer close(release)
	configure := func(engine *Engine) {
		t.Helper()
		if err := engine.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
			t.Fatal(err)
		}
	}
	configure(e)
	task, err := e.CreateAgent(AgentRequest{ProjectID: "prj_test", RequestID: "interrupted-agent", Mode: "auto", Article: "explicit test fixture", ProviderID: "fixture", TargetSeconds: 10})
	if err != nil {
		t.Fatal(err)
	}
	task = control(t, e, task, "start")
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("second model call did not start")
	}
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	configure(reopened)
	task, _ = reopened.Get(task.ID)
	if task.State != Paused || !task.Steps[2].RequiresRetry || task.Steps[1].State != Succeeded || calls.Load() != 2 {
		t.Fatal("interrupted model work was replayed or completed context lost")
	}
	if _, err := reopened.Control(task.ID, Control{Action: "resume", Revision: task.Revision}); err == nil {
		t.Fatal("resume replayed an interrupted paid request")
	}
	task = control(t, reopened, task, "retry")
	task = await(t, reopened, task.ID, Succeeded)
	if len(task.Approvals) != 1 || task.Approvals[0].OperatorID != automaticWorkflowOperator {
		t.Fatal("automatic validation missing or reported as human approval")
	}
	if raw, err := reopened.reviewedReceipt(task, "script", "generate_script"); err != nil || !sameReceipt(raw, []byte(scriptReceipt)) {
		t.Fatalf("validated script is not usable by downstream production: %v", err)
	}
	if calls.Load() != 3 || len(task.Steps[1].Attempts) != 1 || len(task.Steps[2].Attempts) != 2 {
		t.Fatal("manual retry repeated completed script or lost call history")
	}
}

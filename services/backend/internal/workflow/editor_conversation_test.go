package workflow

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestConversationSavedHistoryReadOnlyAndAtomicProposal(t *testing.T) {
	e, root, req := editorFixture(t)
	defer e.Close()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Input struct {
				Context      string `json:"context"`
				Conversation bool   `json:"conversation"`
			} `json:"input"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || !body.Input.Conversation {
			t.Error("missing conversation context")
		}
		n := calls.Add(1)
		reply := `{"message":"Explicit read-only fixture response","proposal":null}`
		if n == 2 {
			if !strings.Contains(body.Input.Context, "Explicit read-only fixture response") || !strings.Contains(body.Input.Context, "currentProject") {
				t.Error("missing history or current baseline")
			}
			reply = `{"message":"Explicit fixture cut; awaiting approval","proposal":{"summary":"two kept ranges","keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000},{"clipId":"clip","sourceInMs":2000,"sourceOutMs":3000}],"conflict":""}}`
		}
		json.NewEncoder(w).Encode(map[string]any{"result": map[string]string{"reply": reply}, "providerId": "fixture", "model": "fixture-model", "usage": nil, "costUSD": nil, "evidence": map[string]any{"frames": []any{}, "sampled": false, "audioAnalyzed": false}})
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	req.Input.Goal = "Explicit question without editing"
	task, err := e.CreateEditorConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Succeeded)
	if _, err = e.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID); err == nil {
		t.Fatal("question became preview")
	}
	req.ParentTaskID = task.ID
	req.RequestID = "second_chat"
	req.Input.Goal = "Explicit cut request"
	next, err := e.CreateEditorConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	next = control(t, e, next, "start")
	next = await(t, e, next.ID, Succeeded)
	prepared, err := e.PrepareEditorPlanning(context.Background(), next.ID, req.ProjectID)
	if err != nil || len(prepared.Project.Clips) != 2 || len(prepared.Operations) == 0 {
		t.Fatal("not executable", err)
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("planning modified project")
	}
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if _, err = reopened.PrepareEditorPlanning(context.Background(), next.ID, req.ProjectID); err != nil || calls.Load() != 2 {
		t.Fatal("reopen replayed or lost proposal", err)
	}
	req.ParentTaskID = "unknown"
	req.RequestID = "invalid_parent"
	if _, err = reopened.CreateEditorConversation(req); err == nil {
		t.Fatal("invalid parent accepted")
	}
	req.Conversation = true
	if _, err = reopened.CreateEditorPlanning(req); err == nil {
		t.Fatal("conversation accepted on legacy route")
	}
}

func TestConversationFrameEvidenceMatchesSourceSamples(t *testing.T) {
	e, _, req := editorFixture(t)
	defer e.Close()
	req.InspectFrames = true
	task, err := e.CreateEditorConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	p, err := e.checkInput(task.Input)
	if err != nil {
		t.Fatal(err)
	}
	frames, err := editorFrameSamples(p, task.Input.Editor)
	if err != nil || len(frames) != 8 || frames[0].SourceHash == "" || frames[0].SourceMS != 187.5 {
		t.Fatal("invalid sample", frames, err)
	}
	evidence := EditorEvidence{Sampled: true, Frames: []FrameEvidence{}}
	for _, f := range frames {
		evidence.Frames = append(evidence.Frames, FrameEvidence{f.AssetID, f.SourceMS, strings.Repeat("a", 64)})
	}
	if !validateFrameEvidence(frames, &evidence) {
		t.Fatal("matching evidence rejected")
	}
	evidence.Frames[1].SourceMS++
	if validateFrameEvidence(frames, &evidence) {
		t.Fatal("wrong time accepted")
	}
}

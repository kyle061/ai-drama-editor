package workflow

import (
	"auto-studio/backend/internal/editor"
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

func editorFixture(t *testing.T) (*Engine, string, EditorRequest) {
	t.Helper()
	t.Setenv("AUTO_STUDIO_EDITOR_TASKS", "1")
	e, root := fixture(t)
	root = e.directory
	file := filepath.Join(root, "projects/prj_test/project.json")
	raw, _ := os.ReadFile(file)
	var p editor.Project
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	media := filepath.Join(filepath.Dir(file), "explicit-unit-fixture.mp4")
	if err := os.WriteFile(media, []byte("Explicit non-media unit fixture; not a real video acceptance"), 0600); err != nil {
		t.Fatal(err)
	}
	p.Assets = []editor.Asset{{ID: "asset", Kind: "video", Path: media, Name: "Explicit fixture", Status: "ready", DurationMS: 3000, Width: 320, Height: 180, FPS: 30, VideoCodec: "h264"}}
	p.Clips = []editor.Clip{{ID: "clip", AssetID: "asset", Track: "video", SourceOutMS: 3000, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"}}
	raw, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(file, raw, 0600); err != nil {
		t.Fatal(err)
	}
	req := EditorRequest{ProjectID: "prj_test", RequestID: "editor_fixture", EditorSession: EditorSession{ProviderID: "fixture", ProviderModel: "fixture-model", Input: editor.AssistantInput{AutoCut: true, Goal: "Explicit test: shorten the clip", DurationMS: 2000}}}
	return e, root, req
}
func TestEditorPlanningPersistsValidatedOutputAndReopensWithoutModelReplay(t *testing.T) {
	e, root, req := editorFixture(t)
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	var calls atomic.Int32
	var fail atomic.Bool
	fail.Store(true)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var body struct {
			ToolID string            `json:"toolId"`
			Input  map[string]string `json:"input"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.ToolID != "plan_editor_edit" || strings.Contains(body.Input["context"], root) {
			t.Error("invalid or unsafe context")
		}
		if fail.Load() {
			w.WriteHeader(429)
			w.Write([]byte(`{"error":"Explicit retryable fixture failure"}`))
			return
		}
		reply := `{"summary":"Explicit persisted plan","keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":2000,"reason":"Explicit fixture trim"}],"conflict":""}`
		json.NewEncoder(w).Encode(map[string]any{"result": map[string]string{"reply": reply}, "providerId": "fixture", "model": "fixture-model", "usage": map[string]int{"inputTokens": 7}, "costUSD": nil})
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	task, err := e.CreateEditorPlanning(req)
	if err != nil {
		t.Fatal(err)
	}
	same, err := e.CreateEditorPlanning(req)
	if err != nil || same.ID != task.ID {
		t.Fatal("creation not idempotent", err)
	}
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Paused)
	if calls.Load() != 1 || !task.Steps[1].RequiresRetry {
		t.Fatal("failure not paused")
	}
	if _, err = e.Control(task.ID, Control{Action: "resume", Revision: task.Revision}); err == nil {
		t.Fatal("resume replayed unknown model request")
	}
	fail.Store(false)
	task = control(t, e, task, "retry")
	task = await(t, e, task.ID, Succeeded)
	if calls.Load() != 2 || len(task.Steps[0].Attempts) != 1 {
		t.Fatal("replayed completed work")
	}
	after, _ := os.ReadFile(file)
	if string(after) != string(before) {
		t.Fatal("planning wrote project")
	}
	prepared, err := e.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID)
	if err != nil || prepared.Project.Clips[0].SourceOutMS != 2000 {
		t.Fatal("not a valid detached result", err)
	}
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if _, err = reopened.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 {
		t.Fatal("reopen/preview called model")
	}
	// File bytes can change without a Project revision; the saved plan still rejects it.
	if err = os.WriteFile(filepath.Join(root, "projects/prj_test/explicit-unit-fixture.mp4"), []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = reopened.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID); err == nil {
		t.Fatal("accepted changed source bytes")
	}
}

func TestEditorPlanningRejectsUnsupportedInputAndStorageFailureBeforeExecution(t *testing.T) {
	e, _, req := editorFixture(t)
	req.Input.Subtitles = true
	if _, err := e.CreateEditorPlanning(req); err == nil {
		t.Fatal("unsupported ASR accepted")
	}
	req.Input.Subtitles = false
	e.write = func(string, []byte) error { return os.ErrPermission }
	if _, err := e.CreateEditorPlanning(req); err == nil {
		t.Fatal("disk error hidden")
	}
	if len(e.tasks) != 0 {
		t.Fatal("failed save published task")
	}
}

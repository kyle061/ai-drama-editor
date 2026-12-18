package workflow

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestReviewedScriptNarrationProvenanceAndNoReplay(t *testing.T) {
	voiceBinaries(t)
	e, root := fixture(t)
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	var planning, speech atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ToolID     string `json:"toolId"`
			ProviderID string `json:"providerId"`
			Input      struct {
				Text string `json:"text"`
			} `json:"input"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("invalid request")
			return
		}
		switch body.ToolID {
		case "generate_script":
			planning.Add(1)
			w.Write([]byte(scriptReceipt))
		case "generate_storyboard":
			planning.Add(1)
			w.Write([]byte(boardReceipt))
		case "generate_voice":
			speech.Add(1)
			if body.Input.Text != "fixture" || body.ProviderID != "speech_fixture" {
				t.Error("derived text or independently chosen service changed")
			}
			w.Header().Set("Content-Type", "audio/wav")
			w.Header().Set("X-Auto-Studio-Provider", "speech_fixture")
			w.Header().Set("X-Auto-Studio-Model", "explicit-voice-fixture")
			w.Write(waveFixture())
		default:
			t.Error("unexpected tool")
		}
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	source, err := e.CreateAgent(AgentRequest{ProjectID: "prj_test", RequestID: "narration-source", Mode: "copilot", Article: "Unrelated original article must never be spoken", ProviderID: "fixture", TargetSeconds: 10})
	if err != nil {
		t.Fatal(err)
	}
	source = await(t, e, control(t, e, source, "start").ID, Waiting)
	req := NarrationRequest{Revision: source.Revision, NodeID: "script", RequestID: "derived-voice", ProviderID: "speech_fixture", Voice: "fixture_voice", Speed: 1}
	if _, err = e.CreateNarration(source.ID, req); err == nil {
		t.Fatal("unreviewed text accepted")
	}
	source = await(t, e, control(t, e, source, "approve").ID, Succeeded)
	req.Revision = source.Revision
	wrong := req
	wrong.Revision--
	if _, err = e.CreateNarration(source.ID, wrong); err == nil {
		t.Fatal("stale source revision accepted")
	}
	wrong = req
	wrong.NodeID = "storyboard"
	if _, err = e.CreateNarration(source.ID, wrong); err == nil {
		t.Fatal("non-script output accepted")
	}
	derived, err := e.CreateNarration(source.ID, req)
	if err != nil {
		t.Fatal(err)
	}
	if derived.State != Pending || speech.Load() != 0 || planning.Load() != 2 {
		t.Fatal("creation sent supplier request")
	}
	if derived.Input.Agent.Article != "fixture" || derived.Input.Agent.ScriptSource.TaskID != source.ID || derived.Input.Agent.ScriptSource.ReceiptSHA256 != digest(source.Steps[1].Output) || !validScriptSource(derived.Input.Agent) {
		t.Fatal("provenance missing")
	}
	again, err := e.CreateNarration(source.ID, req)
	if err != nil || again.ID != derived.ID {
		t.Fatal("idempotency lost", err)
	}
	wrong = req
	wrong.Speed = 2
	if _, err = e.CreateNarration(source.ID, wrong); err == nil {
		t.Fatal("same request changed arguments")
	}
	e.Close()
	e, err = Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	if err = e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	derived, err = e.Get(derived.ID)
	if err != nil || derived.Input.Agent.ScriptSource.TaskID != source.ID || speech.Load() != 0 {
		t.Fatal("restart lost source or replayed", err)
	}
	derived = await(t, e, control(t, e, derived, "start").ID, Waiting)
	derived = await(t, e, control(t, e, derived, "approve").ID, Succeeded)
	if speech.Load() != 1 || planning.Load() != 2 {
		t.Fatal("planning replayed")
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("source project changed")
	}
	// A later project change cannot create a new task from an expired review.
	var project map[string]any
	json.Unmarshal(after, &project)
	project["name"] = "changed"
	changed, _ := json.Marshal(project)
	os.WriteFile(file, changed, 0600)
	req.RequestID = "expired-derived"
	if _, err = e.CreateNarration(source.ID, req); err == nil {
		t.Fatal("expired project accepted")
	}
}

func TestNarrationRequiresExactReviewedReceiptAndBoundedFullText(t *testing.T) {
	e, _ := fixture(t)
	// Succeeded planning fixtures deliberately omit or mismatch approval evidence.
	source, err := e.CreateAgent(AgentRequest{ProjectID: "prj_test", RequestID: "untrusted-source", Mode: "copilot", Article: "fixture", ProviderID: "fixture", TargetSeconds: 10})
	if err != nil {
		t.Fatal(err)
	}
	source.State = Succeeded
	for i := range source.Steps {
		source.Steps[i].State = Succeeded
		source.Steps[i].Output = json.RawMessage(`{}`)
	}
	source.Steps[1].Output = json.RawMessage(scriptReceipt)
	req := NarrationRequest{NodeID: "script", RequestID: "no-review", ProviderID: "fixture", Voice: "fixture_voice", Speed: 1}
	e.mu.Lock()
	err = e.save(source)
	e.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	source, _ = e.Get(source.ID)
	req.Revision = source.Revision
	if _, err = e.CreateNarration(source.ID, req); err == nil {
		t.Fatal("missing approval accepted")
	}
	source.Approvals = []Approval{{NodeID: "review", Decision: "approve", OperatorID: "local-operator"}}
	setReview := func(raw json.RawMessage) {
		source.Steps[3].Output, _ = json.Marshal(map[string]any{"approved": true, "projectSha256": source.Input.ProjectSHA256, "checks": map[string]json.RawMessage{"script": raw}})
		e.mu.Lock()
		err = e.save(source)
		e.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
		source, _ = e.Get(source.ID)
		req.Revision = source.Revision
	}
	setReview(json.RawMessage(boardReceipt))
	if _, err = e.CreateNarration(source.ID, req); err == nil {
		t.Fatal("mismatched receipt accepted")
	}
	var receipt map[string]any
	json.Unmarshal([]byte(scriptReceipt), &receipt)
	receipt["result"].(map[string]any)["narration"] = strings.Repeat("字", 3001)
	long, _ := json.Marshal(receipt)
	source.Steps[1].Output = long
	setReview(long)
	if _, err = e.CreateNarration(source.ID, req); err == nil || !strings.Contains(err.Error(), "3000") {
		t.Fatal("long narration truncated or accepted", err)
	}
	// JSON whitespace is not a content mismatch; approval serializes compact JSON.
	source.Steps[1].Output = json.RawMessage(" \n" + scriptReceipt + "\n")
	setReview(json.RawMessage(scriptReceipt))
	if _, err = e.CreateNarration(source.ID, req); err != nil {
		t.Fatal("equivalent receipt rejected", err)
	}
}

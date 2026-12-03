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

func TestEditorConversationASRPlanningRestartAndSingleAtomicPreview(t *testing.T) {
	t.Setenv("AUTO_STUDIO_EDITOR_TRANSCRIPTION", "1")
	e, root, req := editorFixture(t)
	defer e.Close()
	file := filepath.Join(root, "projects/prj_test/project.json")
	raw, _ := os.ReadFile(file)
	var p editor.Project
	_ = json.Unmarshal(raw, &p)
	p.Assets[0].HasAudio = true
	raw, _ = json.Marshal(p)
	_ = os.WriteFile(file, raw, 0600)
	before := string(raw)
	req.Input.Subtitles = true
	req.Transcription = &EditorTranscription{ProviderID: "speech", ProviderModel: "timestamp-fixture"}
	var asr, plan atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ToolID     string         `json:"toolId"`
			ProviderID string         `json:"providerId"`
			Input      map[string]any `json:"input"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.ToolID == "transcribe_audio" {
			asr.Add(1)
			if body.ProviderID != "speech" || body.Input["editor"] != true || body.Input["expectedModel"] != "timestamp-fixture" {
				t.Error("missing separate ASR model")
			}
			json.NewEncoder(w).Encode(map[string]any{"providerId": "speech", "model": "timestamp-fixture", "usage": nil, "costUSD": nil, "result": map[string]any{"assetId": "asset", "sourceHash": body.Input["sourceHash"], "model": "timestamp-fixture", "chunks": 1, "cachedChunks": 0, "languages": []string{"zh"}, "segments": []map[string]any{{"startMs": 0, "endMs": 1000, "text": "明确标注的首句夹具", "language": "zh"}, {"startMs": 2000, "endMs": 3000, "text": "明确标注的尾句夹具", "language": "zh"}}}})
			return
		}
		if plan.Add(1) == 1 {
			w.WriteHeader(503)
			w.Write([]byte(`{"error":"explicit planning failure fixture"}`))
			return
		}
		if !strings.Contains(body.Input["context"].(string), "明确标注的尾句夹具") {
			t.Error("planner did not receive true transcript")
		}
		reply := `{"message":"明确夹具：字幕和裁切一起等待确认","proposal":{"summary":"fixture","keep":[{"clipId":"clip","sourceInMs":0,"sourceOutMs":1000},{"clipId":"clip","sourceInMs":2000,"sourceOutMs":3000}],"conflict":""}}`
		json.NewEncoder(w).Encode(map[string]any{"providerId": "fixture", "model": "fixture-model", "usage": nil, "costUSD": nil, "result": map[string]any{"reply": reply}, "evidence": map[string]any{"frames": []any{}, "sampled": false, "audioAnalyzed": false}})
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("t", 32)); err != nil {
		t.Fatal(err)
	}
	task, err := e.CreateEditorConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	if len(task.Workflow.Nodes) != 3 || task.Workflow.Nodes[1].ToolID != "transcribe_audio" {
		t.Fatal("missing ASR DAG")
	}
	control(t, e, task, "start")
	task = await(t, e, task.ID, Paused)
	if task.Steps[1].State != Succeeded || asr.Load() != 1 || plan.Load() != 1 {
		t.Fatal("ASR not persisted before planner failed")
	}
	e.Close()
	e, err = Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	_ = e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("t", 32))
	task, _ = e.Get(task.ID)
	if _, err = e.Control(task.ID, Control{Action: "resume", Revision: task.Revision}); err == nil {
		t.Fatal("interrupted paid node resumed without explicit retry")
	}
	control(t, e, task, "retry")
	task = await(t, e, task.ID, Succeeded)
	result, err := e.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID)
	if err != nil || len(result.Project.Clips) != 2 || len(result.Project.Cues) != 2 || len(result.Operations) < 4 {
		t.Fatal("combined preview failed", err, len(result.Project.Cues))
	}
	if result.Project.Cues[1].OffsetMS != 0 {
		t.Fatal("subtitle not mapped to second kept range")
	}
	if _, err = e.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(file)
	if string(after) != before || asr.Load() != 1 || plan.Load() != 2 {
		t.Fatal("preview replayed or wrote project")
	}
}

func TestEditorASRSelectionRequiresCapabilityAndBinding(t *testing.T) {
	e, _, req := editorFixture(t)
	defer e.Close()
	req.Input.Subtitles = true
	if _, err := e.CreateEditorConversation(req); err == nil {
		t.Fatal("accepted absent ASR binding")
	}
	t.Setenv("AUTO_STUDIO_EDITOR_TRANSCRIPTION", "1")
	req.Transcription = &EditorTranscription{ProviderID: "speech", ProviderModel: "asr"}
	if _, err := e.CreateEditorConversation(req); err == nil {
		t.Fatal("silent media accepted")
	}
	req.Transcription.Overrides = map[string]EditorModel{"asr_0": {ProviderID: "injected", ProviderModel: "new"}}
	if _, err := e.CreateEditorConversation(req); err == nil {
		t.Fatal("client injected node override")
	}
}

func TestEditorASRManualProviderSwitchKeepsCompletedReceiptBinding(t *testing.T) {
	t.Setenv("AUTO_STUDIO_EDITOR_TRANSCRIPTION", "1")
	e, root, req := editorFixture(t)
	defer e.Close()
	file := filepath.Join(root, "projects/prj_test/project.json")
	raw, _ := os.ReadFile(file)
	var p editor.Project
	_ = json.Unmarshal(raw, &p)
	p.Assets[0].HasAudio = true
	second := p.Assets[0]
	second.ID = "asset_second"
	p.Assets = append(p.Assets, second)
	c := p.Clips[0]
	c.ID = "clip_second"
	c.AssetID = second.ID
	c.TimelineInMS = 3000
	p.Clips = append(p.Clips, c)
	raw, _ = json.Marshal(p)
	_ = os.WriteFile(file, raw, 0600)
	req.Input.Subtitles = true
	req.Transcription = &EditorTranscription{ProviderID: "speech_a", ProviderModel: "asr-a"}
	var first, secondCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			ToolID     string         `json:"toolId"`
			ProviderID string         `json:"providerId"`
			Input      map[string]any `json:"input"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		if b.ToolID == "transcribe_audio" {
			asset := b.Input["assetId"].(string)
			if asset == "asset" {
				first.Add(1)
			} else if secondCalls.Add(1) == 1 {
				w.WriteHeader(503)
				w.Write([]byte(`{"error":"explicit second ASR failure"}`))
				return
			}
			model := b.Input["expectedModel"]
			json.NewEncoder(w).Encode(map[string]any{"providerId": b.ProviderID, "model": model, "usage": nil, "costUSD": nil, "result": map[string]any{"assetId": asset, "sourceHash": b.Input["sourceHash"], "model": model, "chunks": 1, "cachedChunks": 0, "languages": []string{"zh"}, "segments": []any{map[string]any{"startMs": 0, "endMs": 1000, "text": "明确的ASR夹具", "language": "zh"}}}})
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"providerId": "fixture", "model": "fixture-model", "usage": nil, "costUSD": nil, "result": map[string]any{"reply": `{"message":"明确夹具：只添加字幕，不裁切","proposal":null}`}, "evidence": map[string]any{"frames": []any{}, "sampled": false, "audioAnalyzed": false}})
	}))
	defer server.Close()
	_ = e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("t", 32))
	task, err := e.CreateEditorConversation(req)
	if err != nil {
		t.Fatal(err)
	}
	control(t, e, task, "start")
	task = await(t, e, task.ID, Paused)
	_, err = e.Control(task.ID, Control{Action: "retry", Revision: task.Revision, ProviderID: "speech_b", ProviderModel: "asr-b"})
	if err != nil {
		t.Fatal(err)
	}
	task = await(t, e, task.ID, Succeeded)
	result, err := e.PrepareEditorPlanning(context.Background(), task.ID, req.ProjectID)
	if err != nil || len(result.Project.Cues) != 2 || first.Load() != 1 || secondCalls.Load() != 2 || task.Input.Editor.ProviderID != "fixture" {
		t.Fatal("ASR switch replayed success, replaced text model or lost captions", err)
	}
	if task.Input.Editor.Transcription.Overrides["asr_1"].ProviderID != "speech_b" {
		t.Fatal("failed node binding not saved")
	}
}

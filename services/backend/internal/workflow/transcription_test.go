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

// The provider is explicitly simulated; WAV decoding, persistence and Go
// caption commands are real. This is not supplier-quality acceptance.
func transcriptionFixture(t *testing.T) (*Engine, string, Task, TranscriptionRequest, *atomic.Int32) {
	t.Helper()
	voiceBinaries(t)
	e, root := fixture(t)
	if _, err := e.SaveTemplate(transcriptionDefinition()); err != nil {
		t.Fatal(err)
	}
	calls := &atomic.Int32{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			ToolID string         `json:"toolId"`
			Input  map[string]any `json:"input"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		if request.ToolID == "generate_voice" {
			w.Header().Set("Content-Type", "audio/wav")
			w.Header().Set("X-Auto-Studio-Provider", "fixture")
			w.Header().Set("X-Auto-Studio-Model", "fixture-voice")
			w.Write(waveFixture())
			return
		}
		calls.Add(1)
		if request.ToolID != "transcribe_audio" || request.Input["assetId"] != "voice_asset" || request.Input["sourceHash"] != digest(waveFixture()) || request.Input["language"] != "zh" {
			t.Error("server did not construct bounded source input", request)
		}
		json.NewEncoder(w).Encode(map[string]any{"providerId": "asr_fixture", "model": "timestamp-fixture", "usage": nil, "costUSD": nil, "result": map[string]any{
			"assetId": "voice_asset", "sourceHash": digest(waveFixture()), "segments": []editor.TranscriptSegment{{StartMS: 50, EndMS: 450, Text: "真实时间戳映射测试夹具", Language: "zh"}}, "languages": []string{"zh"}, "chunks": 1, "cachedChunks": 0, "model": "timestamp-fixture",
		}})
	}))
	t.Cleanup(server.Close)
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	source, err := e.CreateAgent(AgentRequest{WorkflowID: "voice-narration", ProjectID: "prj_test", RequestID: "voice-source", Mode: "copilot", Article: "Explicit audio fixture", ProviderID: "fixture", TargetSeconds: 10, Voice: "fixture", Speed: 1})
	if err != nil {
		t.Fatal(err)
	}
	source = await(t, e, control(t, e, source, "start").ID, Waiting)
	source = await(t, e, control(t, e, source, "approve").ID, Succeeded)
	file := filepath.Join(root, "projects/prj_test/project.json")
	data, _ := os.ReadFile(file)
	var p editor.Project
	if err = json.Unmarshal(data, &p); err != nil {
		t.Fatal(err)
	}
	audio := filepath.Join(e.directory, "projects/prj_test/imported.wav")
	if err = os.WriteFile(audio, waveFixture(), 0600); err != nil {
		t.Fatal(err)
	}
	p.Assets = []editor.Asset{{ID: "voice_asset", Kind: "audio", Name: "Imported fixture", Path: audio, Origin: "imported", Status: "ready", HasAudio: true, DurationMS: 500, ContentSHA256: digest(waveFixture())}}
	p.Clips = []editor.Clip{
		{ID: "left", AssetID: "voice_asset", Track: "audio", SourceOutMS: 250, TimelineInMS: 1000, Volume: 1, AudioStatus: "native"},
		{ID: "right", AssetID: "voice_asset", Track: "audio", SourceInMS: 250, SourceOutMS: 500, Volume: 1, AudioStatus: "native"},
	}
	data, _ = json.Marshal(p)
	if err = os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	return e, root, source, TranscriptionRequest{Revision: source.Revision, NodeID: "voice", RequestID: "transcription-test", ProviderID: "asr_fixture", AssetID: "voice_asset", Language: "zh"}, calls
}

func TestReviewedVoiceTranscriptionPreviewMappingAndRestart(t *testing.T) {
	e, root, source, req, calls := transcriptionFixture(t)
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	task, err := e.CreateTranscription(context.Background(), source.ID, req)
	if err != nil {
		t.Fatal(err)
	}
	if task.State != Pending || calls.Load() != 0 || !validVoiceSource(task.Input.Agent) || task.Input.ProjectSHA256 == source.Input.ProjectSHA256 {
		t.Fatal("creation did not bind current imported project")
	}
	again, err := e.CreateTranscription(context.Background(), source.ID, req)
	if err != nil || again.ID != task.ID {
		t.Fatal("idempotency lost", err)
	}
	wrong := req
	wrong.Language = "en"
	if _, err = e.CreateTranscription(context.Background(), source.ID, wrong); err == nil {
		t.Fatal("idempotent parameters changed")
	}
	task = await(t, e, control(t, e, task, "start").ID, Waiting)
	if _, err = e.PrepareTranscript(context.Background(), task.ID, "transcript", "prj_test"); err == nil {
		t.Fatal("unreviewed subtitles accepted")
	}
	task = await(t, e, control(t, e, task, "approve").ID, Succeeded)
	if _, err = e.PrepareTranscript(context.Background(), task.ID, "transcript", "other"); err == nil {
		t.Fatal("cross-project application accepted")
	}
	if _, err = e.PrepareTranscript(context.Background(), task.ID, "report", "prj_test"); err == nil {
		t.Fatal("non-transcript output accepted")
	}
	result, err := e.PrepareTranscript(context.Background(), task.ID, "transcript", "prj_test")
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Cues) != 2 || len(result.Operations) != 2 || result.Project.Cues[0].OffsetMS != 50 || result.Project.Cues[0].DurationMS != 200 || result.Project.Cues[1].OffsetMS != 0 || result.Project.Cues[1].DurationMS != 200 {
		t.Fatal("trim/split mapping lost", result.Project.Cues)
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("detached preparation wrote project")
	}
	e.Close()
	next, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	saved, err := next.Get(task.ID)
	if err != nil || saved.State != Succeeded || saved.Input.Agent.VoiceSource.TaskID != source.ID || calls.Load() != 1 {
		t.Fatal("restart lost source or replayed request", err)
	}
	if _, err = next.PrepareTranscript(context.Background(), task.ID, "transcript", "prj_test"); err != nil {
		t.Fatal(err)
	}
	corrupt := waveFixture()
	corrupt[len(corrupt)-1] = 1
	if err = os.WriteFile(filepath.Join(root, "projects/prj_test/imported.wav"), corrupt, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = next.PrepareTranscript(context.Background(), task.ID, "transcript", "prj_test"); err == nil {
		t.Fatal("changed audio accepted")
	}
	if calls.Load() != 1 {
		t.Fatal("preview resent ASR")
	}
}

func TestTranscriptionRejectsUntrustedSourceAndExternalAudio(t *testing.T) {
	e, root, source, req, calls := transcriptionFixture(t)
	for _, change := range []func(*TranscriptionRequest){
		func(r *TranscriptionRequest) { r.Revision-- }, func(r *TranscriptionRequest) { r.NodeID = "report" }, func(r *TranscriptionRequest) { r.AssetID = "missing" }, func(r *TranscriptionRequest) { r.Language = "invented_language" },
	} {
		wrong := req
		change(&wrong)
		if _, err := e.CreateTranscription(context.Background(), source.ID, wrong); err == nil {
			t.Fatal("invalid source accepted", wrong)
		}
	}
	audio := filepath.Join(root, "projects/prj_test/imported.wav")
	outside := filepath.Join(root, "outside.wav")
	if err := os.Rename(audio, outside); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, audio); err != nil {
		t.Fatal(err)
	}
	if _, err := e.CreateTranscription(context.Background(), source.ID, req); err == nil {
		t.Fatal("symlink accepted")
	}
	if calls.Load() != 0 {
		t.Fatal("invalid creation contacted ASR")
	}
}

package workflow

import (
	"auto-studio/backend/internal/editor"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestArticleProductionResumesOnlyFailedStageAndPreparesOneTimeline(t *testing.T) {
	voiceBinaries(t)
	e, _ := fixture(t)
	root := e.directory
	req := AgentRequest{
		WorkflowID: articleProductionID, ProjectID: "prj_test", RequestID: "article-production-fixture",
		Mode: "auto", Article: "original input differs from narration", TargetSeconds: 10,
		ProviderID: "fixture", VoiceProviderID: "voice-fixture", ASRProviderID: "asr-fixture",
		Voice: "narrator", Speed: 1, Language: "en",
	}
	t.Setenv("AUTO_STUDIO_ARTICLE_PRODUCTION", "0")
	if _, err := e.CreateAgent(req); err == nil {
		t.Fatal("compatibility guard allowed new task")
	}
	t.Setenv("AUTO_STUDIO_ARTICLE_PRODUCTION", "1")

	ctx := context.Background()
	p, _, err := readProject(root, req.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	var picture bytes.Buffer
	if err = png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 32, 32))); err != nil {
		t.Fatal(err)
	}
	picturePath := filepath.Join(p.Directory, "picture.png")
	if err = os.WriteFile(picturePath, picture.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	p.Assets = append(p.Assets, editor.Asset{ID: "picture", Kind: "image", Path: picturePath, Name: "picture.png", Status: "ready", Width: 32, Height: 32, DurationMS: 5000, ContentSHA256: digest(picture.Bytes())})
	writeAssemblyProject(t, p)
	projectPath := filepath.Join(p.Directory, "project.json")
	original, err := os.ReadFile(projectPath)
	if err != nil {
		t.Fatal(err)
	}

	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var body struct {
			ToolID     string         `json:"toolId"`
			ProviderID string         `json:"providerId"`
			Input      map[string]any `json:"input"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("invalid request")
			w.WriteHeader(400)
			return
		}
		switch body.ToolID {
		case "generate_script":
			w.Write([]byte(scriptReceipt))
		case "generate_storyboard":
			w.Write([]byte(boardReceipt))
		case "generate_voice":
			if body.ProviderID != "voice-fixture" || body.Input["text"] != "fixture" || body.Input["voice"] != "narrator" {
				t.Error("TTS did not use the validated narration and saved service", body)
			}
			w.Header().Set("Content-Type", "audio/wav")
			w.Header().Set("X-Auto-Studio-Provider", body.ProviderID)
			w.Header().Set("X-Auto-Studio-Model", "voice-model")
			w.Write(waveFixture())
		case "transcribe_audio":
			file, _ := body.Input["mediaPath"].(string)
			voice, err := os.ReadFile(file)
			if filepath.Dir(file) != filepath.Join(p.Directory, ".analysis") || err != nil || !bytes.Equal(voice, waveFixture()) ||
				body.Input["sourceHash"] != digest(voice) || body.Input["language"] != "en" {
				t.Error("ASR did not use the verified project copy with selected language", body)
			}
			if body.ProviderID == "asr-fixture" {
				w.WriteHeader(422)
				w.Write([]byte(`{"error":"fixture outage"}`))
				return
			}
			if body.ProviderID != "asr-replacement" {
				t.Error("ASR did not switch to the explicit service", body.ProviderID)
			}
			w.Write([]byte(`{"result":{"assetId":"` + body.Input["assetId"].(string) + `","sourceHash":"` + digest(voice) + `","model":"asr-model","chunks":1,"cachedChunks":0,"languages":["en"],"segments":[{"startMs":100,"endMs":400,"text":"fixture","language":"en"}]},"providerId":"asr-replacement","model":"asr-model","usage":null,"costUSD":null}`))
		default:
			t.Error("unexpected tool", body.ToolID)
		}
	}))
	defer server.Close()
	configure := func(e *Engine) {
		t.Helper()
		if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
			t.Fatal(err)
		}
	}
	configure(e)
	task, err := e.CreateAgent(req)
	if err != nil {
		t.Fatal(err)
	}
	task = await(t, e, control(t, e, task, "start").ID, Paused)
	if calls.Load() != 4 || task.Steps[4].State != Succeeded || !task.Steps[5].RequiresRetry {
		t.Fatal("failed ASR did not preserve the narration", task.Steps)
	}
	voiceOutput := task.Steps[4].Output
	e.Close()

	t.Setenv("AUTO_STUDIO_ARTICLE_PRODUCTION", "0")
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	configure(reopened)
	if calls.Load() != 4 {
		t.Fatal("reopening replayed a model stage")
	}
	if _, err = reopened.Control(task.ID, Control{Action: "retry", Revision: task.Revision, ProviderID: "asr-replacement"}); err != nil {
		t.Fatal(err)
	}
	task = await(t, reopened, task.ID, Succeeded)
	if calls.Load() != 5 || !sameReceipt(task.Steps[4].Output, voiceOutput) ||
		len(task.Approvals) != 2 || len(task.Input.Agent.Production.Overrides) != 1 || task.Input.Agent.Production.Overrides["transcript"] != "asr-replacement" {
		t.Fatal("completion corrupted earlier stage receipts", task.Steps)
	}
	leftovers, err := filepath.Glob(filepath.Join(p.Directory, ".analysis", "article-voice-*.wav"))
	if len(leftovers) != 0 || err != nil {
		t.Fatal("ASR left project staging copies", leftovers, err)
	}
	options, err := reopened.Assembly(ctx, task.ID, "transcript", p.ID)
	if err != nil {
		t.Fatal(err)
	}
	assembly := AssemblyRequest{
		ProjectID: p.ID, NodeID: "transcript", Revision: options.TaskRevision,
		ProjectSHA256: options.ProjectSHA256, VoiceCopyID: "article-voice-test",
		Shots: []AssemblySelection{{SegmentID: "s1", AssetID: "picture", DurationMS: 500}},
	}
	compiled, err := reopened.PrepareAssembly(ctx, task.ID, assembly)
	if err != nil {
		t.Fatal(err)
	}
	if len(compiled.Project.Clips) != 2 || len(compiled.Project.Cues) != 1 || len(compiled.Project.Assets) != 2 {
		t.Fatal("article did not compile matching video, audio and captions")
	}
	if compiled.Project.Cues[0].Text != "fixture" || compiled.Project.Cues[0].DurationMS != 300 {
		t.Fatal("ASR timestamps were not applied", compiled.Project.Cues[0])
	}
	if actual, err := os.ReadFile(projectPath); err != nil || !bytes.Equal(actual, original) {
		t.Fatal("detached prepare changed the saved project", err)
	}
	assembly.VerifyOnly = true
	if _, err = reopened.PrepareAssembly(ctx, task.ID, assembly); err != nil {
		t.Fatal(err)
	}
	voiceCopy := filepath.Join(p.Directory, "imports", assembly.VoiceCopyID+".wav")
	if err = os.WriteFile(voiceCopy, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = reopened.PrepareAssembly(ctx, task.ID, assembly); err == nil {
		t.Fatal("accepted a modified voice copy at commit")
	}
	if calls.Load() != 5 {
		t.Fatal("assembly sent a model request")
	}
}

package workflow

import (
	"auto-studio/backend/internal/editor"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Explicit simulated model receipts, real generated WAV/PNG, persistent engine,
// direct human approvals, content hashes and atomic EDL engine.
func assemblyFixture(t *testing.T) (*Engine, string, Task, *atomic.Int32) {
	t.Helper()
	voiceBinaries(t)
	e, root := fixture(t)
	root = e.directory
	calls := &atomic.Int32{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ToolID string         `json:"toolId"`
			Input  map[string]any `json:"input"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("invalid request")
			return
		}
		calls.Add(1)
		switch body.ToolID {
		case "generate_script":
			w.Write([]byte(`{"result":{"title":"fixture","summary":"fixture","narration":"first\nsecond","segments":[{"id":"s1","text":"first","visual":"first","durationMs":2000},{"id":"s2","text":"second","visual":"second","durationMs":8000}]},"providerId":"fixture","model":"fixture","usage":null,"costUSD":null}`))
		case "generate_storyboard":
			w.Write([]byte(`{"result":{"summary":"fixture","shots":[{"segmentId":"s1","description":"first","narration":"first","durationMs":2000},{"segmentId":"s2","description":"second","narration":"second","durationMs":8000}]},"providerId":"fixture","model":"fixture","usage":null,"costUSD":null}`))
		case "generate_voice":
			w.Header().Set("Content-Type", "audio/wav")
			w.Header().Set("X-Auto-Studio-Provider", "fixture")
			w.Header().Set("X-Auto-Studio-Model", "fixture")
			w.Write(waveFixture())
		case "transcribe_audio":
			w.Write([]byte(`{"result":{"assetId":"voice_asset","sourceHash":"` + digest(waveFixture()) + `","model":"fixture","chunks":1,"cachedChunks":0,"languages":["en"],"segments":[{"startMs":100,"endMs":200,"text":"first","language":"en"},{"startMs":250,"endMs":450,"text":"second","language":"en"}]},"providerId":"fixture","model":"fixture","usage":null,"costUSD":null}`))
		default:
			t.Error("unexpected tool", body.ToolID)
		}
	}))
	t.Cleanup(server.Close)
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	planning, err := e.CreateAgent(AgentRequest{ProjectID: "prj_test", RequestID: "assembly-plan", Mode: "copilot", Article: "explicit fixture article", ProviderID: "fixture", TargetSeconds: 10})
	if err != nil {
		t.Fatal(err)
	}
	planning = await(t, e, control(t, e, planning, "start").ID, Waiting, 15*time.Second)
	planning = await(t, e, control(t, e, planning, "approve").ID, Succeeded, 15*time.Second)
	voice, err := e.CreateNarration(planning.ID, NarrationRequest{Revision: planning.Revision, NodeID: "script", RequestID: "assembly-voice", ProviderID: "fixture", Voice: "fixture", Speed: 1})
	if err != nil {
		t.Fatal(err)
	}
	voice = await(t, e, control(t, e, voice, "start").ID, Waiting, 15*time.Second)
	voice = await(t, e, control(t, e, voice, "approve").ID, Succeeded, 15*time.Second)
	p, _, err := readProject(root, "prj_test")
	if err != nil {
		t.Fatal(err)
	}
	audioPath := filepath.Join(p.Directory, "voice.wav")
	if err = os.WriteFile(audioPath, waveFixture(), 0600); err != nil {
		t.Fatal(err)
	}
	p.Assets = []editor.Asset{{ID: "voice_asset", Kind: "audio", Path: audioPath, Name: "fixture.wav", DurationMS: 500, HasAudio: true, Status: "ready", ContentSHA256: digest(waveFixture())}}
	p.Clips = []editor.Clip{{ID: "voice_clip", AssetID: "voice_asset", Track: "audio", SourceOutMS: 500, Volume: 1, CropX: .5, CropY: .5, AudioStatus: "native"}}
	for _, assetID := range []string{"image_one", "image_two"} {
		img := image.NewRGBA(image.Rect(0, 0, 64, 32))
		img.Set(0, 0, color.RGBA{G: 255, A: 255})
		var buffer bytes.Buffer
		if err = png.Encode(&buffer, img); err != nil {
			t.Fatal(err)
		}
		imagePath := filepath.Join(p.Directory, assetID+".png")
		if err = os.WriteFile(imagePath, buffer.Bytes(), 0600); err != nil {
			t.Fatal(err)
		}
		p.Assets = append(p.Assets, editor.Asset{ID: assetID, Kind: "image", Path: imagePath, Name: assetID + ".png", DurationMS: 5000, Width: 64, Height: 32, Status: "ready", ContentSHA256: digest(buffer.Bytes())})
		p.Clips = append(p.Clips, editor.Clip{ID: assetID + "_clip", AssetID: assetID, Track: "video", TimelineInMS: float64(len(p.Clips)-1) * 5000, SourceOutMS: 5000, CropX: .5, CropY: .5, AudioStatus: "none"})
	}
	writeAssemblyProject(t, p)
	if _, err = e.SaveTemplate(transcriptionDefinition()); err != nil {
		t.Fatal(err)
	}
	transcript, err := e.CreateTranscription(context.Background(), voice.ID, TranscriptionRequest{Revision: voice.Revision, NodeID: "voice", RequestID: "assembly-asr", ProviderID: "fixture", AssetID: "voice_asset", Language: "en"})
	if err != nil {
		t.Fatal(err)
	}
	transcript = await(t, e, control(t, e, transcript, "start").ID, Waiting, 15*time.Second)
	transcript = await(t, e, control(t, e, transcript, "approve").ID, Succeeded, 15*time.Second)
	return e, root, transcript, calls
}

func writeAssemblyProject(t *testing.T, p editor.Project) {
	t.Helper()
	data, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(p.Directory, "project.json"), data, 0600); err != nil {
		t.Fatal(err)
	}
}
func assemblyRequest(t *testing.T, e *Engine, task Task) AssemblyRequest {
	t.Helper()
	options, err := e.Assembly(context.Background(), task.ID, "transcript", "prj_test")
	if err != nil {
		t.Fatal(err)
	}
	if options.DurationMS != 500 || options.Shots[0].DurationMS != 100 || options.Shots[1].DurationMS != 400 {
		t.Fatal("not measured proportional timing", options)
	}
	return AssemblyRequest{ProjectID: "prj_test", NodeID: "transcript", Revision: options.TaskRevision, ProjectSHA256: options.ProjectSHA256, Shots: []AssemblySelection{{"s1", "image_one", 100}, {"s2", "image_two", 400}}}
}

func TestAssemblyDetachedReviewProvenanceAndManualCaptions(t *testing.T) {
	e, root, task, calls := assemblyFixture(t)
	req := assemblyRequest(t, e, task)
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	result, err := e.PrepareAssembly(context.Background(), task.ID, req)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Clips) != 3 || len(result.Project.Cues) != 2 || len(result.Operations) != 6 {
		t.Fatal("incomplete assembly", result)
	}
	if result.Project.Clips[0].ID != "voice_clip" || result.Project.Clips[1].Duration() != 100 || result.Project.Clips[2].TimelineInMS != 100 || result.Project.Clips[2].Duration() != 400 {
		t.Fatal("bad placement", result.Project.Clips)
	}
	if !bytes.Contains(result.Operations[0].Parameters, []byte(`"productionSource"`)) {
		t.Fatal("source audit lost")
	}
	after, _ := os.ReadFile(file)
	if !bytes.Equal(before, after) || calls.Load() != 4 {
		t.Fatal("preparation saved or replayed models")
	}
	// Human correction and style survive. No duplicate ASR text is appended.
	p := result.Project
	p.Revision++
	p.Cues[0].Text = "manually corrected"
	p.Cues[0].ManualProof = true
	p.Cues[0].Style = json.RawMessage(`{"fontFamily":"sans-serif","fontSize":32,"color":"#ffffff","background":"#000000","position":"bottom","maxLines":2}`)
	writeAssemblyProject(t, p)
	if _, err = e.PrepareAssembly(context.Background(), task.ID, req); err == nil {
		t.Fatal("old project hash accepted")
	}
	req = assemblyRequest(t, e, task)
	e.Close()
	next, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	result, err = next.PrepareAssembly(context.Background(), task.ID, req)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(p.Cues, result.Project.Cues) || calls.Load() != 4 {
		t.Fatal("manual captions lost or model replayed")
	}
}

func TestAssemblyRefusesConflictsAndInvalidTiming(t *testing.T) {
	e, root, task, _ := assemblyFixture(t)
	p, _, _ := readProject(root, "prj_test")
	for name, mutate := range map[string]func(*editor.Project){
		"locked": func(p *editor.Project) { p.Clips[1].Locked = true },
		"attached-image-audio": func(p *editor.Project) {
			p.Clips[1].ImportedAudioAssetID = "voice_asset"
			p.Clips[1].AudioStatus = "imported"
		},
		"must-keep":  func(p *editor.Project) { p.Clips[1].MustKeep = true },
		"unselected": func(p *editor.Project) { p.Clips[1].AssetID = "unselected" },
		"image-caption": func(p *editor.Project) {
			p.Cues = []editor.Cue{{ID: "manual", ClipID: p.Clips[1].ID, Text: "keep", ManualProof: true}}
		},
		"trimmed-voice":   func(p *editor.Project) { p.Clips[0].SourceInMS = 100 },
		"offset-voice":    func(p *editor.Project) { p.Clips[0].TimelineInMS = 100 },
		"duplicate-voice": func(p *editor.Project) { c := p.Clips[0]; c.ID = "duplicate"; p.Clips = append(p.Clips, c) },
		"long-audio": func(p *editor.Project) {
			c := p.Clips[0]
			c.ID = "music"
			c.AssetID = "other"
			c.SourceOutMS = 2000
			p.Clips = append(p.Clips, c)
		},
	} {
		t.Run(name, func(t *testing.T) {
			copy := copyValue(p)
			mutate(&copy)
			writeAssemblyProject(t, copy)
			options, err := e.Assembly(context.Background(), task.ID, "transcript", "prj_test")
			if err != nil {
				return
			}
			req := AssemblyRequest{ProjectID: "prj_test", NodeID: "transcript", Revision: task.Revision, ProjectSHA256: options.ProjectSHA256, Shots: []AssemblySelection{{"s1", "image_one", 100}, {"s2", "image_two", 400}}}
			if _, err = e.PrepareAssembly(context.Background(), task.ID, req); err == nil {
				t.Fatal("conflict accepted")
			}
		})
	}
	writeAssemblyProject(t, p)
	for name, mutate := range map[string]func(*AssemblyRequest){
		"total":         func(r *AssemblyRequest) { r.Shots[1].DurationMS = 900 },
		"order":         func(r *AssemblyRequest) { r.Shots[1].SegmentID = "s1" },
		"missing-shot":  func(r *AssemblyRequest) { r.Shots = r.Shots[:1] },
		"wrong-project": func(r *AssemblyRequest) { r.ProjectID = "other" },
		"wrong-node":    func(r *AssemblyRequest) { r.NodeID = "review" },
		"revision":      func(r *AssemblyRequest) { r.Revision-- },
		"min-duration":  func(r *AssemblyRequest) { r.Shots[0].DurationMS = 99; r.Shots[1].DurationMS = 401 },
	} {
		t.Run(name, func(t *testing.T) {
			req := assemblyRequest(t, e, task)
			mutate(&req)
			if _, err := e.PrepareAssembly(context.Background(), task.ID, req); err == nil {
				t.Fatal("invalid request accepted")
			}
		})
	}
}

func TestAssemblyRejectsChangedImagesAndReviewReceipts(t *testing.T) {
	e, root, task, calls := assemblyFixture(t)
	req := assemblyRequest(t, e, task)
	p, _, _ := readProject(root, "prj_test")
	imagePath := p.Assets[1].Path
	original, _ := os.ReadFile(imagePath)
	if err := os.WriteFile(imagePath, append(original, 1), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.PrepareAssembly(context.Background(), task.ID, req); err == nil {
		t.Fatal("changed bytes accepted")
	}
	outside := filepath.Join(root, "outside.png")
	os.WriteFile(outside, original, 0600)
	os.Remove(imagePath)
	if err := os.Symlink(outside, imagePath); err != nil {
		t.Fatal(err)
	}
	if _, err := e.PrepareAssembly(context.Background(), task.ID, req); err == nil {
		t.Fatal("symlink accepted")
	}
	os.Remove(imagePath)
	os.WriteFile(imagePath, original, 0600)
	voice, _ := e.Get(task.Input.Agent.VoiceSource.TaskID)
	planning, _ := e.Get(voice.Input.Agent.ScriptSource.TaskID)
	planning.Steps[3].Output = json.RawMessage(`{"approved":true,"checks":{}}`)
	e.mu.Lock()
	err := e.save(planning)
	e.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = e.PrepareAssembly(context.Background(), task.ID, req); err == nil {
		t.Fatal("broken review accepted")
	}
	if calls.Load() != 4 {
		t.Fatal("local preparation sent model request")
	}
}

package workflow

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
)

func waveFixture() []byte {
	data := make([]byte, 44+16000)
	copy(data, "RIFF")
	binary.LittleEndian.PutUint32(data[4:], uint32(len(data)-8))
	copy(data[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(data[16:], 16)
	binary.LittleEndian.PutUint16(data[20:], 1)
	binary.LittleEndian.PutUint16(data[22:], 1)
	binary.LittleEndian.PutUint32(data[24:], 16000)
	binary.LittleEndian.PutUint32(data[28:], 32000)
	binary.LittleEndian.PutUint16(data[32:], 2)
	binary.LittleEndian.PutUint16(data[34:], 16)
	copy(data[36:], "data")
	binary.LittleEndian.PutUint32(data[40:], 16000)
	return data
}
func voiceBinaries(t *testing.T) {
	t.Helper()
	root := "../../../.."
	platform, architecture := runtime.GOOS, runtime.GOARCH
	if platform == "windows" {
		platform = "win32"
	}
	if architecture == "amd64" {
		architecture = "x64"
	}
	for _, name := range []string{"ffmpeg", "ffprobe"} {
		binaryName := name
		if runtime.GOOS == "windows" {
			binaryName += ".exe"
		}
		file := filepath.Join(root, "node_modules", "ffmpeg-static", binaryName)
		if name == "ffprobe" {
			file = filepath.Join(root, "node_modules", "ffprobe-static", "bin", platform, architecture, binaryName)
		}
		if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() {
			absolute, _ := filepath.Abs(file)
			t.Setenv("AUTO_STUDIO_"+strings.ToUpper(name), absolute)
		}
	}
}
func TestVoicePersistedArtifactReviewReopenAndTamperRejection(t *testing.T) {
	voiceBinaries(t)
	e, root := fixture(t)
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer r.Body.Close()
		io.Copy(io.Discard, r.Body)
		calls.Add(1)
		w.Header().Set("Content-Type", "audio/wav")
		w.Header().Set("X-Auto-Studio-Provider", "fixture")
		w.Header().Set("X-Auto-Studio-Model", "fixture-voice")
		w.Write(waveFixture())
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	req := AgentRequest{WorkflowID: "voice-narration", ProjectID: "prj_test", RequestID: "voice-test", Mode: "copilot", Article: "Explicit speech fixture", ProviderID: "fixture", TargetSeconds: 10, Voice: "fixture_voice", Speed: 1}
	before, _ := os.ReadFile(filepath.Join(root, "projects/prj_test/project.json"))
	task, err := e.CreateAgent(req)
	if err != nil {
		t.Fatal(err)
	}
	task = await(t, e, control(t, e, task, "start").ID, Waiting)
	var receipt voiceReceipt
	if err = json.Unmarshal(task.Steps[1].Output, &receipt); err != nil {
		t.Fatal(err)
	}
	if receipt.Result.DurationMS != 500 || receipt.Usage != nil || receipt.CostUSD != nil || calls.Load() != 1 {
		t.Fatal(receipt, calls.Load())
	}
	audio, err := e.VoiceAudio(task.ID, "voice")
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(audio)
	audio.Close()
	if !bytes.Equal(data, waveFixture()) {
		t.Fatal("audio changed")
	}
	task = await(t, e, control(t, e, task, "approve").ID, Succeeded)
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	audio, err = reopened.VoiceAudio(task.ID, "voice")
	if err != nil {
		t.Fatal(err)
	}
	audio.Close()
	file := filepath.Join(root, "production/media", receipt.Result.ArtifactID+".wav")
	corrupt := waveFixture()
	corrupt[len(corrupt)-1] = 1
	os.WriteFile(file, corrupt, 0600)
	if f, err := reopened.VoiceAudio(task.ID, "voice"); err == nil {
		f.Close()
		t.Fatal("corruption accepted")
	}
	os.Remove(file)
	os.Symlink(filepath.Join(root, "projects/prj_test/project.json"), file)
	if f, err := reopened.VoiceAudio(task.ID, "voice"); err == nil {
		f.Close()
		t.Fatal("symlink accepted")
	}
	after, _ := os.ReadFile(filepath.Join(root, "projects/prj_test/project.json"))
	if !bytes.Equal(before, after) || calls.Load() != 1 {
		t.Fatal("project changed or call replayed")
	}
}
func TestVoiceInvalidSessionsAndBrokenAudioNeverPublish(t *testing.T) {
	voiceBinaries(t)
	e, root := fixture(t)
	req := AgentRequest{WorkflowID: "voice-narration", ProjectID: "prj_test", RequestID: "voice-invalid", Mode: "assistant", Article: "Fixture", ProviderID: "fixture", TargetSeconds: 10, Voice: "fixture", Speed: 1}
	if _, err := e.CreateAgent(req); err == nil {
		t.Fatal("assistant executed paid tool")
	}
	req.Mode = "copilot"
	req.Speed = 0
	if _, err := e.CreateAgent(req); err == nil {
		t.Fatal("invalid speed")
	}
	req.Speed = 1
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "audio/wav")
		w.Header().Set("X-Auto-Studio-Provider", "fixture")
		w.Header().Set("X-Auto-Studio-Model", "fixture")
		w.Write(bytes.Repeat([]byte("bad audio"), 10))
	}))
	defer server.Close()
	e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32))
	task, err := e.CreateAgent(req)
	if err != nil {
		t.Fatal(err)
	}
	task = await(t, e, control(t, e, task, "start").ID, Paused)
	if !task.Steps[1].RequiresRetry {
		t.Fatal("must require manual retry")
	}
	files, _ := filepath.Glob(filepath.Join(root, "production/media", "*"))
	if len(files) != 0 {
		t.Fatal("partial audio published", files)
	}
}

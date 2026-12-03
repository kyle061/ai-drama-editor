package workflow

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func pngFixture(t *testing.T) []byte {
	t.Helper()
	var out bytes.Buffer
	if err := png.Encode(&out, image.NewRGBA(image.Rect(0, 0, 1024, 1024))); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}
func TestImagePersistedDecodedApprovalReopenAndTamper(t *testing.T) {
	e, root := fixture(t)
	if _, err := e.SaveTemplate(imageDefinition()); err != nil {
		t.Fatal(err)
	}
	pngBytes := pngFixture(t)
	var calls atomic.Int32
	supplier := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		defer r.Body.Close()
		if r.Header.Get("Authorization") != "Bearer "+strings.Repeat("x", 32) {
			t.Error("private auth missing")
		}
		var input struct {
			ToolID string            `json:"toolId"`
			Input  map[string]string `json:"input"`
		}
		json.NewDecoder(r.Body).Decode(&input)
		if input.ToolID != "generate_image" || !strings.Contains(input.Input["prompt"], "explicit fixture") {
			t.Error("invalid tool request")
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("X-Auto-Studio-Model", "gpt-image-2")
		w.Header().Set("X-Auto-Studio-Provider", "fixture")
		w.Header().Set("X-Auto-Studio-Usage", url.PathEscape(`{"inputTokens":12,"outputTokens":20}`))
		w.Write(pngBytes)
	}))
	defer supplier.Close()
	if err := e.ConfigureBridge(supplier.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	req := AgentRequest{WorkflowID: "gpt-image", ProjectID: "prj_test", RequestID: "image-fixture", Mode: "copilot", Article: "explicit fixture", ProviderID: "fixture", TargetSeconds: 10}
	assistant := req
	assistant.Mode = "assistant"
	if _, err := e.CreateAgent(assistant); err == nil {
		t.Fatal("assistant generated image")
	}
	before, _ := os.ReadFile(filepath.Join(root, "projects/prj_test/project.json"))
	task, err := e.CreateAgent(req)
	if err != nil {
		t.Fatal(err)
	}
	task = await(t, e, control(t, e, task, "start").ID, Waiting)
	var receipt imageReceipt
	if err = json.Unmarshal(task.Steps[1].Output, &receipt); err != nil {
		t.Fatal(err)
	}
	if receipt.Result.Width != 1024 || receipt.Result.Height != 1024 || receipt.CostUSD != nil || receipt.Usage == nil || calls.Load() != 1 {
		t.Fatal(receipt, calls.Load())
	}
	file, err := e.ImageMedia(task.ID, "image")
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(file)
	file.Close()
	if !bytes.Equal(data, pngBytes) {
		t.Fatal("image changed")
	}
	task = await(t, e, control(t, e, task, "approve").ID, Succeeded)
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	file, err = reopened.ImageMedia(task.ID, "image")
	if err != nil {
		t.Fatal(err)
	}
	file.Close()
	if calls.Load() != 1 {
		t.Fatal("restart regenerated image")
	}
	after, _ := os.ReadFile(filepath.Join(root, "projects/prj_test/project.json"))
	if sha256.Sum256(before) != sha256.Sum256(after) {
		t.Fatal("image generation mutated project")
	}
	target := filepath.Join(root, "production/media", receipt.Result.ArtifactID+".png")
	if err = os.WriteFile(target, bytes.Repeat([]byte("x"), len(pngBytes)), 0600); err != nil {
		t.Fatal(err)
	}
	if file, err = reopened.ImageMedia(task.ID, "image"); err == nil {
		file.Close()
		t.Fatal("tampered image accepted")
	}
}
func TestImageDecoderRejectsWrongDimensionsAndCorruption(t *testing.T) {
	for _, kind := range []string{"dimensions", "crc"} {
		t.Run(kind, func(t *testing.T) {
			e, _ := fixture(t)
			e.SaveTemplate(imageDefinition())
			data := pngFixture(t)
			if kind == "crc" {
				data[len(data)-5] ^= 1
			} else {
				var out bytes.Buffer
				png.Encode(&out, image.NewRGBA(image.Rect(0, 0, 16, 16)))
				data = out.Bytes()
			}
			supplier := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "image/png")
				w.Header().Set("X-Auto-Studio-Model", "gpt-image-2")
				w.Header().Set("X-Auto-Studio-Provider", "fixture")
				w.Header().Set("X-Auto-Studio-Usage", "null")
				w.Write(data)
			}))
			defer supplier.Close()
			e.ConfigureBridge(supplier.URL+"/internal/production-tool", strings.Repeat("x", 32))
			task, err := e.CreateAgent(AgentRequest{WorkflowID: "gpt-image", ProjectID: "prj_test", RequestID: "invalid-image", Mode: "copilot", Article: "explicit fixture", ProviderID: "fixture", TargetSeconds: 10})
			if err != nil {
				t.Fatal(err)
			}
			task = await(t, e, control(t, e, task, "start").ID, Paused)
			if !task.Steps[1].RequiresRetry {
				t.Fatal("invalid image not paused")
			}
		})
	}
}

package httpapi

import (
	"auto-studio/backend/internal/editor"
	"auto-studio/backend/internal/settings"
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"testing"
)

func TestDetachedRenderRoutesRequireServiceSession(t *testing.T) {
	root := t.TempDir()
	store, err := settings.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	renderer, err := editor.NewRenderer(root)
	if err != nil {
		t.Fatal(err)
	}
	defer renderer.Close()
	h := New(Options{Settings: store, Renderer: renderer, Token: "render-test-session"})
	for _, item := range []struct {
		method, path, body, host, token, origin string
		status                                  int
	}{
		{"POST", "/media/prepare-import", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/media/prepare-import", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/media/prepare-import", "{}", "127.0.0.1:3792", "render-test-session", "https://untrusted.example", 403},
		{"POST", "/editor/history", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/editor/history", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/editor/restore-edl", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/editor/restore-edl", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/render-preview", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/render-preview", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/editor/caption-style", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/editor/caption-style", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/editor/captions", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/editor/captions", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/editor/apply", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/editor/apply", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/editor/music-fit", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/editor/music-fit", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/media/inspect", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/media/inspect", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/render-jobs", "not-json", "127.0.0.1:3792", "", "", 401},
		{"POST", "/render-jobs", "not-json", "127.0.0.1:3792", "render-test-session", "https://invalid.example", 403},
		{"POST", "/render-jobs", "{}", "attacker.invalid:3792", "render-test-session", "", 403},
		{"POST", "/render-jobs", "{}", "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/render-jobs", `{"id":"x","edl":{},"assets":[],"directory":"/tmp"}`, "127.0.0.1:3792", "render-test-session", "", 422},
		{"POST", "/render-jobs", string(bytes.Repeat([]byte(" "), 2<<20+1)), "127.0.0.1:3792", "render-test-session", "", 413},
		{"GET", "/render-jobs/missing", "", "127.0.0.1:3792", "", "", 401},
		{"GET", "/render-jobs/missing", "", "127.0.0.1:3792", "render-test-session", "", 404},
		{"POST", "/render-jobs/missing/cancel", "{}", "127.0.0.1:3792", "", "", 401},
		{"POST", "/render-jobs/missing/cancel", "{}", "127.0.0.1:3792", "render-test-session", "", 200},
		{"GET", "/render-jobs/missing", "", "127.0.0.1:3792", "render-test-session", "", 200},
		// Desktop rendering must work with the Go project Store disabled.
		{"GET", "/projects", "", "127.0.0.1:3792", "render-test-session", "", 404},
	} {
		r := httptest.NewRequest(item.method, "http://"+item.host+"/api/v1"+item.path, bytes.NewBufferString(item.body))
		if item.token != "" {
			r.Header.Set("Authorization", "Bearer "+item.token)
		}
		r.Header.Set("Origin", item.origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != item.status {
			t.Fatalf("%s %s expected %d got %d: %s", item.method, item.path, item.status, w.Code, w.Body.String())
		}
	}
}

func TestEndpoints(t *testing.T) {
	h := New()
	r := httptest.NewRecorder()
	h.ServeHTTP(r, httptest.NewRequest("GET", "/api/v1/health", nil))
	if r.Code != 200 {
		t.Fatal(r.Code)
	}
	data, err := os.ReadFile("../../../../packages/edl/fixtures/example.edl.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct {
		body   []byte
		status int
	}{{data, 200}, {[]byte("{}"), 422}, {bytes.Repeat([]byte("x"), 2<<20+1), 413}} {
		r = httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest("POST", "/api/v1/edl/validate", bytes.NewReader(item.body)))
		if r.Code != item.status {
			t.Fatalf("expected %d got %d: %s", item.status, r.Code, r.Body.String())
		}
	}
}

func TestSettingsAreAuthenticatedAndPermissionChecked(t *testing.T) {
	store, err := settings.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := New(Options{Settings: store, Token: "test-only-session-token"})
	call := func(method, route string, body []byte, token, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://127.0.0.1:3792/api/v1"+route, bytes.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	if got := call("GET", "/settings", nil, "", ""); got.Code != 401 {
		t.Fatal(got.Code)
	}
	if got := call("GET", "/settings", nil, "test-only-session-token", "https://example.invalid"); got.Code != 403 {
		t.Fatal(got.Code)
	}
	next := store.Snapshot()
	next.DataScope.ProviderPermissions = map[string]settings.Grant{"openai": {Audio: true}, "compatible": {Text: true}}
	body, _ := json.Marshal(next)
	if got := call("POST", "/settings", body, "test-only-session-token", ""); got.Code != 200 {
		t.Fatal(got.Code, got.Body.String())
	}
	for _, item := range []struct {
		provider, kind string
		status         int
	}{{"openai", "audio", 200}, {"openai", "text", 403}, {"openai", "frames", 403}, {"compatible", "text", 200}, {"compatible", "audio", 403}, {"gemini", "text", 403}} {
		body, _ := json.Marshal(map[string]string{"providerId": item.provider, "kind": item.kind})
		if got := call("POST", "/permissions/check", body, "test-only-session-token", ""); got.Code != item.status {
			t.Fatal(item, got.Code, got.Body.String())
		}
	}
	// Text planning has unknown pricing: even a high, unspent cap must block it.
	budget := 1000.0
	next.BudgetLimit = &budget
	body, _ = json.Marshal(next)
	if got := call("POST", "/settings", body, "test-only-session-token", ""); got.Code != 200 {
		t.Fatal(got.Code, got.Body.String())
	}
	for _, item := range []struct {
		body   string
		status int
	}{
		{`{"providerId":"compatible","kind":"text","operation":"production-planning"}`, 409},
		{`{"providerId":"compatible","kind":"text","operation":"arbitrary"}`, 422},
		{`{"providerId":"openai","kind":"audio","operation":"production-planning"}`, 422},
		{`{"providerId":"openai","kind":"audio","operation":"transcribe-audio"}`, 409},
		{`{"providerId":"compatible","kind":"text","operation":"transcribe-audio"}`, 422},
		{`{"providerId":"openai","kind":"audio"}`, 200},
	} {
		if got := call("POST", "/permissions/check", []byte(item.body), "test-only-session-token", ""); got.Code != item.status {
			t.Fatal(item, got.Code, got.Body.String())
		}
	}
	next.BudgetLimit = nil
	body, _ = json.Marshal(next)
	if got := call("POST", "/settings", body, "test-only-session-token", ""); got.Code != 200 {
		t.Fatal(got.Code)
	}
	if got := call("POST", "/permissions/check", []byte(`{"providerId":"compatible","kind":"text","operation":"production-planning"}`), "test-only-session-token", ""); got.Code != 200 {
		t.Fatal(got.Code, got.Body.String())
	}
	if got := call("POST", "/permissions/check", []byte(`{"providerId":"openai","kind":"audio","operation":"transcribe-audio"}`), "test-only-session-token", ""); got.Code != 200 {
		t.Fatal("ASR audio-only authorization", got.Code, got.Body.String())
	}
	if got := call("POST", "/permissions/check", []byte(`{"providerId":"compatible","kind":"audio","operation":"transcribe-audio"}`), "test-only-session-token", ""); got.Code != 403 {
		t.Fatal("text grant authorized audio", got.Code)
	}
	next.DataScope.ProviderPermissions["compatible"] = settings.Grant{}
	body, _ = json.Marshal(next)
	if got := call("POST", "/settings", body, "test-only-session-token", ""); got.Code != 200 {
		t.Fatal(got.Code)
	}
	if got := call("POST", "/permissions/check", []byte(`{"providerId":"compatible","kind":"text"}`), "test-only-session-token", ""); got.Code != 403 {
		t.Fatal("revocation did not block", got.Code)
	}
	// Speech needs a current explicit capability AND text grant, never just a model name.
	voiceBody := []byte(`{"providerId":"compatible","kind":"text","operation":"generate-voice"}`)
	next.DataScope.ProviderPermissions["compatible"] = settings.Grant{Text: true}
	update := func() {
		body, _ := json.Marshal(next)
		if got := call("POST", "/settings", body, "test-only-session-token", ""); got.Code != 200 {
			t.Fatal(got.Code, got.Body.String())
		}
	}
	checkVoice := func(status int) {
		if got := call("POST", "/permissions/check", voiceBody, "test-only-session-token", ""); got.Code != status {
			t.Fatal("speech permission", got.Code, got.Body.String())
		}
	}
	update()
	checkVoice(403)
	for i := range next.Providers {
		if next.Providers[i].ID == "compatible" {
			next.Providers[i].SupportsSpeech = true
		}
	}
	update()
	checkVoice(200)
	next.BudgetLimit = &budget
	update()
	checkVoice(409)
	next.BudgetLimit = nil
	next.DataScope.ProviderPermissions["compatible"] = settings.Grant{}
	update()
	checkVoice(403)
	// Image capability is explicit and shares the current text grant/budget gate.
	imageBody := []byte(`{"providerId":"compatible","kind":"text","operation":"generate-image"}`)
	checkImage := func(status int) {
		if got := call("POST", "/permissions/check", imageBody, "test-only-session-token", ""); got.Code != status {
			t.Fatal("image permission", got.Code, got.Body.String())
		}
	}
	next.DataScope.ProviderPermissions["compatible"] = settings.Grant{Text: true}
	update()
	checkImage(403)
	for i := range next.Providers {
		if next.Providers[i].ID == "compatible" {
			next.Providers[i].SupportsImageGeneration = true
			next.Providers[i].ImageModel = "gpt-image-2"
		}
	}
	update()
	checkImage(200)
	next.BudgetLimit = &budget
	update()
	checkImage(409)
	next.BudgetLimit = nil
	next.DataScope.ProviderPermissions["compatible"] = settings.Grant{}
	update()
	checkImage(403)

}

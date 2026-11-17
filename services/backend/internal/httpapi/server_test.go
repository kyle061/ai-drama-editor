package httpapi

import (
	"auto-studio/backend/internal/settings"
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"testing"
)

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
	next.DataScope.ProviderPermissions["compatible"] = settings.Grant{}
	body, _ = json.Marshal(next)
	if got := call("POST", "/settings", body, "test-only-session-token", ""); got.Code != 200 {
		t.Fatal(got.Code)
	}
	if got := call("POST", "/permissions/check", []byte(`{"providerId":"compatible","kind":"text"}`), "test-only-session-token", ""); got.Code != 403 {
		t.Fatal("revocation did not block", got.Code)
	}
}

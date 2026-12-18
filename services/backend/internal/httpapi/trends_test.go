package httpapi

import (
	"auto-studio/backend/internal/settings"
	"auto-studio/backend/internal/trends"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAdminTrendRoutesAndCredentialBoundary(t *testing.T) {
	dir := t.TempDir()
	config, _ := settings.Open(dir)
	store, err := trends.Open(dir, config)
	if err != nil {
		t.Fatal(err)
	}
	handler := New(Options{Settings: config, Trends: store, Token: "explicit-admin-token"})
	for _, item := range []struct {
		method, route, body, token, origin string
		status                             int
	}{
		{"GET", "/admin/trends", "", "", "", 401},
		{"GET", "/admin/trends", "", "explicit-admin-token", "https://evil.example", 403},
		{"GET", "/admin/trends", "", "explicit-admin-token", "", 200},
		{"GET", "/admin/trends/sources", "", "explicit-admin-token", "", 200},
		{"POST", "/admin/trends/sources", `{"revision":0,"sources":[],"apiKey":"explicit-not-accepted"}`, "explicit-admin-token", "", 422},
		{"POST", "/admin/trends/sources", `{"revision":0,"sources":[{"id":"x","type":"rss","name":"x","enabled":true,"url":"http://127.0.0.1/feed"}]}`, "explicit-admin-token", "", 422},
		{"POST", "/admin/trends/sources", `{"revision":0,"sources":[]}`, "explicit-admin-token", "", 200},
		{"POST", "/admin/trends/sources", `{"revision":0,"sources":[]}`, "explicit-admin-token", "", 409},
		{"POST", "/admin/trends/items", `{"title":"missing revision","url":"https://example.com"}`, "explicit-admin-token", "", 422},
	} {
		req := httptest.NewRequest(item.method, "http://127.0.0.1:3792/api/v1"+item.route, strings.NewReader(item.body))
		req.Header.Set("Authorization", "Bearer "+item.token)
		req.Header.Set("Origin", item.origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != item.status {
			t.Fatalf("%s %s %d %s", item.method, item.route, w.Code, w.Body.String())
		}
	}
}

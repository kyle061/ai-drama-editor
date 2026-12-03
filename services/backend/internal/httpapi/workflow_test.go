package httpapi

import (
	"auto-studio/backend/internal/settings"
	"auto-studio/backend/internal/workflow"
	"bytes"
	"net/http/httptest"
	"testing"
)

func TestWorkflowRoutesSessionValidationAndUnavailableIsolation(t *testing.T) {
	dir := t.TempDir()
	settingsStore, err := settings.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	engine, err := workflow.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer engine.Close()
	h := New(Options{Settings: settingsStore, Workflows: engine, Token: "workflow-test"})
	for _, item := range []struct {
		method, route, body, token, origin string
		status                             int
	}{
		{"GET", "/production", "", "", "", 401},
		{"GET", "/production", "", "workflow-test", "https://invalid.example", 403},
		{"GET", "/production", "", "workflow-test", "", 200},
		{"POST", "/production/templates", `{"id":"invalid","version":1,"name":"cycle","nodes":[{"id":"a","label":"a","kind":"report","needs":["a"],"timeoutMs":100}]}`, "workflow-test", "", 422},
		{"POST", "/production/templates", string(bytes.Repeat([]byte(" "), (2<<20)+1)), "workflow-test", "", 413},
		{"POST", "/production/tasks", `{"projectId":"../../private","workflowId":"project-readiness","version":1,"requestId":"unsafe"}`, "workflow-test", "", 422},
		{"POST", "/production/tasks", `{"projectId":"x","workflowId":"project-readiness","version":1,"requestId":"unsafe","apiKey":"should-not-be-accepted"}`, "workflow-test", "", 422},
		{"GET", "/production/tasks/missing", "", "workflow-test", "", 404},
		{"GET", "/production/tasks/missing/assembly?projectId=x&nodeId=transcript", "", "", "", 401},
		{"GET", "/production/tasks/missing/assembly?projectId=x&nodeId=transcript", "", "workflow-test", "", 404},
		{"POST", "/production/tasks/missing/prepare-assembly", `{"path":"/tmp/untrusted"}`, "workflow-test", "", 422},
		{"POST", "/production/tasks/missing/prepare-assembly", `{}`, "", "", 401},
		{"POST", "/production/tasks/missing/narration", `{}`, "", "", 401},
		{"POST", "/production/tasks/missing/narration", `{}`, "workflow-test", "", 404},
		{"POST", "/production/tasks/missing/narration", `{"article":"unreviewed"}`, "workflow-test", "", 422},
		{"POST", "/production/tasks/missing/control", `{"action":"approve","revision":1}`, "workflow-test", "", 404},
	} {
		r := httptest.NewRequest(item.method, "http://127.0.0.1:3792/api/v1"+item.route, bytes.NewBufferString(item.body))
		r.Header.Set("Authorization", "Bearer "+item.token)
		r.Header.Set("Origin", item.origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != item.status {
			t.Fatalf("%s %s got %d, expected %d: %s", item.method, item.route, w.Code, item.status, w.Body.String())
		}
	}
	// A failed workflow store is isolated from health/settings/manual editing.
	h = New(Options{Settings: settingsStore, Token: "workflow-test"})
	r := httptest.NewRequest("GET", "http://127.0.0.1:3792/api/v1/production", nil)
	r.Header.Set("Authorization", "Bearer workflow-test")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 503 {
		t.Fatal(w.Code)
	}
	w = httptest.NewRecorder()
	r = httptest.NewRequest("GET", "http://127.0.0.1:3792/api/v1/settings", nil)
	r.Header.Set("Authorization", "Bearer workflow-test")
	h.ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatal("workflow fault disabled settings")
	}
}

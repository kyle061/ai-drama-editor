package httpapi

import (
	"bytes"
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

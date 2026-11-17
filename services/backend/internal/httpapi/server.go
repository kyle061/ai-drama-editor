package httpapi

import (
	"auto-studio/backend/internal/edl"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
)

func New() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/health", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, map[string]any{"service": "backend", "status": "ok", "edlVersion": "2.0.0"})
	})
	mux.HandleFunc("POST /api/v1/edl/validate", func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2<<20))
		if err != nil {
			write(w, 413, map[string]string{"error": "EDL body exceeds limit"})
			return
		}
		doc, err := edl.Validate(data)
		if err != nil {
			write(w, 422, map[string]string{"error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"valid": true, "edl": doc})
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		slog.Info("request", "method", r.Method, "path", r.URL.Path)
		mux.ServeHTTP(w, r)
	})
}
func write(w http.ResponseWriter, status int, body any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

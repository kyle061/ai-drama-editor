package httpapi

import (
	"auto-studio/backend/internal/editor"
	"errors"
	"net/http"
)

func registerRenderer(mux *http.ServeMux, renderer *editor.Renderer, protect func(http.HandlerFunc) http.HandlerFunc) {
	mux.HandleFunc("POST /api/v1/render-jobs", protect(func(w http.ResponseWriter, r *http.Request) {
		var body editor.RenderRequest
		if err := decode(w, r, &body); err != nil {
			var size *http.MaxBytesError
			status := http.StatusUnprocessableEntity
			if errors.As(err, &size) {
				status = http.StatusRequestEntityTooLarge
			}
			write(w, status, map[string]string{"code": "render_input", "error": "无效的导出快照或内容过大"})
			return
		}
		value, err := renderer.Start(body)
		if err != nil {
			write(w, 422, map[string]string{"code": "render_input", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("GET /api/v1/render-jobs/{id}", protect(func(w http.ResponseWriter, r *http.Request) {
		value, err := renderer.Get(r.PathValue("id"))
		if err != nil {
			write(w, 404, map[string]string{"code": "render_missing", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("POST /api/v1/render-jobs/{id}/cancel", protect(func(w http.ResponseWriter, r *http.Request) {
		value, err := renderer.Cancel(r.Context(), r.PathValue("id"))
		if err != nil {
			write(w, 400, map[string]string{"code": "render_cancel", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
}

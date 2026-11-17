package httpapi

import (
	"auto-studio/backend/internal/editor"
	"errors"
	"net/http"
)

func registerRenderer(mux *http.ServeMux, renderer *editor.Renderer, protect func(http.HandlerFunc) http.HandlerFunc) {
	mux.HandleFunc("POST /api/v1/media/prepare-import", protect(func(w http.ResponseWriter, r *http.Request) {
		var body editor.ImportRequest
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "import_input", "error": "无效的导入快照"})
			return
		}
		value, err := renderer.PrepareImport(r.Context(), body)
		if err != nil {
			write(w, 422, map[string]string{"code": "import_input", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("POST /api/v1/render-preview", protect(func(w http.ResponseWriter, r *http.Request) {
		var body editor.RenderPreviewRequest
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "preview_input", "error": "无效的导出预览请求"})
			return
		}
		value, err := renderer.Preview(r.Context(), body)
		if err != nil {
			write(w, 422, map[string]string{"code": "preview_input", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("POST /api/v1/media/inspect", protect(func(w http.ResponseWriter, r *http.Request) {
		var body editor.InspectRequest
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "media_input", "error": "无效的媒体登记请求"})
			return
		}
		value, err := renderer.Inspect(r.Context(), body)
		if err != nil {
			write(w, 422, map[string]string{"code": "media_input", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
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

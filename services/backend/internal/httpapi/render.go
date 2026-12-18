package httpapi

import (
	"auto-studio/backend/internal/editor"
	"context"
	"errors"
	"net/http"
)

func registerRenderer(mux *http.ServeMux, renderer *editor.Renderer, protect func(http.HandlerFunc) http.HandlerFunc) {
	mux.HandleFunc("POST /api/v1/editor/scene-split", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Project editor.Project `json:"project"`
			ClipID  string         `json:"clipId"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "scene_split_input", "error": "无效的镜头分割检测请求"})
			return
		}
		value, err := renderer.PrepareSceneSplit(r.Context(), body.Project, body.ClipID)
		if errors.Is(err, context.DeadlineExceeded) {
			write(w, http.StatusGatewayTimeout, map[string]string{"code": "scene_split_timeout", "error": "检测镜头切换超时，请使用较短的源视频后重试"})
			return
		}
		if err != nil {
			write(w, 422, map[string]string{"code": "scene_split_input", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("POST /api/v1/editor/scene-split/verify", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Project      editor.Project    `json:"project"`
			SourceHashes map[string]string `json:"sourceHashes"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "scene_split_input", "error": "无效的镜头分割验证请求"})
			return
		}
		if err := renderer.VerifySceneSplitSource(r.Context(), body.Project, body.SourceHashes); err != nil {
			write(w, 422, map[string]string{"code": "scene_split_source", "error": err.Error()})
			return
		}
		write(w, 200, map[string]bool{"verified": true})
	}))
	mux.HandleFunc("POST /api/v1/editor/rough-cut", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Project editor.Project         `json:"project"`
			Options editor.RoughCutOptions `json:"options"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "rough_cut_input", "error": "无效的去停顿请求"})
			return
		}
		value, err := renderer.PrepareRoughCut(r.Context(), body.Project, body.Options)
		if errors.Is(err, context.DeadlineExceeded) {
			write(w, http.StatusGatewayTimeout, map[string]string{"code": "rough_cut_timeout", "error": "检测停顿超时，请缩小工程范围后重试"})
			return
		}
		if err != nil {
			write(w, 422, map[string]string{"code": "rough_cut_input", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("POST /api/v1/editor/rough-cut/select", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Project editor.Project `json:"project"`
			editor.RoughCutReview
			SourceHashes map[string]string `json:"sourceHashes"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "rough_cut_input", "error": "无效的停顿候选选择"})
			return
		}
		value, err := editor.SelectRoughCut(r.Context(), body.Project, body.Options, body.Candidates, body.SourceHashes, body.ExcludedIDs)
		if err != nil {
			write(w, 422, map[string]string{"code": "rough_cut_selection", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))
	mux.HandleFunc("POST /api/v1/editor/rough-cut/verify", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Project      editor.Project    `json:"project"`
			SourceHashes map[string]string `json:"sourceHashes"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "rough_cut_input", "error": "无效的去停顿素材验证请求"})
			return
		}
		err := renderer.VerifyRoughCutSources(r.Context(), body.Project, body.SourceHashes)
		if errors.Is(err, context.DeadlineExceeded) {
			write(w, http.StatusGatewayTimeout, map[string]string{"code": "rough_cut_timeout", "error": "检查源素材超时，请缩小工程范围后重新预览"})
			return
		}
		if err != nil {
			write(w, 422, map[string]string{"code": "rough_cut_source", "error": err.Error()})
			return
		}
		write(w, 200, map[string]bool{"verified": true})
	}))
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

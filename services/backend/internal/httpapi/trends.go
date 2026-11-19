package httpapi

import (
	"auto-studio/backend/internal/settings"
	"auto-studio/backend/internal/trends"
	"errors"
	"net/http"
)

func registerTrends(mux *http.ServeMux, store *trends.Store, protect func(http.HandlerFunc) http.HandlerFunc) {
	handle := func(pattern string, fn func(http.ResponseWriter, *http.Request) error) {
		mux.HandleFunc(pattern, protect(func(w http.ResponseWriter, r *http.Request) {
			if store == nil {
				write(w, 503, map[string]string{"code": "trends_unavailable", "error": "热点存储不可用，专业编辑仍可继续"})
				return
			}
			if err := fn(w, r); err != nil {
				code := "trends_error"
				status := 422
				var problem *trends.Error
				if errors.As(err, &problem) {
					code = problem.Code
					if code == "trends_stale" || code == "trends_busy" {
						status = 409
					}
					if code == "trends_storage" {
						status = 503
					}
				}
				write(w, status, map[string]string{"code": code, "error": err.Error()})
			}
		}))
	}
	handle("GET /api/v1/trends", func(w http.ResponseWriter, r *http.Request) error {
		value, err := store.Snapshot(false)
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	// Compatibility for existing clients: manual append only, never source settings or credentials.
	handle("POST /api/v1/trends", func(w http.ResponseWriter, r *http.Request) error {
		var body struct {
			Title   string `json:"title"`
			Summary string `json:"summary"`
			URL     string `json:"url"`
		}
		if err := decode(w, r, &body); err != nil {
			return &trends.Error{Code: "trends_input", Message: "无效的人工热点记录"}
		}
		if _, err := store.Record(trends.RecordInput{Title: body.Title, Summary: body.Summary, URL: body.URL}); err != nil {
			return err
		}
		value, err := store.Snapshot(false)
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	handle("GET /api/v1/admin/trends", func(w http.ResponseWriter, r *http.Request) error {
		value, err := store.Snapshot(true)
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	handle("GET /api/v1/admin/trends/sources", func(w http.ResponseWriter, r *http.Request) error {
		value, err := store.Config()
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	handle("POST /api/v1/admin/trends/sources", func(w http.ResponseWriter, r *http.Request) error {
		var body struct {
			Revision int64                  `json:"revision"`
			Sources  []settings.TrendSource `json:"sources"`
		}
		if err := decode(w, r, &body); err != nil {
			return &trends.Error{Code: "trends_input", Message: "来源配置格式无效；管理页不接受AI凭据"}
		}
		value, err := store.SaveConfig(body.Revision, body.Sources)
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	handle("POST /api/v1/admin/trends/sources/{id}/collect", func(w http.ResponseWriter, r *http.Request) error {
		var body struct{}
		if err := decode(w, r, &body); err != nil {
			return &trends.Error{Code: "trends_input", Message: "采集请求格式无效"}
		}
		value, err := store.Collect(r.Context(), r.PathValue("id"))
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	handle("POST /api/v1/admin/trends/items", func(w http.ResponseWriter, r *http.Request) error {
		var body trends.RecordInput
		if err := decode(w, r, &body); err != nil || body.Revision == nil {
			return &trends.Error{Code: "trends_input", Message: "记录格式无效或缺少资料版本"}
		}
		value, err := store.Record(body)
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
	handle("POST /api/v1/admin/trends/items/{id}/flags", func(w http.ResponseWriter, r *http.Request) error {
		var body trends.FlagsInput
		if err := decode(w, r, &body); err != nil {
			return &trends.Error{Code: "trends_input", Message: "资料标记格式无效"}
		}
		value, err := store.Flags(r.PathValue("id"), body)
		if err == nil {
			write(w, 200, value)
		}
		return err
	})
}

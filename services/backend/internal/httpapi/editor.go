package httpapi

import (
	"auto-studio/backend/internal/editor"
	"encoding/json"
	"io"
	"net/http"
)

func decode(w http.ResponseWriter, r *http.Request, value any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		return err
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return &inputError{}
	}
	return nil
}

type inputError struct{}

func (*inputError) Error() string { return "无效的请求尾随内容" }
func result(w http.ResponseWriter, value any, err error) {
	if err != nil {
		write(w, 400, map[string]string{"code": "editor", "error": err.Error()})
		return
	}
	write(w, 200, value)
}
func registerEditor(mux *http.ServeMux, store *editor.Store, protect func(http.HandlerFunc) http.HandlerFunc) {
	mux.HandleFunc("GET /api/v1/projects", protect(func(w http.ResponseWriter, r *http.Request) { value, err := store.List(); result(w, value, err) }))
	mux.HandleFunc("POST /api/v1/projects", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Name   string `json:"name"`
			Aspect string `json:"aspect"`
		}
		if err := decode(w, r, &body); err != nil {
			result(w, nil, err)
			return
		}
		value, err := store.Create(body.Name, body.Aspect)
		result(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/projects/{id}", protect(func(w http.ResponseWriter, r *http.Request) {
		value, err := store.Get(r.PathValue("id"))
		result(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/projects/{id}/edl", protect(func(w http.ResponseWriter, r *http.Request) {
		value, err := store.EDL(r.PathValue("id"))
		result(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/projects/{id}/srt", protect(func(w http.ResponseWriter, r *http.Request) {
		value, err := store.Get(r.PathValue("id"))
		if err != nil {
			result(w, nil, err)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, editor.SRT(value))
	}))
	mux.HandleFunc("POST /api/v1/projects/{id}/import", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Path string `json:"path"`
		}
		if err := decode(w, r, &body); err != nil {
			result(w, nil, err)
			return
		}
		value, err := store.Import(r.PathValue("id"), body.Path)
		result(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/projects/{id}/edit", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Label    string           `json:"label"`
			Commands []editor.Command `json:"commands"`
		}
		if err := decode(w, r, &body); err != nil {
			result(w, nil, err)
			return
		}
		value, err := store.Edit(r.PathValue("id"), body.Label, body.Commands)
		result(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/projects/{id}/profile", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Name   string `json:"name"`
			Aspect string `json:"aspect"`
		}
		if err := decode(w, r, &body); err != nil {
			result(w, nil, err)
			return
		}
		value, err := store.Profile(r.PathValue("id"), body.Name, body.Aspect)
		result(w, value, err)
	}))
	for _, action := range []string{"undo", "redo"} {
		action := action
		mux.HandleFunc("POST /api/v1/projects/{id}/"+action, protect(func(w http.ResponseWriter, r *http.Request) {
			value, err := store.UndoRedo(r.PathValue("id"), action == "redo")
			result(w, value, err)
		}))
	}
	mux.HandleFunc("POST /api/v1/projects/{id}/restore-edl", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			EDL json.RawMessage `json:"edl"`
		}
		if err := decode(w, r, &body); err != nil {
			result(w, nil, err)
			return
		}
		value, err := store.RestoreEDL(r.PathValue("id"), body.EDL)
		result(w, value, err)
	}))
	for _, action := range []string{"confirm-operation", "discard-operation"} {
		action := action
		mux.HandleFunc("POST /api/v1/projects/{id}/"+action, protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				PreviewID string `json:"previewId"`
			}
			if err := decode(w, r, &body); err != nil {
				result(w, nil, err)
				return
			}
			if action == "confirm-operation" {
				value, err := store.Confirm(r.PathValue("id"), body.PreviewID)
				result(w, value, err)
			} else {
				err := store.Discard(r.PathValue("id"), body.PreviewID)
				result(w, map[string]bool{"discarded": err == nil}, err)
			}
		}))
	}
	mux.HandleFunc("POST /api/v1/projects/{id}/export", protect(func(w http.ResponseWriter, r *http.Request) {
		value, err := store.StartExport(r.PathValue("id"))
		result(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/projects/{id}/cancel-export", protect(func(w http.ResponseWriter, r *http.Request) {
		err := store.CancelExport(r.PathValue("id"))
		result(w, map[string]bool{"cancelRequested": err == nil}, err)
	}))
}

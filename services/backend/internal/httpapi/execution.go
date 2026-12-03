package httpapi

import (
	"auto-studio/backend/internal/editor"
	"net/http"
	"time"
)

// Only the authenticated local coordinator can supply an approved snapshot.
// The public App routes accept preview ID/version/control, never commands.
func registerExecution(mux *http.ServeMux, protect func(http.HandlerFunc) http.HandlerFunc) {
	runner := editor.NewExecutionRunner()
	mux.HandleFunc("POST /api/v1/editor/execution/{action}", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ID         string                `json:"id"`
			ProjectID  string                `json:"projectId"`
			Version    int64                 `json:"version"`
			Project    editor.Project        `json:"project"`
			Expected   editor.Project        `json:"expected"`
			Operations []editor.AtomicRecord `json:"operations"`
			ExpiresAt  time.Time             `json:"expiresAt"`
		}
		if decode(w, r, &body) != nil {
			write(w, 422, map[string]string{"code": "execution_input", "error": "无效的暂存执行输入"})
			return
		}
		action := r.PathValue("action")
		if action == "check" {
			write(w, 200, map[string]bool{"available": editor.CanExecute(body.Project, body.Expected, body.Operations)})
			return
		}
		if action == "discard" {
			runner.Discard(body.ID, body.ProjectID)
			write(w, 200, map[string]bool{"discarded": true})
			return
		}
		if action == "result" {
			result, err := runner.Result(body.ID, body.ProjectID)
			if err != nil {
				write(w, 409, map[string]string{"code": "execution_state", "error": err.Error()})
				return
			}
			write(w, 200, result)
			return
		}
		var result editor.ExecutionView
		var err error
		switch action {
		case "start":
			result, err = runner.Begin(body.ID, body.Project, body.Expected, body.Operations, body.ExpiresAt)
		case "view":
			result, err = runner.View(body.ID, body.ProjectID)
		default:
			result, err = runner.Control(body.ID, body.ProjectID, body.Version, action)
		}
		if err != nil {
			write(w, 409, map[string]string{"code": "execution_state", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))
}

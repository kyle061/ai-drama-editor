package httpapi

import (
	"auto-studio/backend/internal/motion"
	"net/http"
)

func registerMotionAssistant(mux *http.ServeMux, store *motion.Store, protect func(http.HandlerFunc) http.HandlerFunc) {
	mux.HandleFunc("POST /api/v1/motion/assistant/endpoint", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.AssistantEndpoint
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"error": "外部助手服务配置无效"})
			return
		}
		file, err := store.ConfigureAssistantEndpoint(input)
		if err != nil {
			write(w, 422, map[string]string{"error": "无法保存外部助手服务配置"})
			return
		}
		write(w, 200, map[string]string{"file": file})
	}))
	mux.HandleFunc("POST /api/v1/motion/assistant/config", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			ProjectID string `json:"projectId"`
			Action    string `json:"action"`
			Name      string `json:"name,omitempty"`
		}
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"error": "外部助手授权请求无效"})
			return
		}
		config, err := store.EditAssistantConfig(input.ProjectID, input.Action, input.Name)
		if err != nil {
			write(w, 422, map[string]string{"error": err.Error()})
			return
		}
		write(w, 200, config)
	}))
	mux.HandleFunc("POST /api/v1/motion/assistant/check", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			ProjectID string `json:"projectId"`
			GrantID   string `json:"grantId"`
		}
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"error": "外部助手请求无效"})
			return
		}
		grant, err := store.AuthorizeAssistant(input.ProjectID, input.GrantID)
		if err != nil {
			write(w, 403, map[string]string{"error": err.Error()})
			return
		}
		write(w, 200, grant)
	}))
}

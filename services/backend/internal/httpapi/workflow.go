package httpapi

import (
	"auto-studio/backend/internal/workflow"
	"context"
	"errors"
	"net/http"
	"time"
)

func registerWorkflows(mux *http.ServeMux, engine *workflow.Engine, protect func(http.HandlerFunc) http.HandlerFunc) {
	respond := func(w http.ResponseWriter, value any, err error) {
		if err == nil {
			write(w, 200, value)
			return
		}
		code, status := "workflow_input", 422
		var oversized *http.MaxBytesError
		if errors.As(err, &oversized) {
			status = 413
		}
		var detail *workflow.Error
		if errors.As(err, &detail) {
			code = detail.Code
		}
		switch code {
		case "workflow_missing":
			status = 404
		case "workflow_conflict", "workflow_state", "workflow_stale":
			status = 409
		case "workflow_storage", "workflow_closed":
			status = 503
		}
		write(w, status, map[string]string{"code": code, "error": err.Error()})
	}
	guard := func(fn http.HandlerFunc) http.HandlerFunc {
		return protect(func(w http.ResponseWriter, r *http.Request) {
			if engine == nil {
				write(w, 503, map[string]string{"code": "workflow_unavailable", "error": "工作流存储不可用，专业编辑器仍可使用；请检查工作流文件后重启"})
				return
			}
			fn(w, r)
		})
	}
	mux.HandleFunc("GET /api/v1/production", guard(func(w http.ResponseWriter, r *http.Request) {
		v, err := engine.Snapshot(r.URL.Query().Get("projectId"))
		respond(w, v, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tools", guard(func(w http.ResponseWriter, r *http.Request) { respond(w, engine.Tools(), nil) }))
	mux.HandleFunc("GET /api/v1/production/editor-planning", guard(func(w http.ResponseWriter, r *http.Request) {
		respond(w, map[string]bool{"enabled": workflow.EditorTasksEnabled(), "transcription": workflow.EditorTranscriptionEnabled()}, nil)
	}))
	mux.HandleFunc("POST /api/v1/production/editor-planning", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.EditorRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.CreateEditorPlanning(body)
		respond(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/production/editor-conversation", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.EditorRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.CreateEditorConversation(body)
		respond(w, value, err)
	}))
	// Detached preparation only; the App forwarding allowlist excludes it.
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/prepare-editor", guard(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ProjectID string `json:"projectId"`
		}
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.PrepareEditorPlanning(r.Context(), r.PathValue("id"), body.ProjectID)
		respond(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/packages", guard(func(w http.ResponseWriter, r *http.Request) {
		value, err := engine.Deliveries(r.Context(), r.PathValue("id"))
		respond(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/packages", guard(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Revision  int   `json:"revision"`
			CoverAtMS int64 `json:"coverAtMs"`
		}
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
		defer cancel()
		value, err := engine.CreateDelivery(ctx, r.PathValue("id"), body.Revision, body.CoverAtMS)
		respond(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/packages/{bundle}", guard(func(w http.ResponseWriter, r *http.Request) {
		archive, err := engine.DeliveryArchive(r.Context(), r.PathValue("id"), r.PathValue("bundle"))
		if err != nil {
			respond(w, nil, err)
			return
		}
		defer archive.Close()
		info, err := archive.Stat()
		if err != nil {
			respond(w, nil, err)
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", `attachment; filename="publication-package.zip"`)
		http.ServeContent(w, r, "publication-package.zip", info.ModTime(), archive)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/packages/{bundle}/publications", guard(func(w http.ResponseWriter, r *http.Request) {
		value, err := engine.Publications(r.Context(), r.PathValue("id"), r.PathValue("bundle"))
		respond(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/packages/{bundle}/publications", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.PublicationUpdate
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.RecordPublication(r.Context(), r.PathValue("id"), r.PathValue("bundle"), body)
		respond(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/audio/{node}", guard(func(w http.ResponseWriter, r *http.Request) {
		audio, err := engine.VoiceAudio(r.PathValue("id"), r.PathValue("node"))
		if err != nil {
			respond(w, nil, err)
			return
		}
		defer audio.Close()
		info, err := audio.Stat()
		if err != nil {
			respond(w, nil, err)
			return
		}
		w.Header().Set("Content-Type", "audio/wav")
		w.Header().Set("Content-Disposition", `inline; filename="voice.wav"`)
		http.ServeContent(w, r, "voice.wav", info.ModTime(), audio)
	}))
	mux.HandleFunc("POST /api/v1/production/agents", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.AgentRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		v, err := engine.CreateAgent(body)
		respond(w, v, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/narration", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.NarrationRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.CreateNarration(r.PathValue("id"), body)
		respond(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/image/{node}", guard(func(w http.ResponseWriter, r *http.Request) {
		image, err := engine.ImageMedia(r.PathValue("id"), r.PathValue("node"))
		if err != nil {
			respond(w, nil, err)
			return
		}
		defer image.Close()
		info, err := image.Stat()
		if err != nil {
			respond(w, nil, err)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Disposition", `inline; filename="generated.png"`)
		http.ServeContent(w, r, "generated.png", info.ModTime(), image)
	}))
	mux.HandleFunc("POST /api/v1/production/runtime", guard(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			URL   string `json:"url"`
			Token string `json:"token"`
		}
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		err := engine.ConfigureBridge(body.URL, body.Token)
		respond(w, map[string]bool{"ready": err == nil}, err)
	}))
	mux.HandleFunc("POST /api/v1/production/templates", guard(func(w http.ResponseWriter, r *http.Request) {
		var d workflow.Definition
		if err := decode(w, r, &d); err != nil {
			respond(w, nil, err)
			return
		}
		v, err := engine.SaveTemplate(d)
		respond(w, v, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.CreateRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		v, err := engine.Create(body)
		respond(w, v, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}", guard(func(w http.ResponseWriter, r *http.Request) {
		v, err := engine.Get(r.PathValue("id"))
		respond(w, v, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/control", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.Control
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		v, err := engine.Control(r.PathValue("id"), body)
		respond(w, v, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/transcription", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.TranscriptionRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.CreateTranscription(r.Context(), r.PathValue("id"), body)
		respond(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/prepare-captions", guard(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ProjectID string `json:"projectId"`
			NodeID    string `json:"nodeId"`
		}
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.PrepareTranscript(r.Context(), r.PathValue("id"), body.NodeID, body.ProjectID)
		respond(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/assembly", guard(func(w http.ResponseWriter, r *http.Request) {
		value, err := engine.Assembly(r.Context(), r.PathValue("id"), r.URL.Query().Get("nodeId"), r.URL.Query().Get("projectId"))
		respond(w, value, err)
	}))
	mux.HandleFunc("GET /api/v1/production/tasks/{id}/paragraphs", guard(func(w http.ResponseWriter, r *http.Request) {
		value, err := engine.ArticleParagraphs(r.PathValue("id"))
		respond(w, value, err)
	}))
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/paragraphs", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.ArticleParagraphRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.CreateArticleParagraph(r.PathValue("id"), body)
		respond(w, value, err)
	}))
	// Private detached editor preparation: not in the App forwarding whitelist.
	mux.HandleFunc("POST /api/v1/production/tasks/{id}/prepare-assembly", guard(func(w http.ResponseWriter, r *http.Request) {
		var body workflow.AssemblyRequest
		if err := decode(w, r, &body); err != nil {
			respond(w, nil, err)
			return
		}
		value, err := engine.PrepareAssembly(r.Context(), r.PathValue("id"), body)
		respond(w, value, err)
	}))
}

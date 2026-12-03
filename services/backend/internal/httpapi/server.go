package httpapi

import (
	"auto-studio/backend/internal/credentials"
	"auto-studio/backend/internal/editor"
	"auto-studio/backend/internal/edl"
	"auto-studio/backend/internal/motion"
	"auto-studio/backend/internal/settings"
	"auto-studio/backend/internal/trends"
	"auto-studio/backend/internal/workflow"
	"crypto/subtle"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
)

type Options struct {
	Settings          *settings.Store
	Trends            *trends.Store
	Editor            *editor.Store
	Motion            *motion.Store
	Renderer          *editor.Renderer
	Workflows         *workflow.Engine
	Credentials       *credentials.Vault
	CredentialStorage bool
	Token             string
}

func New(options ...Options) http.Handler {
	mux := http.NewServeMux()
	var config Options
	if len(options) > 0 {
		config = options[0]
	}
	if config.Settings != nil && config.Token != "" {
		protect := func(fn http.HandlerFunc) http.HandlerFunc {
			return func(w http.ResponseWriter, r *http.Request) {
				host, _, err := net.SplitHostPort(r.Host)
				if err != nil || (host != "127.0.0.1" && host != "localhost" && host != "::1") || r.Header.Get("Origin") != "" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
					write(w, 403, map[string]string{"code": "origin", "error": "拒绝非本机服务请求"})
					return
				}
				if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+config.Token)) != 1 {
					write(w, 401, map[string]string{"code": "auth", "error": "本地服务会话已失效"})
					return
				}
				fn(w, r)
			}
		}
		registerWorkflows(mux, config.Workflows, protect)
		registerExecution(mux, protect)
		registerTrends(mux, config.Trends, protect)
		registerMotion(mux, config.Motion, protect)
		mux.HandleFunc("GET /api/v1/credentials", protect(func(w http.ResponseWriter, r *http.Request) {
			keys := map[string]string{}
			if config.Credentials != nil {
				keys = config.Credentials.Snapshot()
			}
			write(w, 200, map[string]any{"enabled": config.CredentialStorage, "available": config.Credentials != nil, "keys": keys})
		}))
		mux.HandleFunc("POST /api/v1/credentials/{id}", protect(func(w http.ResponseWriter, r *http.Request) {
			if config.Credentials == nil {
				write(w, 503, map[string]string{"code": "credentials_unavailable", "error": "加密凭据存储不可用，请检查服务器配置"})
				return
			}
			var body struct {
				Key string `json:"key"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "credentials_input", "error": "无效凭据"})
				return
			}
			registered := false
			for _, p := range config.Settings.Snapshot().Providers {
				if p.ID == r.PathValue("id") {
					registered = true
				}
			}
			if !registered {
				write(w, 422, map[string]string{"code": "credentials_input", "error": "服务未登记"})
				return
			}
			if err := config.Credentials.Set(r.PathValue("id"), body.Key); err != nil {
				write(w, 503, map[string]string{"code": "credentials_storage", "error": err.Error()})
				return
			}
			write(w, 200, map[string]bool{"saved": true})
		}))
		if config.Editor != nil {
			registerEditor(mux, config.Editor, protect)
		}
		mux.HandleFunc("POST /api/v1/editor/history", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project editor.Project `json:"project"`
				Redo    bool           `json:"redo"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "history_input", "error": "无效的历史快照"})
				return
			}
			value, err := editor.RestoreHistory(body.Project, body.Redo)
			if err != nil {
				write(w, 422, map[string]string{"code": "history_input", "error": err.Error()})
				return
			}
			write(w, 200, value)
		}))
		mux.HandleFunc("POST /api/v1/editor/restore-edl", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project editor.Project  `json:"project"`
				EDL     json.RawMessage `json:"edl"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "edl_input", "error": "无效的恢复请求"})
				return
			}
			value, err := editor.RestoreTimeline(body.Project, body.EDL)
			if err != nil {
				write(w, 422, map[string]string{"code": "edl_input", "error": err.Error()})
				return
			}
			write(w, 200, value)
		}))
		mux.HandleFunc("POST /api/v1/editor/caption-style", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project editor.Project  `json:"project"`
				Style   edl.EdlCueStyle `json:"style"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "style_input", "error": "无效的字幕样式"})
				return
			}
			value, err := editor.ApplyCaptionStyle(body.Project, body.Style)
			if err != nil {
				write(w, 422, map[string]string{"code": "style_input", "error": err.Error()})
				return
			}
			write(w, 200, value)
		}))
		mux.HandleFunc("POST /api/v1/editor/captions", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project  editor.Project             `json:"project"`
				AssetID  string                     `json:"assetId"`
				Segments []editor.TranscriptSegment `json:"segments"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "transcript_input", "error": "无效的字幕结果"})
				return
			}
			value, err := editor.TranscriptCommands(body.Project, body.AssetID, body.Segments)
			if err != nil {
				write(w, 422, map[string]string{"code": "transcript_input", "error": err.Error()})
				return
			}
			write(w, 200, value)
		}))
		mux.HandleFunc("POST /api/v1/editor/opening-title", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project editor.Project             `json:"project"`
				Options editor.OpeningTitleOptions `json:"options"`
			}
			if decode(w, r, &body) != nil {
				write(w, 422, map[string]string{"code": "opening_title_input", "error": "无效的片头标题请求"})
				return
			}
			value, err := editor.PrepareOpeningTitle(body.Project, body.Options)
			if err != nil {
				write(w, 422, map[string]string{"code": "opening_title_input", "error": err.Error()})
				return
			}
			write(w, 200, value)
		}))

		mux.HandleFunc("POST /api/v1/editor/overlay", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project editor.Project `json:"project"`
				AssetID string         `json:"assetId"`
				AtMS    float64        `json:"atMs"`
			}
			if decode(w, r, &body) != nil {
				write(w, 422, map[string]string{"error": "叠加输入无效"})
				return
			}
			commands, err := editor.OverlayCommands(body.Project, body.AssetID, body.AtMS)
			if err != nil {
				write(w, 422, map[string]string{"error": err.Error()})
				return
			}
			write(w, 200, map[string]any{"commands": commands})
		}))
		mux.HandleFunc("POST /api/v1/editor/music-fit", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project editor.Project `json:"project"`
				ClipID  string         `json:"clipId"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "music_fit_input", "error": "无效的音乐对齐请求"})
				return
			}
			commands, err := editor.MusicFitCommands(body.Project, body.ClipID)
			if err != nil {
				write(w, 422, map[string]string{"code": "music_fit_input", "error": err.Error()})
				return
			}
			write(w, 200, map[string]any{"commands": commands})
		}))
		for _, phase := range []string{"context", "prepare"} {
			mux.HandleFunc("POST /api/v1/editor/batch/"+phase, protect(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Project editor.Project  `json:"project"`
					Request json.RawMessage `json:"request,omitempty"`
				}
				if decode(w, r, &body) != nil {
					write(w, 422, map[string]string{"code": "batch_input", "error": "批量输入无效"})
					return
				}
				if phase == "context" {
					write(w, 200, editor.BatchContext(body.Project))
					return
				}
				value, err := editor.PrepareBatch(body.Project, body.Request)
				if err != nil {
					write(w, 422, map[string]string{"code": "batch_input", "error": err.Error()})
					return
				}
				write(w, 200, value)
			}))
		}
		mux.HandleFunc("POST /api/v1/editor/apply", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				Project  editor.Project   `json:"project"`
				Commands []editor.Command `json:"commands"`
			}
			if err := decode(w, r, &body); err != nil {
				write(w, 422, map[string]string{"code": "edit_input", "error": "无效的原子编辑快照"})
				return
			}
			value, err := editor.ApplyCommands(body.Project, body.Commands)
			if err != nil {
				write(w, 422, map[string]string{"code": "edit_input", "error": err.Error()})
				return
			}
			write(w, 200, value)
		}))
		for _, phase := range []string{"context", "prepare"} {
			mux.HandleFunc("POST /api/v1/editor/assistant/"+phase, protect(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Project     editor.Project               `json:"project"`
					Input       editor.AssistantInput        `json:"input"`
					Transcripts []editor.AssistantTranscript `json:"transcripts"`
					Reply       string                       `json:"reply"`
				}
				if err := decode(w, r, &body); err != nil {
					write(w, 422, map[string]string{"code": "assistant_input", "error": "无效的AI剪辑请求"})
					return
				}
				var value any
				var err error
				if phase == "context" {
					value, err = editor.AssistantContextFor(body.Project, body.Input, body.Transcripts)
				} else {
					value, err = editor.PrepareAssistant(body.Project, body.Input, body.Transcripts, body.Reply)
				}
				if err != nil {
					write(w, 422, map[string]string{"code": "assistant_input", "error": err.Error()})
					return
				}
				write(w, 200, value)
			}))
		}
		if config.Renderer != nil {
			registerRenderer(mux, config.Renderer, protect)
		}
		mux.HandleFunc("GET /api/v1/settings", protect(func(w http.ResponseWriter, r *http.Request) { write(w, 200, config.Settings.Snapshot()) }))
		mux.HandleFunc("POST /api/v1/settings", protect(func(w http.ResponseWriter, r *http.Request) {
			data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2<<20))
			if err != nil {
				write(w, 413, map[string]string{"code": "size", "error": "设置内容过大"})
				return
			}
			next, err := config.Settings.Update(data)
			if err != nil {
				write(w, 422, map[string]string{"code": "settings", "error": err.Error()})
				return
			}
			write(w, 200, next)
		}))
		mux.HandleFunc("POST /api/v1/permissions/check", protect(func(w http.ResponseWriter, r *http.Request) {
			var body struct {
				ProviderID string `json:"providerId"`
				Kind       string `json:"kind"`
				Operation  string `json:"operation,omitempty"`
			}
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
			decoder.DisallowUnknownFields()
			if err := decoder.Decode(&body); err != nil {
				write(w, 422, map[string]string{"code": "input", "error": "无效的授权检查"})
				return
			}
			textOperation := body.Kind == "text" && (body.Operation == "production-planning" || body.Operation == "generate-voice" || body.Operation == "generate-image")
			frameOperation := (body.Kind == "text" || body.Kind == "frames") && body.Operation == "analyze-video"
			audioOperation := body.Kind == "audio" && body.Operation == "transcribe-audio"
			if body.Operation != "" && !textOperation && !audioOperation && !frameOperation {
				write(w, 422, map[string]string{"code": "input", "error": "无效的模型操作检查"})
				return
			}
			snapshot := config.Settings.Snapshot()
			registered := false
			speech := false
			imageGeneration := false
			for _, provider := range snapshot.Providers {
				if provider.ID == body.ProviderID && provider.Enabled {
					registered = true
					speech = provider.SupportsSpeech && (provider.Kind == "openai" || provider.Kind == "compatible" || provider.Kind == "local")
					imageGeneration = provider.SupportsImageGeneration && (provider.Kind == "openai" || provider.Kind == "compatible" || provider.Kind == "local")
					break
				}
			}
			grant := snapshot.DataScope.Permissions(body.ProviderID)
			allowed := map[string]bool{"text": grant.Text, "audio": grant.Audio, "frames": grant.Frames, "video": grant.Video}
			labels := map[string]string{"text": "文字", "audio": "音频", "frames": "视频关键帧", "video": "视频生成请求"}
			if !registered || !allowed[body.Kind] {
				write(w, 403, map[string]string{"code": "data_scope", "error": "请在 AI 设置中允许此服务接收" + labels[body.Kind]})
				return
			}
			// Planning has no verified text-model price or charge ceiling yet.
			// A finite user budget must fail closed, even when it has room left.
			if body.Operation == "generate-voice" && !speech {
				write(w, 403, map[string]string{"code": "speech_capability", "error": "请配置支持 audio/speech 的配音服务，并按服务方文档启用语音合成能力"})
				return
			}
			if body.Operation == "generate-image" && !imageGeneration {
				write(w, 403, map[string]string{"code": "image_capability", "error": "请在AI设置启用支持GPT图像生成协议的服务"})
				return
			}
			if body.Operation != "" && snapshot.BudgetLimit != nil {
				write(w, 409, map[string]string{"code": "budget_unknown", "error": "已设置预算上限，但此模型工具的价格未知，无法核实本次调用是否超额；已暂停且未发送模型请求。保留预算设置，待支持价格与额度核验后再继续。"})
				return
			}
			write(w, 200, map[string]bool{"allowed": true})
		}))
	}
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
		slog.Info("request", "method", r.Method, "path", strings.SplitN(r.URL.Path, "?", 2)[0])
		mux.ServeHTTP(w, r)
	})
}
func write(w http.ResponseWriter, status int, body any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

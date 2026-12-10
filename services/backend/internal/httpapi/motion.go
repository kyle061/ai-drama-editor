package httpapi

import (
	"auto-studio/backend/internal/editor"
	"auto-studio/backend/internal/motion"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"time"
)

func registerMotion(mux *http.ServeMux, store *motion.Store, protect func(http.HandlerFunc) http.HandlerFunc) {
	if store == nil {
		return
	}

	registerMotionAssistant(mux, store, protect)

	mux.HandleFunc("POST /api/v1/motion/check-narration", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			File string `json:"file"`
		}
		if err := decode(w, r, &input); err != nil || !filepath.IsAbs(input.File) ||
			filepath.Base(input.File) != "voice.wav" || !strings.HasPrefix(filepath.Base(filepath.Dir(input.File)), ".voice-preview-") {
			write(w, 422, map[string]string{"code": "motion_voice_input", "error": "配音检查请求无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		duration, err := editor.InspectVoice(ctx, input.File)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_voice_file", "error": err.Error()})
			return
		}
		write(w, 200, map[string]float64{"durationMs": duration})
	}))

	browserRenderer := make(chan struct{}, 1)
	mux.HandleFunc("POST /api/v1/motion/browser-export", protect(func(w http.ResponseWriter, r *http.Request) {
		var input editor.BrowserMotionExport
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_browser_input", "error": "网页导出请求无效"})
			return
		}
		select {
		case browserRenderer <- struct{}{}:
			defer func() { <-browserRenderer }()
		default:
			write(w, 409, map[string]string{"code": "motion_browser_busy", "error": "已有一个网页视频正在导出，请稍后再试"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 165*time.Second)
		defer cancel()
		report, err := editor.RenderBrowserMotion(ctx, input)
		if err != nil {
			message := err.Error()
			if ctx.Err() != nil {
				message = "网页渲染已停止或超时，请缩短成片或使用桌面导出"
			}
			write(w, 422, map[string]string{"code": "motion_browser_export", "error": message})
			return
		}
		write(w, 200, report)
	}))

	mux.HandleFunc("POST /api/v1/motion/packages/{action}", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			ID        string                        `json:"id"`
			ProjectID string                        `json:"projectId,omitempty"`
			Tag       string                        `json:"tag,omitempty"`
			Builtins  map[string]string             `json:"builtins,omitempty"`
			Digest    string                        `json:"digest,omitempty"`
			Versions  []motion.PackageVersionTarget `json:"versions,omitempty"`
		}
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_package_input", "error": "工程包请求无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 165*time.Second)
		defer cancel()
		var value any
		var err error
		switch r.PathValue("action") {
		case "export":
			var title string
			title, err = store.ExportPackage(ctx, input.ID, input.ProjectID, input.Tag, input.Builtins, input.Versions)
			value = map[string]string{"title": title}
		case "preview":
			value, err = store.PreviewPackage(ctx, input.ID)
		case "import":
			value, err = store.ImportPackage(ctx, input.ID, input.Digest)
		default:
			http.NotFound(w, r)
			return
		}
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_package", "error": err.Error()})
			return
		}
		write(w, 200, value)
	}))

	mux.HandleFunc("POST /api/v1/motion/intro/prepare", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Timeline    json.RawMessage `json:"timeline"`
			DurationSec float64         `json:"durationSec"`
		}
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_intro", "error": "片头请求无效"})
			return
		}
		result, err := motion.PrependIntro(input.Timeline, input.DurationSec)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_intro", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("POST /api/v1/motion/freeze", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.FreezeRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_freeze", "error": "定格请求无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
		defer cancel()
		result, err := store.FreezeClip(ctx, input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_freeze", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("POST /api/v1/motion/clip-speed", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.ClipSpeedRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_speed", "error": "变速请求无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 165*time.Second)
		defer cancel()
		result, err := store.ChangeClipSpeed(ctx, input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_speed", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("GET /api/v1/motion/projects", protect(func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, store.ListProjects())
	}))

	mux.HandleFunc("POST /api/v1/motion/projects/{id}/timeline", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Timeline json.RawMessage `json:"timeline"`
		}
		if err := decode(w, r, &body); err != nil || len(body.Timeline) == 0 {
			write(w, 422, map[string]string{"code": "motion_input", "error": "无效的时间线数据"})
			return
		}
		meta, err := store.SaveProjectTimeline(r.PathValue("id"), body.Timeline)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_save", "error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"ok": true, "project": meta})
	}))

	mux.HandleFunc("POST /api/v1/motion/projects/switch", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ID string `json:"id"`
		}
		if err := decode(w, r, &body); err != nil || body.ID == "" {
			write(w, 422, map[string]string{"code": "motion_input", "error": "缺少目标工程 ID"})
			return
		}
		idx, raw, err := store.SwitchProject(body.ID)
		if err != nil {
			write(w, 404, map[string]string{"code": "motion_not_found", "error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"ok": true, "index": idx, "timeline": raw})
	}))

	mux.HandleFunc("POST /api/v1/motion/assets/restore", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			ID     string `json:"id"`
			Source string `json:"source"`
		}
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_asset", "error": "素材恢复请求无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 165*time.Second)
		defer cancel()
		asset, err := store.RestoreCopiedAsset(ctx, input.ID, input.Source)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_asset", "error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"ok": true, "asset": asset})
	}))

	mux.HandleFunc("GET /api/v1/motion/assets", protect(func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, map[string]any{"assets": store.ListAssets()})
	}))

	mux.HandleFunc("POST /api/v1/motion/assets/relink", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.ReferenceRelinkRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_asset", "error": "素材重连请求无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 165*time.Second)
		defer cancel()
		result, err := store.RelinkReferences(ctx, input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_asset", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("POST /api/v1/motion/assets", protect(func(w http.ResponseWriter, r *http.Request) {
		var rec motion.AssetRecord
		if err := decode(w, r, &rec); err != nil {
			write(w, 422, map[string]string{"code": "motion_asset", "error": "无效的素材记录"})
			return
		}
		saved, dup, err := store.UpsertAsset(rec)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_asset", "error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"ok": true, "deduplicated": dup, "asset": saved})
	}))

	mux.HandleFunc("POST /api/v1/motion/pauses", protect(func(w http.ResponseWriter, r *http.Request) {
		var req motion.PauseRequest
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_pause_input", "error": "无效的停顿检测请求"})
			return
		}
		result, err := store.PauseCuts(r.Context(), req)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_pause_failed", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("POST /api/v1/motion/pauses/verify", protect(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			SourceHashes map[string]string `json:"sourceHashes"`
		}
		err := decode(w, r, &req)
		if err != nil {
			err = errors.New("无效的去停顿素材校验请求")
		} else {
			err = store.VerifyPauseSources(r.Context(), req.SourceHashes)
		}
		if err != nil {
			write(w, 409, map[string]string{"code": "motion_pause_stale", "error": err.Error()})
			return
		}
		write(w, 200, map[string]bool{"ok": true})
	}))

	mux.HandleFunc("POST /api/v1/motion/beats", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			SourceKey string `json:"sourceKey"`
		}
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_beat_input", "error": "无效的配乐素材"})
			return
		}
		result, err := store.DetectBeats(r.Context(), input.SourceKey)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_beat_failed", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))
	mux.HandleFunc("POST /api/v1/motion/talking-head/source", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.TalkingHeadSourceRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"error": "无效的口播素材请求"})
			return
		}
		timeline, err := store.PrepareTalkingHeadSource(input)
		if err != nil {
			write(w, 422, map[string]string{"error": err.Error()})
			return
		}
		write(w, 200, map[string]json.RawMessage{"timeline": timeline})
	}))
	mux.HandleFunc("POST /api/v1/motion/photo-story/prepare", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.PhotoStoryRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_photo_input", "error": "无效的五图成片请求"})
			return
		}
		plan, err := store.PreparePhotoStory(r.Context(), input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_photo_failed", "error": err.Error()})
			return
		}
		write(w, 200, plan)
	}))
	mux.HandleFunc("POST /api/v1/motion/beats/prepare", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.BeatCutRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_beat_input", "error": "无效的节拍编排请求"})
			return
		}
		result, err := store.PrepareBeatCuts(r.Context(), input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_beat_failed", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))
	mux.HandleFunc("POST /api/v1/motion/beats/verify", protect(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			SourceHashes map[string]string `json:"sourceHashes"`
		}
		err := decode(w, r, &input)
		if err == nil {
			err = store.VerifyBeatSources(r.Context(), input.SourceHashes)
		}
		if err != nil {
			write(w, 409, map[string]string{"code": "motion_beat_stale", "error": "音乐或画面素材已变化，请重新检测节拍"})
			return
		}
		write(w, 200, map[string]bool{"ok": true})
	}))

	mux.HandleFunc("POST /api/v1/motion/word-anchors", protect(func(w http.ResponseWriter, r *http.Request) {
		var req motion.WordAnchorInput
		if err := decode(w, r, &req); err != nil || len(req.Clips) > 5000 || len(req.Cues) > 5000 {
			write(w, 422, map[string]string{"code": "motion_anchor_input", "error": "无效的字幕锚点数据"})
			return
		}
		write(w, 200, motion.ResolveWordAnchors(req))
	}))

	mux.HandleFunc("POST /api/v1/motion/mep/validate", protect(func(w http.ResponseWriter, r *http.Request) {
		var req motion.MepValidateRequest
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "mep_input", "error": "无效的 MEP 校验请求"})
			return
		}
		res := motion.ValidateMepBatch(req)
		status := 200
		if !res.OK {
			if res.Conflict {
				status = 409
			} else {
				status = 400
			}
		}
		write(w, status, res)
	}))

	mux.HandleFunc("POST /api/v1/motion/highlights/prepare", protect(func(w http.ResponseWriter, r *http.Request) {
		var req motion.HighlightInput
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_input", "error": "高光素材信息无效"})
			return
		}
		prepared, err := store.HighlightCandidates(r.Context(), req)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_failed", "error": err.Error()})
			return
		}
		write(w, 200, prepared)
	}))

	mux.HandleFunc("POST /api/v1/motion/cover-frames", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.CoverFrameRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_cover", "error": "封面选帧设置无效"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 65*time.Second)
		defer cancel()
		result, err := store.CoverFrames(ctx, input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_cover", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("POST /api/v1/motion/highlights/visual", protect(func(w http.ResponseWriter, r *http.Request) {
		var req motion.HighlightInput
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_input", "error": "画面高光素材信息无效"})
			return
		}
		prepared, err := store.VisualHighlightCandidates(r.Context(), req)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_failed", "error": err.Error()})
			return
		}
		write(w, 200, prepared)
	}))

	mux.HandleFunc("POST /api/v1/motion/highlights/select", protect(func(w http.ResponseWriter, r *http.Request) {
		var req motion.HighlightRankRequest
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_input", "error": "高光选择信息无效"})
			return
		}
		selected, err := motion.SelectHighlights(req)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_failed", "error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"selected": selected})
	}))

	mux.HandleFunc("POST /api/v1/motion/highlights/verify", protect(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			SourceHashes map[string]string `json:"sourceHashes"`
		}
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_highlight_input", "error": "高光校验信息无效"})
			return
		}
		if err := store.VerifyHighlightSources(r.Context(), req.SourceHashes); err != nil {
			write(w, 409, map[string]string{"code": "motion_highlight_stale", "error": err.Error()})
			return
		}
		write(w, 200, map[string]bool{"ok": true})
	}))

	mux.HandleFunc("POST /api/v1/motion/audio/track-peaks", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Tracks []motion.TrackPeakInput `json:"tracks"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "motion_track_peak_input", "error": "无效的音轨峰值检测请求"})
			return
		}
		result, err := store.MeasureTrackPeaks(r.Context(), body.Tracks)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_track_peak_failed", "error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("POST /api/v1/motion/audio/balance", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.AudioBalanceRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"code": "motion_audio_balance", "error": "逐轨响度请求无效"})
			return
		}
		rows, err := store.MeasureAudioBalance(r.Context(), input)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_audio_balance", "error": err.Error()})
			return
		}
		write(w, 200, rows)
	}))

	mux.HandleFunc("POST /api/v1/motion/audio/clip-gain-filters", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Clips []editor.ClipGainInput `json:"clips"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"error": "音量曲线请求无效"})
			return
		}
		filters := make([]string, len(body.Clips))
		for i, clip := range body.Clips {
			filter, err := editor.ClipGainFilter(clip)
			if err != nil {
				write(w, 422, map[string]string{"error": err.Error()})
				return
			}
			filters[i] = filter
		}
		write(w, 200, map[string][]string{"filters": filters})
	}))

	mux.HandleFunc("POST /api/v1/motion/audio/mix-filter", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Ranges []editor.MixGainRange `json:"ranges"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "motion_mix_input", "error": "成片音量区间无效"})
			return
		}
		filter, err := editor.MotionMixFilter(body.Ranges)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_mix_filter", "error": err.Error()})
			return
		}
		write(w, 200, map[string]string{"filter": filter})
	}))

	mux.HandleFunc("POST /api/v1/motion/audio/ducking", protect(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Voices []motion.DuckingTrack `json:"voices"`
		}
		if err := decode(w, r, &body); err != nil {
			write(w, 422, map[string]string{"code": "motion_ducking_input", "error": "无效的音轨避让请求"})
			return
		}
		plan, err := store.PrepareDucking(r.Context(), body.Voices)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_ducking_failed", "error": err.Error()})
			return
		}
		write(w, 200, plan)
	}))

	mux.HandleFunc("POST /api/v1/motion/master-export", protect(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Path       string  `json:"path"`
			TargetLUFS float64 `json:"targetLufs"`
		}
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_master_input", "error": "无效的成片响度校准请求"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 140*time.Second)
		defer cancel()
		if err := editor.MasterMotionMP4(ctx, req.Path, req.TargetLUFS); err != nil {
			write(w, 422, map[string]string{"code": "motion_master_failed", "error": err.Error()})
			return
		}
		write(w, 200, map[string]bool{"ok": true})
	}))

	// Called by the Electron main process for the file it just rendered.
	mux.HandleFunc("POST /api/v1/motion/export-quality", protect(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Path string                   `json:"path"`
			Spec editor.ExportQualitySpec `json:"spec"`
		}
		if err := decode(w, r, &req); err != nil {
			write(w, 422, map[string]string{"code": "motion_quality_input", "error": "无效的成片检查请求"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 140*time.Second)
		defer cancel()
		report, err := editor.InspectRenderedMP4(ctx, req.Path, req.Spec)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_quality_failed", "error": err.Error()})
			return
		}
		write(w, 200, report)
	}))

	mux.HandleFunc("POST /api/v1/motion/export-queue", protect(func(w http.ResponseWriter, r *http.Request) {
		var input motion.ExportQueueRequest
		if err := decode(w, r, &input); err != nil {
			write(w, 422, map[string]string{"error": "导出队列请求无效"})
			return
		}
		result, err := store.ChangeExportQueue(input)
		if err != nil {
			write(w, 422, map[string]string{"error": err.Error()})
			return
		}
		write(w, 200, result)
	}))

	mux.HandleFunc("GET /api/v1/motion/provenance", protect(func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, map[string]any{"logs": store.ListProvenance()})
	}))

	mux.HandleFunc("POST /api/v1/motion/provenance", protect(func(w http.ResponseWriter, r *http.Request) {
		var entry motion.ProvenanceEntry
		if err := decode(w, r, &entry); err != nil {
			write(w, 422, map[string]string{"code": "motion_prov", "error": "无效的溯源日志"})
			return
		}
		saved, err := store.AppendProvenance(entry)
		if err != nil {
			write(w, 422, map[string]string{"code": "motion_prov", "error": err.Error()})
			return
		}
		write(w, 200, map[string]any{"ok": true, "entry": saved})
	}))
}

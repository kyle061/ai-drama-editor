package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"music-aggregator/internal/aggregator"
	"music-aggregator/internal/attribution"
	"music-aggregator/internal/license"
	"music-aggregator/internal/model"
	"music-aggregator/internal/source"
)

// Server exposes the local REST API for ADu Director's music aggregation layer.
type Server struct {
	agg *aggregator.Aggregator
	mux *http.ServeMux
}

// New creates a configured HTTP Server handler backed by the given Aggregator.
func New(agg *aggregator.Aggregator) *Server {
	s := &Server{
		agg: agg,
		mux: http.NewServeMux(),
	}
	s.registerRoutes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.mux.ServeHTTP(w, r)
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealth)
	s.mux.HandleFunc("GET /api/music/search", s.handleSearch)
	s.mux.HandleFunc("GET /api/music/recommend", s.handleRecommend)
	s.mux.HandleFunc("GET /api/music/track/{source}/{id}", s.handleGetTrack)
	s.mux.HandleFunc("GET /api/music/stream/{source}/{id}", s.handleStream)
	s.mux.HandleFunc("GET /api/music/lyrics", s.handleLyrics)
	s.mux.HandleFunc("POST /api/music/timeline/add", s.handleTimelineAdd)
	s.mux.HandleFunc("POST /api/music/verify-export", s.handleVerifyExport)
	s.mux.HandleFunc("POST /api/music/attribution", s.handleAttribution)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	query := model.SearchQuery{
		Query:            strings.TrimSpace(q.Get("q")),
		Limit:            parseIntParam(q.Get("limit"), 10),
		BPMMin:           parseFloatParam(q.Get("bpm_min"), 0),
		BPMMax:           parseFloatParam(q.Get("bpm_max"), 0),
		CommercialOnly:   parseBoolParam(q.Get("commercial_only")),
		Mood:             strings.TrimSpace(q.Get("mood")),
		EnableSelfHosted: parseBoolParam(q.Get("enable_selfhosted")),
		SelfHostedAck:    parseBoolParam(q.Get("selfhosted_risk_ack")),
	}
	if rawSrcs := strings.TrimSpace(q.Get("sources")); rawSrcs != "" {
		for _, part := range strings.Split(rawSrcs, ",") {
			if trimmed := strings.TrimSpace(part); trimmed != "" {
				query.Sources = append(query.Sources, trimmed)
			}
		}
	}

	resp, err := s.agg.Search(r.Context(), query)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleRecommend(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	resp, err := s.agg.Recommend(
		r.Context(),
		strings.TrimSpace(q.Get("q")),
		strings.TrimSpace(q.Get("mood")),
		parseFloatParam(q.Get("target_bpm"), 0),
		parseIntParam(q.Get("limit"), 10),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleGetTrack(w http.ResponseWriter, r *http.Request) {
	src := r.PathValue("source")
	id := r.PathValue("id")
	tr, err := s.agg.GetTrack(r.Context(), src, id)
	if err != nil {
		if errors.Is(err, source.ErrSelfHostedDisabled) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, tr)
}

func (s *Server) handleStream(w http.ResponseWriter, r *http.Request) {
	src := strings.ToLower(strings.TrimSpace(r.PathValue("source")))
	id := r.PathValue("id")

	// Preview-only sources (Deezer/iTunes) and selfhosted carry explicit license warning headers.
	if src == "deezer" || src == "itunes" || src == "selfhosted" {
		w.Header().Set("X-License-Warning", "preview-only")
	}

	// Prefer track detail lookup when available to validate stream/preview URL.
	if tr, err := s.agg.GetTrack(r.Context(), src, id); err == nil && tr != nil {
		if !tr.CanAddToTimeline {
			w.Header().Set("X-License-Warning", "preview-only")
		}
		target := tr.StreamURL
		if target == "" {
			target = tr.PreviewURL
		}
		if target != "" {
			http.Redirect(w, r, target, http.StatusFound)
			return
		}
	}

	streamURL, ok := s.agg.StreamURL(src, id)
	if !ok || streamURL == "" {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error":   "stream_unavailable",
			"message": "该曲目仅支持 30 秒试听或无可用音频流，不可用于成片",
		})
		return
	}
	http.Redirect(w, r, streamURL, http.StatusFound)
}

func (s *Server) handleLyrics(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	track := strings.TrimSpace(q.Get("track"))
	artist := strings.TrimSpace(q.Get("artist"))
	synced := parseBoolParam(q.Get("synced"))
	items, err := s.agg.SearchLyrics(r.Context(), track, artist, synced)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": items})
}

// handleTimelineAdd enforces FR-M05 & FR-M10:
// - Re-evaluates license tier server-side.
// - Level C & D are strictly rejected with HTTP 403 and a swap-track suggestion.
// - Level A & B generate a MotionMusicSnapshot (full video duration + fade-out) and persist it into motion.json if project_path is provided.
func (s *Server) handleTimelineAdd(w http.ResponseWriter, r *http.Request) {
	var req model.TimelineAddRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}

	rawLic := req.Track.License
	if strings.TrimSpace(rawLic) == "" {
		rawLic = req.Track.LicenseSnapshot.Raw
	}
	level := license.Classify(rawLic, req.Track.Source)
	if !level.CanAddToTimeline() {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error":           "license_blocked",
			"license_level":   level,
			"swap_suggestion": true,
			"message":         "该曲目为非商用/试听/自建音源（" + string(level) + " 级），不可加入时间线，请更换 A/B 级商用授权曲目",
		})
		return
	}

	credit := strings.TrimSpace(req.Track.Attribution)
	if credit == "" {
		credit = attribution.Build(req.Track.Title, req.Track.Artist, req.Track.Source, rawLic)
	}

	duration := req.VideoDurationSec
	if duration <= 0 {
		duration = req.Track.DurationSec
	}
	fadeOut := req.FadeOutSec
	if fadeOut <= 0 {
		fadeOut = 2.0
	}

	snap := req.Track.LicenseSnapshot
	if snap.Raw == "" {
		snap.Raw = rawLic
	}
	if snap.CheckedAt == "" {
		snap.CheckedAt = time.Now().UTC().Format(time.RFC3339)
	}
	if snap.TermsVer == "" {
		snap.TermsVer = "adu-director-v1"
	}

	record := model.MotionMusicSnapshot{
		ID:              req.Track.ID,
		Source:          req.Track.Source,
		SourceID:        req.Track.SourceID,
		Title:           req.Track.Title,
		Artist:          req.Track.Artist,
		License:         rawLic,
		LicenseLevel:    level,
		LicenseSnapshot: snap,
		Attribution:     credit,
		FillFullVideo:   true,
		DurationSec:     duration,
		FadeOutSec:      fadeOut,
	}

	if strings.TrimSpace(req.ProjectPath) != "" {
		if err := persistMotionMusicSnapshot(req.ProjectPath, record); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "write motion.json failed: " + err.Error()})
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"added":            true,
		"snapshot":         record,
		"motion_json_path": req.ProjectPath,
	})
}

// handleVerifyExport enforces FR-M10 & FR-M11 completely offline using stored license snapshots.
func (s *Server) handleVerifyExport(w http.ResponseWriter, r *http.Request) {
	var req model.VerifyExportRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}

	exportAllowed := true
	checks := make([]model.VerifyExportCheck, 0, len(req.Tracks))

	for _, item := range req.Tracks {
		rawLic := strings.TrimSpace(item.LicenseSnapshot.Raw)
		if rawLic == "" {
			rawLic = strings.TrimSpace(item.License)
		}
		level := license.Classify(rawLic, item.Source)
		if !level.CanExport() {
			exportAllowed = false
			checks = append(checks, model.VerifyExportCheck{
				ID:           item.ID,
				LicenseLevel: level,
				CanExport:    false,
				Reason:       "授权等级为 " + string(level) + " 级（仅限试听或自建个人音源），禁止商用导出",
			})
			continue
		}

		if !attribution.ValidateExportAttribution(level, rawLic, item.Attribution) {
			exportAllowed = false
			checks = append(checks, model.VerifyExportCheck{
				ID:                 item.ID,
				LicenseLevel:       level,
				CanExport:          false,
				MissingAttribution: true,
				Reason:             "缺少商用署名信息，导出已阻止",
			})
			continue
		}

		checks = append(checks, model.VerifyExportCheck{
			ID:           item.ID,
			LicenseLevel: level,
			CanExport:    true,
		})
	}

	writeJSON(w, http.StatusOK, model.VerifyExportResponse{
		ExportAllowed: exportAllowed,
		Checks:        checks,
	})
}

// handleAttribution formats standardized credit lines for commercial export (FR-M11).
func (s *Server) handleAttribution(w http.ResponseWriter, r *http.Request) {
	var req model.AttributionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}

	lines := make([]string, 0, len(req.Tracks))
	for _, item := range req.Tracks {
		rawLic := strings.TrimSpace(item.LicenseSnapshot.Raw)
		if rawLic == "" {
			rawLic = strings.TrimSpace(item.License)
		}
		lines = append(lines, attribution.Build(item.Title, item.Artist, item.Source, rawLic))
	}

	writeJSON(w, http.StatusOK, model.AttributionResponse{
		Lines: lines,
		Text:  strings.Join(lines, "\n"),
	})
}

func persistMotionMusicSnapshot(path string, snap model.MotionMusicSnapshot) error {
	doc := make(map[string]any)
	if raw, err := os.ReadFile(path); err == nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, &doc); err != nil {
			return err
		}
	}

	var tracks []any
	if existing, ok := doc["music_tracks"].([]any); ok {
		tracks = existing
	}
	tracks = append(tracks, snap)
	doc["music_tracks"] = tracks
	doc["bgm"] = snap

	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	encoded, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, encoded, 0o644)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func parseIntParam(raw string, def int) int {
	if raw == "" {
		return def
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	return v
}

func parseFloatParam(raw string, def float64) float64 {
	if raw == "" {
		return def
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return def
	}
	return v
}

func parseBoolParam(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

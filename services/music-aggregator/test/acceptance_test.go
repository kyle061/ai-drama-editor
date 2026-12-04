package acceptance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"music-aggregator/internal/aggregator"
	"music-aggregator/internal/license"
	"music-aggregator/internal/model"
	"music-aggregator/internal/server"
	"music-aggregator/internal/source"
)

func loadFixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("fixtures", name))
	if err != nil {
		t.Fatalf("read fixture %s: %v", name, err)
	}
	return b
}

type fixtureEnv struct {
	audiusSrv     *httptest.Server
	deezerSrv     *httptest.Server
	itunesSrv     *httptest.Server
	ccmixterSrv   *httptest.Server
	archiveSrv    *httptest.Server
	lrclibSrv     *httptest.Server
	selfHostedSrv *httptest.Server

	audiusHits     atomic.Int32
	deezerFail     atomic.Bool
	deezerDelay    atomic.Int64 // nanoseconds
	audiusEmptyCJK atomic.Bool
}

func newFixtureEnv(t *testing.T) *fixtureEnv {
	t.Helper()
	env := &fixtureEnv{}

	audiusBody := loadFixture(t, "audius_search.json")
	deezerBody := loadFixture(t, "deezer_search.json")
	itunesBody := loadFixture(t, "itunes_search.json")
	ccmixterBody := loadFixture(t, "ccmixter_search.json")
	archiveBody := loadFixture(t, "archive_search.json")
	lrclibBody := loadFixture(t, "lrclib_search.json")

	env.audiusSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		env.audiusHits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if strings.HasPrefix(r.URL.Path, "/v1/tracks/search") {
			if env.audiusEmptyCJK.Load() && aggregator.ContainsCJK(r.URL.Query().Get("query")) {
				_, _ = w.Write([]byte(`{"data":[]}`))
				return
			}
			_, _ = w.Write(audiusBody)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/v1/tracks/aud-oml-1") {
			_, _ = w.Write([]byte(`{"data":{"id":"aud-oml-1","title":"Midnight Lofi Chill","duration":182,"bpm":88,"license":"Open Music License (OML)","user":{"name":"Lofi Maker"}}}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))

	env.deezerSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if d := time.Duration(env.deezerDelay.Load()); d > 0 {
			select {
			case <-time.After(d):
			case <-r.Context().Done():
				return
			}
		}
		if env.deezerFail.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(deezerBody)
	}))

	env.itunesSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(itunesBody)
	}))

	env.ccmixterSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(ccmixterBody)
	}))

	env.archiveSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(archiveBody)
	}))

	env.lrclibSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(lrclibBody)
	}))

	env.selfHostedSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"sh-1","title":"Personal Local Track","artist":"Local Rip","duration_sec":180,"stream_url":"http://127.0.0.1/local/sh-1.mp3"}]}`))
	}))

	t.Cleanup(func() {
		env.audiusSrv.Close()
		env.deezerSrv.Close()
		env.itunesSrv.Close()
		env.ccmixterSrv.Close()
		env.archiveSrv.Close()
		env.lrclibSrv.Close()
		env.selfHostedSrv.Close()
	})
	return env
}

func (e *fixtureEnv) buildServer(enableSH, ackSH bool, timeout time.Duration) *server.Server {
	client := &http.Client{Timeout: 5 * time.Second}

	aud := source.NewAudiusSource(client)
	aud.BaseURL = e.audiusSrv.URL

	dz := source.NewDeezerSource(client)
	dz.BaseURL = e.deezerSrv.URL

	it := source.NewITunesSource(client)
	it.BaseURL = e.itunesSrv.URL

	cc := source.NewCCMixter(client)
	cc.BaseURL = e.ccmixterSrv.URL

	ar := source.NewArchive(client)
	ar.BaseURL = e.archiveSrv.URL

	lrc := source.NewLRCLIB(client)
	lrc.BaseURL = e.lrclibSrv.URL

	sh := source.NewSelfHosted(e.selfHostedSrv.URL, enableSH, ackSH, client)

	agg := aggregator.New(aggregator.Config{
		Sources:       []source.Source{aud, cc, ar, dz, it, sh},
		Lyrics:        lrc,
		CacheTTL:      5 * time.Minute,
		MaxConcurrent: 8,
		SourceTimeout: timeout,
	})
	return server.New(agg)
}

// Acceptance #1 (FR-M01): Select music from library -> returns track ready for timeline insertion.
func TestAcceptance01_FRM01_LibrarySelectReadyForTimeline(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&commercial_only=true", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var resp model.SearchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(resp.Results) == 0 {
		t.Fatalf("expected at least 1 commercial track ready for timeline")
	}
	if !resp.Results[0].CanAddToTimeline || !resp.Results[0].CanExport {
		t.Fatalf("expected top track to be timeline/export eligible, got %+v", resp.Results[0])
	}
}

// Acceptance #2 (FR-M02): Search "lofi" returns title/artist/duration/cover/license/BPM;
// when one source fails, returns available sources + partial_sources + "部分来源不可用".
func TestAcceptance02_FRM02_UnifiedSearchAndPartialFailure(t *testing.T) {
	env := newFixtureEnv(t)
	env.deezerFail.Store(true)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var resp model.SearchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(resp.Results) == 0 {
		t.Fatalf("expected available sources to still return tracks")
	}
	foundLofi := false
	for _, tr := range resp.Results {
		if tr.ID == "audius:aud-oml-1" {
			foundLofi = true
			if tr.Title == "" || tr.Artist == "" || tr.DurationSec <= 0 || tr.CoverURL == "" || tr.License == "" || tr.BPM != 88 {
				t.Fatalf("incomplete normalized track metadata: %+v", tr)
			}
		}
	}
	if !foundLofi {
		t.Fatalf("expected audius:aud-oml-1 in results")
	}
	if resp.PartialWarning != "部分来源不可用" {
		t.Fatalf("expected partial_warning '部分来源不可用', got %q", resp.PartialWarning)
	}
	if len(resp.PartialSources) != 1 || resp.PartialSources[0] != "deezer" {
		t.Fatalf("expected partial_sources=[deezer], got %v", resp.PartialSources)
	}
}

// Acceptance #3 (FR-M03): Audius full stream playable (302->CDN); Deezer/iTunes labeled
// "30 秒试听，不可用于成片" and forbidden from timeline; LRCLIB lyrics query works.
func TestAcceptance03_FRM03_AudiusStreamAndPreviewNotice(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	// 1) Audius stream -> 302 redirect
	streamReq := httptest.NewRequest(http.MethodGet, "/api/music/stream/audius/aud-oml-1", nil)
	streamRec := httptest.NewRecorder()
	srv.ServeHTTP(streamRec, streamReq)
	if streamRec.Code != http.StatusFound {
		t.Fatalf("expected 302 redirect for audius stream, got %d", streamRec.Code)
	}
	if loc := streamRec.Header().Get("Location"); !strings.Contains(loc, "/v1/tracks/aud-oml-1/stream") {
		t.Fatalf("unexpected audius redirect location: %q", loc)
	}

	// 2) Deezer & iTunes preview notice + forbidden from timeline
	searchReq := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&sources=deezer,itunes", nil)
	searchRec := httptest.NewRecorder()
	srv.ServeHTTP(searchRec, searchReq)
	var resp model.SearchResponse
	_ = json.Unmarshal(searchRec.Body.Bytes(), &resp)
	if len(resp.Results) < 2 {
		t.Fatalf("expected deezer and itunes results, got %d", len(resp.Results))
	}
	for _, tr := range resp.Results {
		if tr.PreviewNotice != "30 秒试听，不可用于成片" {
			t.Fatalf("expected preview notice for %s, got %q", tr.Source, tr.PreviewNotice)
		}
		if tr.CanAddToTimeline || tr.CanExport {
			t.Fatalf("expected %s to be blocked from timeline/export", tr.Source)
		}
	}

	// 3) Lyrics via LRCLIB
	lrcReq := httptest.NewRequest(http.MethodGet, "/api/music/lyrics?track=Midnight+Lofi+Chill&synced=true", nil)
	lrcRec := httptest.NewRecorder()
	srv.ServeHTTP(lrcRec, lrcReq)
	if lrcRec.Code != http.StatusOK || !strings.Contains(lrcRec.Body.String(), "[00:05.00]") {
		t.Fatalf("expected synced lyrics from LRCLIB, got code=%d body=%s", lrcRec.Code, lrcRec.Body.String())
	}
}

// Acceptance #4 (FR-M04): commercial_only excludes All rights reserved & CC BY-NC*;
// BPM range filter keeps tracks without BPM labeled "未知" instead of deleting them.
func TestAcceptance04_FRM04_CommercialAndBPMFilter(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&sources=audius&commercial_only=true&bpm_min=85&bpm_max=95", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	var resp model.SearchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}

	seenNoBPM := false
	for _, tr := range resp.Results {
		if tr.ID == "audius:aud-arr-3" || tr.ID == "audius:aud-nc-4" {
			t.Fatalf("non-commercial track %s must be excluded by commercial_only=true", tr.ID)
		}
		if tr.ID == "audius:aud-nobpm-5" {
			seenNoBPM = true
			if tr.BPMLabel != "未知" {
				t.Fatalf("expected unknown BPM label '未知', got %q", tr.BPMLabel)
			}
		}
	}
	if !seenNoBPM {
		t.Fatalf("track without BPM (aud-nobpm-5) was mistakenly deleted by BPM filter")
	}
}

// Acceptance #5 (FR-M05): Level A/B can add to timeline (fill full video + fade-out);
// Level C/D returns HTTP 403 + swap-track prompt.
func TestAcceptance05_FRM05_TimelineAddAnd403Block(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	// Level A & Level B allowed
	for _, tc := range []struct {
		name  string
		track model.MusicTrack
	}{
		{"LevelA", model.MusicTrack{ID: "audius:a1", Source: "audius", SourceID: "a1", Title: "OML Track", Artist: "Maker", License: "Open Music License (OML)", DurationSec: 120}},
		{"LevelB", model.MusicTrack{ID: "audius:b1", Source: "audius", SourceID: "b1", Title: "CCBY Track", Artist: "Maker", License: "CC BY 4.0", DurationSec: 120}},
	} {
		payload, _ := json.Marshal(model.TimelineAddRequest{Track: tc.track, VideoDurationSec: 45, FadeOutSec: 2.5})
		req := httptest.NewRequest(http.MethodPost, "/api/music/timeline/add", bytes.NewReader(payload))
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s expected 200, got %d: %s", tc.name, rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), `"fill_full_video":true`) || !strings.Contains(rec.Body.String(), `"fade_out_sec":2.5`) {
			t.Fatalf("%s expected fill_full_video + fade_out_sec in response: %s", tc.name, rec.Body.String())
		}
	}

	// Level C & Level D blocked with 403 + swap suggestion
	for _, tc := range []struct {
		name  string
		track model.MusicTrack
	}{
		{"LevelC_ARR", model.MusicTrack{ID: "audius:c1", Source: "audius", SourceID: "c1", Title: "ARR", License: "All rights reserved"}},
		{"LevelC_Deezer", model.MusicTrack{ID: "deezer:99", Source: "deezer", SourceID: "99", Title: "Preview", License: "30s Preview"}},
		{"LevelD_SelfHosted", model.MusicTrack{ID: "selfhosted:1", Source: "selfhosted", SourceID: "1", Title: "Local", License: "CC0"}},
	} {
		payload, _ := json.Marshal(model.TimelineAddRequest{Track: tc.track})
		req := httptest.NewRequest(http.MethodPost, "/api/music/timeline/add", bytes.NewReader(payload))
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s expected 403, got %d: %s", tc.name, rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), `"swap_suggestion":true`) {
			t.Fatalf("%s expected swap_suggestion prompt in 403 body: %s", tc.name, rec.Body.String())
		}
	}
}

// Acceptance #6 (FR-M09): Exact license tier classification matrix.
func TestAcceptance06_FRM09_LicenseClassificationMatrix(t *testing.T) {
	cases := []struct {
		raw    string
		source string
		want   model.LicenseLevel
	}{
		{"All rights reserved", "audius", model.LevelC},
		{"CC BY-NC-SA 4.0", "audius", model.LevelC},
		{"CC BY-NC 3.0", "ccmixter", model.LevelC},
		{"CC BY 4.0", "audius", model.LevelB},
		{"Open Music License (OML)", "audius", model.LevelA},
		{"CC0 1.0", "archive", model.LevelA},
		{"", "audius", model.LevelC},
		{"Unrecognized Custom License", "audius", model.LevelC},
		{"CC0 1.0", "selfhosted", model.LevelD},
		{"CC BY 4.0", "deezer", model.LevelC},
		{"CC BY 4.0", "itunes", model.LevelC},
	}
	for _, tc := range cases {
		got := license.Classify(tc.raw, tc.source)
		if got != tc.want {
			t.Errorf("Classify(%q, %q) = %s, want %s", tc.raw, tc.source, got, tc.want)
		}
	}
}

// Acceptance #7 (FR-M10): Adding to timeline writes license snapshot into motion.json;
// POST /api/music/verify-export audits snapshots offline and blocks C/D.
func TestAcceptance07_FRM10_MotionJSONSnapshotAndOfflineVerifyExport(t *testing.T) {
	tmpDir := t.TempDir()
	motionPath := filepath.Join(tmpDir, "motion.json")

	// Use an Aggregator with ZERO upstream sources to prove /timeline/add and /verify-export work 100% offline.
	srv := server.New(aggregator.New(aggregator.Config{}))

	addPayload, _ := json.Marshal(model.TimelineAddRequest{
		ProjectPath:      motionPath,
		VideoDurationSec: 30,
		FadeOutSec:       2,
		Track: model.MusicTrack{
			ID:       "audius:aud-oml-1",
			Source:   "audius",
			SourceID: "aud-oml-1",
			Title:    "Midnight Lofi Chill",
			Artist:   "Lofi Maker",
			License:  "Open Music License (OML)",
			LicenseSnapshot: model.LicenseSnapshot{
				Raw:       "Open Music License (OML)",
				SourceURL: "https://api.audius.co/v1/tracks/aud-oml-1",
				TermsVer:  "audius-oml-v1",
			},
		},
	})
	addReq := httptest.NewRequest(http.MethodPost, "/api/music/timeline/add", bytes.NewReader(addPayload))
	addRec := httptest.NewRecorder()
	srv.ServeHTTP(addRec, addReq)
	if addRec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", addRec.Code, addRec.Body.String())
	}

	rawMotion, err := os.ReadFile(motionPath)
	if err != nil {
		t.Fatalf("read motion.json: %v", err)
	}
	var doc struct {
		MusicTracks []model.MotionMusicSnapshot `json:"music_tracks"`
	}
	if err := json.Unmarshal(rawMotion, &doc); err != nil || len(doc.MusicTracks) != 1 {
		t.Fatalf("expected 1 persisted music_track in motion.json, got err=%v len=%d", err, len(doc.MusicTracks))
	}
	snap := doc.MusicTracks[0]
	if snap.Source != "audius" || snap.SourceID != "aud-oml-1" || snap.LicenseLevel != model.LevelA || snap.Attribution == "" || snap.LicenseSnapshot.CheckedAt == "" {
		t.Fatalf("incomplete license snapshot in motion.json: %+v", snap)
	}

	// Offline verify-export: passes with A-level snapshot, blocks when C/D is present.
	verifyReqBody, _ := json.Marshal(model.VerifyExportRequest{
		Tracks: []model.VerifyTrackItem{
			{
				ID:              snap.ID,
				Source:          snap.Source,
				SourceID:        snap.SourceID,
				Title:           snap.Title,
				Artist:          snap.Artist,
				License:         snap.License,
				LicenseLevel:    snap.LicenseLevel,
				LicenseSnapshot: snap.LicenseSnapshot,
				Attribution:     snap.Attribution,
			},
			{
				ID:              "selfhosted:sh-1",
				Source:          "selfhosted",
				SourceID:        "sh-1",
				Title:           "SelfHosted",
				License:         "Self-hosted",
				LicenseSnapshot: model.LicenseSnapshot{Raw: "Self-hosted"},
			},
		},
	})
	vReq := httptest.NewRequest(http.MethodPost, "/api/music/verify-export", bytes.NewReader(verifyReqBody))
	vRec := httptest.NewRecorder()
	srv.ServeHTTP(vRec, vReq)
	var vResp model.VerifyExportResponse
	_ = json.Unmarshal(vRec.Body.Bytes(), &vResp)
	if vResp.ExportAllowed {
		t.Fatalf("expected export_allowed=false when LevelD track is present")
	}
	if len(vResp.Checks) != 2 || !vResp.Checks[0].CanExport || vResp.Checks[1].CanExport {
		t.Fatalf("unexpected verify-export checks: %+v", vResp.Checks)
	}
}

// Acceptance #8 (FR-M11): A/B export auto-generates attribution (title/artist/source/license);
// missing attribution returns missing_attribution=true and blocks export.
func TestAcceptance08_FRM11_AttributionGenerationAndMissingBlock(t *testing.T) {
	srv := server.New(aggregator.New(aggregator.Config{}))

	// 1) Generate attribution
	attrPayload, _ := json.Marshal(model.AttributionRequest{
		Tracks: []model.VerifyTrackItem{{
			Title:   "Coffee Shop Rain",
			Artist:  "BeatSmith",
			Source:  "audius",
			License: "CC BY 4.0",
		}},
	})
	aReq := httptest.NewRequest(http.MethodPost, "/api/music/attribution", bytes.NewReader(attrPayload))
	aRec := httptest.NewRecorder()
	srv.ServeHTTP(aRec, aReq)
	var aResp model.AttributionResponse
	_ = json.Unmarshal(aRec.Body.Bytes(), &aResp)
	if len(aResp.Lines) != 1 ||
		!strings.Contains(aResp.Lines[0], "Coffee Shop Rain") ||
		!strings.Contains(aResp.Lines[0], "BeatSmith") ||
		!strings.Contains(aResp.Lines[0], "Audius") ||
		!strings.Contains(aResp.Lines[0], "CC BY 4.0") {
		t.Fatalf("attribution missing required fields: %+v", aResp)
	}

	// 2) Missing attribution blocks commercial export with missing_attribution=true
	verifyPayload, _ := json.Marshal(model.VerifyExportRequest{
		Tracks: []model.VerifyTrackItem{{
			ID:              "audius:aud-ccby-2",
			Source:          "audius",
			SourceID:        "aud-ccby-2",
			Title:           "Coffee Shop Rain",
			Artist:          "BeatSmith",
			License:         "CC BY 4.0",
			LicenseSnapshot: model.LicenseSnapshot{Raw: "CC BY 4.0"},
			Attribution:     "",
		}},
	})
	vReq := httptest.NewRequest(http.MethodPost, "/api/music/verify-export", bytes.NewReader(verifyPayload))
	vRec := httptest.NewRecorder()
	srv.ServeHTTP(vRec, vReq)
	var vResp model.VerifyExportResponse
	_ = json.Unmarshal(vRec.Body.Bytes(), &vResp)
	if vResp.ExportAllowed || len(vResp.Checks) != 1 || !vResp.Checks[0].MissingAttribution {
		t.Fatalf("expected missing_attribution=true and export_allowed=false, got %+v", vResp)
	}
}

// Acceptance #9 (FR-M12): iTunes trackTimeMillis=194000 -> duration_sec=194; consistent schema across sources.
func TestAcceptance09_FRM12_NormalizationITunesMillis(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&sources=itunes", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	var resp model.SearchResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if len(resp.Results) != 1 {
		t.Fatalf("expected 1 itunes track, got %d", len(resp.Results))
	}
	if resp.Results[0].DurationSec != 194 {
		t.Fatalf("expected duration_sec=194 from trackTimeMillis=194000, got %v", resp.Results[0].DurationSec)
	}
}

// Acceptance #10 (FR-M13): Second identical search hits TTL cache without increasing upstream calls;
// concurrent identical searches coalesce via singleflight.
func TestAcceptance10_FRM13_TTLCacheAndConcurrencyDedup(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	// 10 concurrent identical searches
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&sources=audius", nil)
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
		}()
	}
	wg.Wait()

	if hits := env.audiusHits.Load(); hits != 1 {
		t.Fatalf("expected singleflight to coalesce concurrent calls to 1 upstream hit, got %d", hits)
	}

	// Sequential repeat search hits TTL cache
	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&sources=audius", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	var resp model.SearchResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if !resp.CacheHit {
		t.Fatalf("expected cache_hit=true on repeat search")
	}
	if hits := env.audiusHits.Load(); hits != 1 {
		t.Fatalf("expected upstream hit count to remain 1 on cache hit, got %d", hits)
	}
}

// Acceptance #11 (FR-M14): enable_selfhosted=false excludes selfhosted; enabling requires risk ack;
// even when enabled, selfhosted is Level D and blocked from commercial export.
func TestAcceptance11_FRM14_SelfHostedGuardAndLevelDBlock(t *testing.T) {
	env := newFixtureEnv(t)
	srv := env.buildServer(true, true, source.DefaultSourceTimeout)

	// 1) Default enable_selfhosted=false -> excluded
	req1 := httptest.NewRequest(http.MethodGet, "/api/music/search?q=local", nil)
	rec1 := httptest.NewRecorder()
	srv.ServeHTTP(rec1, req1)
	var resp1 model.SearchResponse
	_ = json.Unmarshal(rec1.Body.Bytes(), &resp1)
	for _, tr := range resp1.Results {
		if tr.Source == "selfhosted" {
			t.Fatalf("selfhosted must not appear when enable_selfhosted=false")
		}
	}

	// 2) enable_selfhosted=true WITHOUT selfhosted_risk_ack=true -> still excluded
	req2 := httptest.NewRequest(http.MethodGet, "/api/music/search?q=local&enable_selfhosted=true", nil)
	rec2 := httptest.NewRecorder()
	srv.ServeHTTP(rec2, req2)
	var resp2 model.SearchResponse
	_ = json.Unmarshal(rec2.Body.Bytes(), &resp2)
	for _, tr := range resp2.Results {
		if tr.Source == "selfhosted" {
			t.Fatalf("selfhosted must require explicit risk acknowledgement")
		}
	}

	// 3) Both enabled + risk_ack -> included, strictly Level D, blocked from timeline & export
	req3 := httptest.NewRequest(http.MethodGet, "/api/music/search?q=local&sources=selfhosted&enable_selfhosted=true&selfhosted_risk_ack=true", nil)
	rec3 := httptest.NewRecorder()
	srv.ServeHTTP(rec3, req3)
	var resp3 model.SearchResponse
	_ = json.Unmarshal(rec3.Body.Bytes(), &resp3)
	if len(resp3.Results) != 1 {
		t.Fatalf("expected 1 selfhosted track when explicitly enabled & acked, got %d", len(resp3.Results))
	}
	sh := resp3.Results[0]
	if sh.LicenseLevel != model.LevelD || sh.CanAddToTimeline || sh.CanExport {
		t.Fatalf("selfhosted track must be Level D and non-exportable: %+v", sh)
	}
}

// Acceptance #12 (FR-M07): CJK query does not error; falls back to ccMixter & Internet Archive when Audius lacks results.
func TestAcceptance12_FRM07_CJKQueryFallback(t *testing.T) {
	env := newFixtureEnv(t)
	env.audiusEmptyCJK.Store(true)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)

	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=%E5%8F%A4%E9%A3%8E&sources=audius", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on CJK query, got %d", rec.Code)
	}
	var resp model.SearchResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	hasCC, hasArch := false, false
	for _, tr := range resp.Results {
		if tr.Source == "ccmixter" {
			hasCC = true
		}
		if tr.Source == "archive" {
			hasArch = true
		}
	}
	if !hasCC || !hasArch {
		t.Fatalf("expected CJK fallback to include both ccmixter and archive results, got %+v", resp.Results)
	}
}

// Acceptance #13 (NFR-13): Per-source timeout 2s default; single slow/hanging source does not drag down search.
func TestAcceptance13_NFR13_PerSourceTimeoutIsolation(t *testing.T) {
	if source.DefaultSourceTimeout != 2*time.Second {
		t.Fatalf("expected DefaultSourceTimeout=2s, got %v", source.DefaultSourceTimeout)
	}
	env := newFixtureEnv(t)
	env.deezerDelay.Store(int64(3 * time.Second))
	srv := env.buildServer(false, false, 150*time.Millisecond)

	start := time.Now()
	req := httptest.NewRequest(http.MethodGet, "/api/music/search?q=lofi&sources=audius,deezer", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	elapsed := time.Since(start)

	if elapsed > 1*time.Second {
		t.Fatalf("slow source dragged down search: elapsed=%v", elapsed)
	}
	var resp model.SearchResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if len(resp.Results) == 0 {
		t.Fatalf("expected healthy audius results despite deezer timeout")
	}
	if resp.PartialWarning != "部分来源不可用" || len(resp.PartialSources) != 1 || resp.PartialSources[0] != "deezer" {
		t.Fatalf("expected deezer in partial_sources, got warning=%q sources=%v", resp.PartialWarning, resp.PartialSources)
	}
}

// Acceptance #14 (General): Zero third-party dependencies in go.mod & offline DI testability.
func TestAcceptance14_OfflineDIAndZeroThirdPartyDeps(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "go.mod"))
	if err != nil {
		t.Fatalf("read go.mod: %v", err)
	}
	if strings.Contains(string(raw), "require ") || strings.Contains(string(raw), "require(") {
		t.Fatalf("go.mod must have zero third-party dependencies (stdlib only), found:\n%s", string(raw))
	}
	// Also confirm Recommend endpoint works offline with context
	env := newFixtureEnv(t)
	srv := env.buildServer(false, false, source.DefaultSourceTimeout)
	req := httptest.NewRequest(http.MethodGet, "/api/music/recommend?mood=chill&target_bpm=90", nil).WithContext(context.Background())
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 from /api/music/recommend, got %d", rec.Code)
	}
}

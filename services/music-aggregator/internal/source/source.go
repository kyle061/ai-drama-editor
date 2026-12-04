package source

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"music-aggregator/internal/attribution"
	"music-aggregator/internal/license"
	"music-aggregator/internal/model"
)

// DefaultSourceTimeout enforces NFR-13 (per-source timeout <= 2s).
const DefaultSourceTimeout = 2 * time.Second

// HTTPDoer enables dependency injection for offline fixture testing (Acceptance #14).
type HTTPDoer interface {
	Do(req *http.Request) (*http.Response, error)
}

// Source is the unified contract implemented by every music provider adapter.
type Source interface {
	Name() string
	Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error)
	GetTrack(ctx context.Context, id string) (*model.MusicTrack, error)
	StreamURL(id string) string
}

// LyricsProvider fetches plain or synced lyrics (LRCLIB).
type LyricsProvider interface {
	SearchLyrics(ctx context.Context, track, artist string, synced bool) ([]model.LyricsResult, error)
}

// NewDefaultHTTPClient returns a standard library HTTP client with sensible pooling.
func NewDefaultHTTPClient() *http.Client {
	return &http.Client{
		Timeout: DefaultSourceTimeout,
		Transport: &http.Transport{
			MaxIdleConns:        32,
			MaxIdleConnsPerHost: 8,
			IdleConnTimeout:     60 * time.Second,
		},
	}
}

func doGetJSON(ctx context.Context, client HTTPDoer, rawURL string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "ADu-Director-MusicAggregator/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("upstream status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	return json.Unmarshal(body, out)
}

// FinalizeTrack applies unified license classification, attribution, BPM label,
// and preview notices so every source emits a strictly normalized MusicTrack (FR-M09/M11/M12).
func FinalizeTrack(tr model.MusicTrack, termsVer string) model.MusicTrack {
	tr.LicenseLevel = license.Classify(tr.License, tr.Source)
	tr.CanAddToTimeline = tr.LicenseLevel.CanAddToTimeline()
	tr.CanExport = tr.LicenseLevel.CanExport()
	tr.NeedsAttribution = license.RequiresAttribution(tr.LicenseLevel, tr.License)

	if tr.BPM > 0 {
		tr.BPMLabel = fmt.Sprintf("%.0f BPM", tr.BPM)
	} else {
		tr.BPMLabel = "未知"
	}

	if tr.Source == "deezer" || tr.Source == "itunes" {
		tr.PreviewNotice = "30 秒试听，不可用于成片"
		tr.StreamURL = ""
	} else if tr.LicenseLevel == model.LevelC {
		tr.PreviewNotice = "仅限试听（非商用授权），不可用于成片"
	} else if tr.LicenseLevel == model.LevelD {
		tr.PreviewNotice = "自建个人音源（D 级），禁止商用导出"
	}

	if tr.CanExport {
		tr.Attribution = attribution.BuildForTrack(tr)
	} else {
		tr.Attribution = ""
	}

	if tr.LicenseSnapshot.CheckedAt == "" {
		tr.LicenseSnapshot = model.LicenseSnapshot{
			Raw:       tr.License,
			SourceURL: tr.LicenseSnapshot.SourceURL,
			CheckedAt: time.Now().UTC().Format(time.RFC3339),
			TermsVer:  termsVer,
		}
	}
	return tr
}

package source

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"music-aggregator/internal/model"
)

// ErrSelfHostedDisabled is returned when the optional self-hosted source is not explicitly enabled
// with risk acknowledgement (FR-M14).
var ErrSelfHostedDisabled = errors.New("selfhosted source is disabled by default; requires enable_selfhosted=true and explicit risk acknowledgement")

// SelfHostedSource connects to a user-provided local reverse-engineered music proxy (P2 / FR-M14).
// It is disabled by default and every returned track is unconditionally classified as Level D
// (cannot be added to commercial timeline or exported).
type SelfHostedSource struct {
	BaseURL          string
	Enabled          bool
	RiskAcknowledged bool
	Client           HTTPDoer
}

// NewSelfHosted creates a SelfHostedSource. Disabled unless both enabled and riskAck are true.
func NewSelfHosted(baseURL string, enabled, riskAck bool, client HTTPDoer) *SelfHostedSource {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &SelfHostedSource{
		BaseURL:          baseURL,
		Enabled:          enabled,
		RiskAcknowledged: riskAck,
		Client:           client,
	}
}

func (s *SelfHostedSource) Name() string { return "selfhosted" }

// IsActive reports whether the user has both enabled self-hosted mode and acknowledged risks.
func (s *SelfHostedSource) IsActive() bool {
	return s.Enabled && s.RiskAcknowledged && strings.TrimSpace(s.BaseURL) != ""
}

type selfHostedResp struct {
	Data []selfHostedTrack `json:"data"`
}

type selfHostedTrack struct {
	ID          string  `json:"id"`
	Title       string  `json:"title"`
	Artist      string  `json:"artist"`
	DurationSec float64 `json:"duration_sec"`
	CoverURL    string  `json:"cover_url"`
	StreamURL   string  `json:"stream_url"`
}

func (s *SelfHostedSource) Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error) {
	if !s.IsActive() {
		return nil, ErrSelfHostedDisabled
	}
	if limit <= 0 || limit > 25 {
		limit = 10
	}
	params := url.Values{}
	params.Set("q", query)
	params.Set("limit", strconv.Itoa(limit))
	endpoint := strings.TrimRight(s.BaseURL, "/") + "/search?" + params.Encode()

	var resp selfHostedResp
	if err := doGetJSON(ctx, s.Client, endpoint, &resp); err != nil {
		return nil, fmt.Errorf("selfhosted search: %w", err)
	}

	tracks := make([]model.MusicTrack, 0, len(resp.Data))
	for _, it := range resp.Data {
		tracks = append(tracks, s.normalize(it))
		if len(tracks) >= limit {
			break
		}
	}
	return tracks, nil
}

func (s *SelfHostedSource) GetTrack(ctx context.Context, id string) (*model.MusicTrack, error) {
	if !s.IsActive() {
		return nil, ErrSelfHostedDisabled
	}
	endpoint := strings.TrimRight(s.BaseURL, "/") + "/track/" + url.PathEscape(id)
	var it selfHostedTrack
	if err := doGetJSON(ctx, s.Client, endpoint, &it); err != nil {
		return nil, fmt.Errorf("selfhosted track %s: %w", id, err)
	}
	tr := s.normalize(it)
	return &tr, nil
}

func (s *SelfHostedSource) StreamURL(id string) string {
	if !s.IsActive() {
		return ""
	}
	return strings.TrimRight(s.BaseURL, "/") + "/stream/" + url.PathEscape(id)
}

func (s *SelfHostedSource) normalize(it selfHostedTrack) model.MusicTrack {
	stream := it.StreamURL
	if stream == "" {
		stream = s.StreamURL(it.ID)
	}
	tr := model.MusicTrack{
		ID:          "selfhosted:" + it.ID,
		Source:      "selfhosted",
		SourceID:    it.ID,
		Title:       it.Title,
		Artist:      it.Artist,
		DurationSec: it.DurationSec,
		CoverURL:    it.CoverURL,
		PreviewURL:  stream,
		StreamURL:   stream,
		License:     "Self-hosted (Personal/Internal Only)",
		LicenseSnapshot: model.LicenseSnapshot{
			Raw:       "Self-hosted (Personal/Internal Only)",
			SourceURL: s.BaseURL,
			TermsVer:  "selfhosted-d-only",
		},
	}
	// FinalizeTrack classifies source=="selfhosted" unconditionally as LevelD.
	return FinalizeTrack(tr, "selfhosted-d-only")
}

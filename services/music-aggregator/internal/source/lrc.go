package source

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"music-aggregator/internal/model"
)

const defaultLRCLIBBaseURL = "https://lrclib.net"

// LRCLIBClient fetches plain and synced lyrics from LRCLIB (FR-M03 / P1).
type LRCLIBClient struct {
	BaseURL string
	Client  HTTPDoer
}

// NewLRCLIB creates an LRCLIBClient using the provided HTTPDoer.
func NewLRCLIB(client HTTPDoer) *LRCLIBClient {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &LRCLIBClient{
		BaseURL: defaultLRCLIBBaseURL,
		Client:  client,
	}
}

type lrclibItem struct {
	ID           int     `json:"id"`
	TrackName    string  `json:"trackName"`
	ArtistName   string  `json:"artistName"`
	Duration     float64 `json:"duration"`
	PlainLyrics  string  `json:"plainLyrics"`
	SyncedLyrics string  `json:"syncedLyrics"`
}

func (l *LRCLIBClient) SearchLyrics(ctx context.Context, track, artist string, synced bool) ([]model.LyricsResult, error) {
	q := strings.TrimSpace(track)
	if artist != "" {
		q = strings.TrimSpace(q + " " + artist)
	}
	if q == "" {
		return nil, fmt.Errorf("lrclib: track or artist required")
	}

	params := url.Values{}
	params.Set("q", q)
	endpoint := strings.TrimRight(l.BaseURL, "/") + "/api/search?" + params.Encode()

	var items []lrclibItem
	if err := doGetJSON(ctx, l.Client, endpoint, &items); err != nil {
		return nil, fmt.Errorf("lrclib search: %w", err)
	}

	results := make([]model.LyricsResult, 0, len(items))
	for _, it := range items {
		if synced && strings.TrimSpace(it.SyncedLyrics) == "" {
			continue
		}
		results = append(results, model.LyricsResult{
			TrackName:    it.TrackName,
			ArtistName:   it.ArtistName,
			DurationSec:  it.Duration,
			PlainLyrics:  it.PlainLyrics,
			SyncedLyrics: it.SyncedLyrics,
		})
	}
	return results, nil
}

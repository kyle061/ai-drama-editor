package source

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"music-aggregator/internal/model"
)

// DeezerSource provides metadata + 30s preview (strictly LevelC, forbidden from timeline/export).
type DeezerSource struct {
	BaseURL string
	Client  HTTPDoer
}

func NewDeezerSource(client HTTPDoer) *DeezerSource {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &DeezerSource{
		BaseURL: "https://api.deezer.com",
		Client:  client,
	}
}

func (d *DeezerSource) Name() string { return "deezer" }

type deezerTrackDTO struct {
	ID       int64   `json:"id"`
	Title    string  `json:"title"`
	Duration float64 `json:"duration"`
	Preview  string  `json:"preview"`
	Link     string  `json:"link"`
	Artist   struct {
		Name string `json:"name"`
	} `json:"artist"`
	Album struct {
		CoverMedium string `json:"cover_medium"`
	} `json:"album"`
}

func (d *DeezerSource) mapTrack(item deezerTrackDTO) model.MusicTrack {
	sid := strconv.FormatInt(item.ID, 10)
	tr := model.MusicTrack{
		ID:          "deezer:" + sid,
		Source:      "deezer",
		SourceID:    sid,
		Title:       item.Title,
		Artist:      item.Artist.Name,
		DurationSec: item.Duration,
		CoverURL:    item.Album.CoverMedium,
		PreviewURL:  item.Preview,
		License:     "30s Preview Only (All rights reserved)",
		LicenseSnapshot: model.LicenseSnapshot{
			Raw:       "30s Preview Only (All rights reserved)",
			SourceURL: item.Link,
			TermsVer:  "deezer-preview-only",
		},
	}
	return FinalizeTrack(tr, "deezer-preview-only")
}

func (d *DeezerSource) Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error) {
	if limit <= 0 {
		limit = 20
	}
	endpoint := fmt.Sprintf("%s/search?q=%s&limit=%d",
		strings.TrimRight(d.BaseURL, "/"),
		url.QueryEscape(query),
		limit,
	)
	var resp struct {
		Data []deezerTrackDTO `json:"data"`
	}
	if err := doGetJSON(ctx, d.Client, endpoint, &resp); err != nil {
		return nil, err
	}
	out := make([]model.MusicTrack, 0, len(resp.Data))
	for _, item := range resp.Data {
		out = append(out, d.mapTrack(item))
	}
	return out, nil
}

func (d *DeezerSource) GetTrack(ctx context.Context, id string) (*model.MusicTrack, error) {
	endpoint := fmt.Sprintf("%s/track/%s", strings.TrimRight(d.BaseURL, "/"), url.PathEscape(id))
	var item deezerTrackDTO
	if err := doGetJSON(ctx, d.Client, endpoint, &item); err != nil {
		return nil, err
	}
	if item.ID == 0 {
		return nil, fmt.Errorf("deezer track not found: %s", id)
	}
	tr := d.mapTrack(item)
	return &tr, nil
}

func (d *DeezerSource) StreamURL(id string) string {
	return ""
}

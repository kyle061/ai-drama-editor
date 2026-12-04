package source

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"music-aggregator/internal/model"
)

// AudiusSource implements the primary Audius directory API (no API key required).
type AudiusSource struct {
	BaseURL string
	AppName string
	Client  HTTPDoer
}

func NewAudiusSource(client HTTPDoer) *AudiusSource {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &AudiusSource{
		BaseURL: "https://api.audius.co",
		AppName: "adu-director",
		Client:  client,
	}
}

func (a *AudiusSource) Name() string { return "audius" }

type audiusTrackDTO struct {
	ID             string  `json:"id"`
	Title          string  `json:"title"`
	Duration       float64 `json:"duration"`
	Genre          string  `json:"genre"`
	Mood           string  `json:"mood"`
	BPM            float64 `json:"bpm"`
	License        string  `json:"license"`
	IsDownloadable bool    `json:"is_downloadable"`
	Artwork        struct {
		Small  string `json:"150x150"`
		Medium string `json:"480x480"`
	} `json:"artwork"`
	User struct {
		Name   string `json:"name"`
		Handle string `json:"handle"`
	} `json:"user"`
}

func (a *AudiusSource) mapTrack(d audiusTrackDTO) model.MusicTrack {
	artist := d.User.Name
	if artist == "" {
		artist = d.User.Handle
	}
	cover := d.Artwork.Medium
	if cover == "" {
		cover = d.Artwork.Small
	}
	streamURL := a.StreamURL(d.ID)
	tr := model.MusicTrack{
		ID:          "audius:" + d.ID,
		Source:      "audius",
		SourceID:    d.ID,
		Title:       d.Title,
		Artist:      artist,
		DurationSec: d.Duration,
		BPM:         d.BPM,
		Genre:       d.Genre,
		Mood:        d.Mood,
		CoverURL:    cover,
		StreamURL:   streamURL,
		PreviewURL:  streamURL,
		License:     d.License,
		LicenseSnapshot: model.LicenseSnapshot{
			Raw:       d.License,
			SourceURL: fmt.Sprintf("%s/v1/tracks/%s?app_name=%s", strings.TrimRight(a.BaseURL, "/"), url.PathEscape(d.ID), url.QueryEscape(a.AppName)),
			TermsVer:  "audius-oml-v1",
		},
	}
	return FinalizeTrack(tr, "audius-oml-v1")
}

func (a *AudiusSource) Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error) {
	if limit <= 0 {
		limit = 20
	}
	endpoint := fmt.Sprintf("%s/v1/tracks/search?query=%s&app_name=%s&limit=%d",
		strings.TrimRight(a.BaseURL, "/"),
		url.QueryEscape(query),
		url.QueryEscape(a.AppName),
		limit,
	)
	var resp struct {
		Data []audiusTrackDTO `json:"data"`
	}
	if err := doGetJSON(ctx, a.Client, endpoint, &resp); err != nil {
		return nil, err
	}
	out := make([]model.MusicTrack, 0, len(resp.Data))
	for _, item := range resp.Data {
		if item.ID == "" {
			continue
		}
		out = append(out, a.mapTrack(item))
	}
	return out, nil
}

func (a *AudiusSource) GetTrack(ctx context.Context, id string) (*model.MusicTrack, error) {
	endpoint := fmt.Sprintf("%s/v1/tracks/%s?app_name=%s",
		strings.TrimRight(a.BaseURL, "/"),
		url.PathEscape(id),
		url.QueryEscape(a.AppName),
	)
	var resp struct {
		Data audiusTrackDTO `json:"data"`
	}
	if err := doGetJSON(ctx, a.Client, endpoint, &resp); err != nil {
		return nil, err
	}
	if resp.Data.ID == "" {
		return nil, fmt.Errorf("audius track not found: %s", id)
	}
	tr := a.mapTrack(resp.Data)
	return &tr, nil
}

func (a *AudiusSource) StreamURL(id string) string {
	return fmt.Sprintf("%s/v1/tracks/%s/stream?app_name=%s",
		strings.TrimRight(a.BaseURL, "/"),
		url.PathEscape(id),
		url.QueryEscape(a.AppName),
	)
}

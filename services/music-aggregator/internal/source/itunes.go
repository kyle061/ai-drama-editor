package source

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"music-aggregator/internal/model"
)

// ITunesSource provides metadata + 30s preview (strictly LevelC, normalizes trackTimeMillis -> duration_sec).
type ITunesSource struct {
	BaseURL string
	Client  HTTPDoer
}

func NewITunesSource(client HTTPDoer) *ITunesSource {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &ITunesSource{
		BaseURL: "https://itunes.apple.com",
		Client:  client,
	}
}

func (i *ITunesSource) Name() string { return "itunes" }

type itunesTrackDTO struct {
	TrackID         int64  `json:"trackId"`
	TrackName       string `json:"trackName"`
	ArtistName      string `json:"artistName"`
	TrackTimeMillis int64  `json:"trackTimeMillis"`
	PrimaryGenre    string `json:"primaryGenreName"`
	ArtworkURL100   string `json:"artworkUrl100"`
	PreviewURL      string `json:"previewUrl"`
	TrackViewURL    string `json:"trackViewUrl"`
}

func (i *ITunesSource) mapTrack(item itunesTrackDTO) model.MusicTrack {
	sid := strconv.FormatInt(item.TrackID, 10)
	// FR-M12: Normalize milliseconds to seconds (e.g. 194000 -> 194)
	durationSec := float64(item.TrackTimeMillis) / 1000.0
	tr := model.MusicTrack{
		ID:          "itunes:" + sid,
		Source:      "itunes",
		SourceID:    sid,
		Title:       item.TrackName,
		Artist:      item.ArtistName,
		DurationSec: durationSec,
		Genre:       item.PrimaryGenre,
		CoverURL:    item.ArtworkURL100,
		PreviewURL:  item.PreviewURL,
		License:     "30s Preview Only (All rights reserved)",
		LicenseSnapshot: model.LicenseSnapshot{
			Raw:       "30s Preview Only (All rights reserved)",
			SourceURL: item.TrackViewURL,
			TermsVer:  "itunes-preview-only",
		},
	}
	return FinalizeTrack(tr, "itunes-preview-only")
}

func (i *ITunesSource) Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error) {
	if limit <= 0 {
		limit = 20
	}
	endpoint := fmt.Sprintf("%s/search?term=%s&media=music&entity=song&limit=%d",
		strings.TrimRight(i.BaseURL, "/"),
		url.QueryEscape(query),
		limit,
	)
	var resp struct {
		Results []itunesTrackDTO `json:"results"`
	}
	if err := doGetJSON(ctx, i.Client, endpoint, &resp); err != nil {
		return nil, err
	}
	out := make([]model.MusicTrack, 0, len(resp.Results))
	for _, item := range resp.Results {
		if item.TrackID == 0 {
			continue
		}
		out = append(out, i.mapTrack(item))
	}
	return out, nil
}

func (i *ITunesSource) GetTrack(ctx context.Context, id string) (*model.MusicTrack, error) {
	endpoint := fmt.Sprintf("%s/lookup?id=%s", strings.TrimRight(i.BaseURL, "/"), url.QueryEscape(id))
	var resp struct {
		Results []itunesTrackDTO `json:"results"`
	}
	if err := doGetJSON(ctx, i.Client, endpoint, &resp); err != nil {
		return nil, err
	}
	if len(resp.Results) == 0 {
		return nil, fmt.Errorf("itunes track not found: %s", id)
	}
	tr := i.mapTrack(resp.Results[0])
	return &tr, nil
}

func (i *ITunesSource) StreamURL(id string) string {
	return ""
}

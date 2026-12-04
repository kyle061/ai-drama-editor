package source

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"music-aggregator/internal/model"
)

const defaultArchiveBaseURL = "https://archive.org"

// ArchiveSource queries Internet Archive audio items (CC0 / Public Domain / CC BY) (FR-M07).
type ArchiveSource struct {
	BaseURL string
	Client  HTTPDoer
}

// NewArchive creates an ArchiveSource with the given HTTPDoer.
func NewArchive(client HTTPDoer) *ArchiveSource {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &ArchiveSource{
		BaseURL: defaultArchiveBaseURL,
		Client:  client,
	}
}

func (a *ArchiveSource) Name() string { return "archive" }

type archiveSearchResp struct {
	Response struct {
		Docs []archiveDoc `json:"docs"`
	} `json:"response"`
}

type archiveDoc struct {
	Identifier string  `json:"identifier"`
	Title      string  `json:"title"`
	Creator    string  `json:"creator"`
	LicenseURL string  `json:"licenseurl"`
	License    string  `json:"license"`
	Length     string  `json:"length"`
	Duration   float64 `json:"duration_sec"`
}

func (a *ArchiveSource) Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error) {
	if limit <= 0 || limit > 25 {
		limit = 10
	}
	q := fmt.Sprintf("mediatype:audio AND (%s)", strings.TrimSpace(query))
	params := url.Values{}
	params.Set("q", q)
	params.Set("output", "json")
	params.Set("rows", strconv.Itoa(limit))
	endpoint := strings.TrimRight(a.BaseURL, "/") + "/advancedsearch.php?" + params.Encode()

	var resp archiveSearchResp
	if err := doGetJSON(ctx, a.Client, endpoint, &resp); err != nil {
		return nil, fmt.Errorf("archive search: %w", err)
	}

	tracks := make([]model.MusicTrack, 0, len(resp.Response.Docs))
	for _, d := range resp.Response.Docs {
		tracks = append(tracks, a.normalize(d))
		if len(tracks) >= limit {
			break
		}
	}
	return tracks, nil
}

func (a *ArchiveSource) GetTrack(ctx context.Context, id string) (*model.MusicTrack, error) {
	params := url.Values{}
	params.Set("q", "identifier:"+id)
	params.Set("output", "json")
	params.Set("rows", "1")
	endpoint := strings.TrimRight(a.BaseURL, "/") + "/advancedsearch.php?" + params.Encode()

	var resp archiveSearchResp
	if err := doGetJSON(ctx, a.Client, endpoint, &resp); err != nil {
		return nil, fmt.Errorf("archive track %s: %w", id, err)
	}
	if len(resp.Response.Docs) == 0 {
		return nil, fmt.Errorf("archive track %s: not found", id)
	}
	tr := a.normalize(resp.Response.Docs[0])
	return &tr, nil
}

func (a *ArchiveSource) StreamURL(id string) string {
	esc := url.PathEscape(id)
	return fmt.Sprintf("%s/download/%s/%s.mp3", strings.TrimRight(a.BaseURL, "/"), esc, esc)
}

func (a *ArchiveSource) normalize(d archiveDoc) model.MusicTrack {
	licenseStr := strings.TrimSpace(d.License)
	if licenseStr == "" {
		licenseStr = mapArchiveLicenseURL(d.LicenseURL)
	}
	duration := d.Duration
	if duration <= 0 && d.Length != "" {
		duration = parseClockDuration(d.Length)
	}
	streamURL := a.StreamURL(d.Identifier)
	sourceURL := fmt.Sprintf("%s/details/%s", strings.TrimRight(a.BaseURL, "/"), url.PathEscape(d.Identifier))

	tr := model.MusicTrack{
		ID:          "archive:" + d.Identifier,
		Source:      "archive",
		SourceID:    d.Identifier,
		Title:       d.Title,
		Artist:      d.Creator,
		DurationSec: duration,
		PreviewURL:  streamURL,
		StreamURL:   streamURL,
		License:     licenseStr,
		LicenseSnapshot: model.LicenseSnapshot{
			Raw:       licenseStr,
			SourceURL: sourceURL,
			TermsVer:  "archive-advancedsearch-v1",
		},
	}
	return FinalizeTrack(tr, "archive-advancedsearch-v1")
}

func mapArchiveLicenseURL(rawURL string) string {
	lower := strings.ToLower(strings.TrimSpace(rawURL))
	switch {
	case strings.Contains(lower, "/publicdomain/zero/"):
		return "CC0 1.0"
	case strings.Contains(lower, "/publicdomain/mark/"):
		return "Public Domain"
	case strings.Contains(lower, "/licenses/by-nc"):
		return "CC BY-NC 4.0"
	case strings.Contains(lower, "/licenses/by-sa/"):
		return "CC BY-SA 4.0"
	case strings.Contains(lower, "/licenses/by/"):
		return "CC BY 4.0"
	default:
		return ""
	}
}

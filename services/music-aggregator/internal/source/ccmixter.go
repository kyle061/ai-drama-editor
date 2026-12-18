package source

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"music-aggregator/internal/model"
)

const defaultCCMixterBaseURL = "https://ccmixter.org"

// CCMixterSource queries ccMixter CC BY / commercial-friendly tracks with BPM metadata (FR-M04 / FR-M07).
type CCMixterSource struct {
	BaseURL string
	Client  HTTPDoer
}

// NewCCMixter creates a CCMixterSource with the given HTTPDoer.
func NewCCMixter(client HTTPDoer) *CCMixterSource {
	if client == nil {
		client = NewDefaultHTTPClient()
	}
	return &CCMixterSource{
		BaseURL: defaultCCMixterBaseURL,
		Client:  client,
	}
}

func (c *CCMixterSource) Name() string { return "ccmixter" }

type ccMixterFile struct {
	DownloadURL string `json:"download_url"`
	FileExtra   struct {
		Duration string `json:"ps"`
	} `json:"file_extra"`
}

type ccMixterUpload struct {
	UploadID          int            `json:"upload_id"`
	UploadName        string         `json:"upload_name"`
	UserRealName      string         `json:"user_real_name"`
	UserName          string         `json:"user_name"`
	LicenseName       string         `json:"license_name"`
	LicenseURL        string         `json:"license_url"`
	FilePageURL       string         `json:"file_page_url"`
	UploadExtra       map[string]any `json:"upload_extra"`
	Files             []ccMixterFile `json:"files"`
	BPM               float64        `json:"bpm"`
	DurationSec       float64        `json:"duration_sec"`
	UploadTags        string         `json:"upload_tags"`
}

func (c *CCMixterSource) Search(ctx context.Context, query string, limit int) ([]model.MusicTrack, error) {
	if limit <= 0 || limit > 25 {
		limit = 10
	}
	params := url.Values{}
	params.Set("f", "json")
	params.Set("lic", "by")
	params.Set("limit", strconv.Itoa(limit))
	if strings.TrimSpace(query) != "" {
		params.Set("search", query)
	}
	endpoint := strings.TrimRight(c.BaseURL, "/") + "/api/query?" + params.Encode()

	var items []ccMixterUpload
	if err := doGetJSON(ctx, c.Client, endpoint, &items); err != nil {
		return nil, fmt.Errorf("ccmixter search: %w", err)
	}

	tracks := make([]model.MusicTrack, 0, len(items))
	for _, it := range items {
		tracks = append(tracks, c.normalize(it))
		if len(tracks) >= limit {
			break
		}
	}
	return tracks, nil
}

func (c *CCMixterSource) GetTrack(ctx context.Context, id string) (*model.MusicTrack, error) {
	params := url.Values{}
	params.Set("f", "json")
	params.Set("ids", id)
	endpoint := strings.TrimRight(c.BaseURL, "/") + "/api/query?" + params.Encode()

	var items []ccMixterUpload
	if err := doGetJSON(ctx, c.Client, endpoint, &items); err != nil {
		return nil, fmt.Errorf("ccmixter track %s: %w", id, err)
	}
	if len(items) == 0 {
		return nil, fmt.Errorf("ccmixter track %s: not found", id)
	}
	tr := c.normalize(items[0])
	return &tr, nil
}

func (c *CCMixterSource) StreamURL(id string) string {
	return strings.TrimRight(c.BaseURL, "/") + "/files/" + url.PathEscape(id)
}

func (c *CCMixterSource) normalize(it ccMixterUpload) model.MusicTrack {
	sourceID := strconv.Itoa(it.UploadID)
	artist := strings.TrimSpace(it.UserRealName)
	if artist == "" {
		artist = strings.TrimSpace(it.UserName)
	}
	bpm := it.BPM
	if bpm <= 0 && it.UploadExtra != nil {
		if rawBPM, ok := it.UploadExtra["bpm"]; ok {
			switch v := rawBPM.(type) {
			case float64:
				bpm = v
			case string:
				if parsed, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil {
					bpm = parsed
				}
			}
		}
	}
	streamURL := ""
	duration := it.DurationSec
	if len(it.Files) > 0 {
		streamURL = it.Files[0].DownloadURL
		if duration <= 0 && it.Files[0].FileExtra.Duration != "" {
			duration = parseClockDuration(it.Files[0].FileExtra.Duration)
		}
	}
	licenseStr := strings.TrimSpace(it.LicenseName)
	if licenseStr == "" {
		licenseStr = "CC BY 3.0"
	}
	sourceURL := it.FilePageURL
	if sourceURL == "" {
		sourceURL = strings.TrimRight(c.BaseURL, "/") + "/files/" + sourceID
	}

	tr := model.MusicTrack{
		ID:          "ccmixter:" + sourceID,
		Source:      "ccmixter",
		SourceID:    sourceID,
		Title:       it.UploadName,
		Artist:      artist,
		DurationSec: duration,
		BPM:         bpm,
		Genre:       it.UploadTags,
		PreviewURL:  streamURL,
		StreamURL:   streamURL,
		License:     licenseStr,
		LicenseSnapshot: model.LicenseSnapshot{
			Raw:       licenseStr,
			SourceURL: sourceURL,
			TermsVer:  "ccmixter-api-v1",
		},
	}
	return FinalizeTrack(tr, "ccmixter-api-v1")
}

func parseClockDuration(s string) float64 {
	parts := strings.Split(strings.TrimSpace(s), ":")
	if len(parts) == 2 {
		mins, err1 := strconv.ParseFloat(parts[0], 64)
		secs, err2 := strconv.ParseFloat(parts[1], 64)
		if err1 == nil && err2 == nil {
			return mins*60 + secs
		}
	}
	if v, err := strconv.ParseFloat(strings.TrimSpace(s), 64); err == nil {
		return v
	}
	return 0
}

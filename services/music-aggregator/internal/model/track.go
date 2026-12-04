package model

// LicenseLevel represents the strictly typed commercial authorization tier (FR-M09).
type LicenseLevel string

const (
	LevelA LicenseLevel = "A" // Commercial-ready: CC0 / OML / CC BY (non-Audius) / commercial library
	LevelB LicenseLevel = "B" // Conditional commercial: Audius CC BY / BY-SA / BY-ND (requires explicit attribution confirmation)
	LevelC LicenseLevel = "C" // Preview-only / non-commercial: 30s preview, All rights reserved, CC BY-NC*, unknown/empty
	LevelD LicenseLevel = "D" // Personal/internal self-hosted reverse-engineered source: default disabled, commercial export forbidden
)

// CanAddToTimeline is the single source of truth for timeline insertion eligibility (FR-M05).
func (l LicenseLevel) CanAddToTimeline() bool {
	return l == LevelA || l == LevelB
}

// CanExport is the single source of truth for commercial export eligibility (FR-M05 / FR-M10).
func (l LicenseLevel) CanExport() bool {
	return l == LevelA || l == LevelB
}

// LicenseSnapshot records auditable license metadata stored in motion.json (FR-M10).
type LicenseSnapshot struct {
	Raw       string `json:"raw"`
	SourceURL string `json:"source_url"`
	CheckedAt string `json:"checked_at"`
	TermsVer  string `json:"terms_ver"`
}

// MusicTrack is the unified normalized track schema across all upstream sources (FR-M12).
type MusicTrack struct {
	ID               string          `json:"id"`
	Source           string          `json:"source"`
	SourceID         string          `json:"source_id"`
	Title            string          `json:"title"`
	Artist           string          `json:"artist"`
	DurationSec      float64         `json:"duration_sec"`
	BPM              float64         `json:"bpm,omitempty"`
	BPMLabel         string          `json:"bpm_label,omitempty"`
	Genre            string          `json:"genre,omitempty"`
	Mood             string          `json:"mood,omitempty"`
	HasVocal         bool            `json:"has_vocal"`
	Language         string          `json:"language,omitempty"`
	CoverURL         string          `json:"cover_url,omitempty"`
	PreviewURL       string          `json:"preview_url,omitempty"`
	StreamURL        string          `json:"stream_url,omitempty"`
	PreviewNotice    string          `json:"preview_notice,omitempty"`
	License          string          `json:"license"`
	LicenseLevel     LicenseLevel    `json:"license_level"`
	LicenseSnapshot  LicenseSnapshot `json:"license_snapshot"`
	Attribution      string          `json:"attribution,omitempty"`
	NeedsAttribution bool            `json:"needs_attribution"`
	CanAddToTimeline bool            `json:"can_add_to_timeline"`
	CanExport        bool            `json:"can_export"`
	CachedAt         string          `json:"cached_at,omitempty"`
}

// SearchQuery holds normalized search & filter parameters (FR-M02 / FR-M04 / FR-M14).
type SearchQuery struct {
	Query            string
	Limit            int
	BPMMin           float64
	BPMMax           float64
	CommercialOnly   bool
	Sources          []string
	Mood             string
	EnableSelfHosted bool
	SelfHostedAck    bool
}

// SearchResponse is the unified catalog search payload (FR-M02).
type SearchResponse struct {
	Query          string       `json:"query"`
	Results        []MusicTrack `json:"results"`
	PartialSources []string     `json:"partial_sources,omitempty"`
	PartialWarning string       `json:"partial_warning,omitempty"`
	CachedAt       string       `json:"cached_at"`
	CacheHit       bool         `json:"cache_hit"`
}

// LyricsResult holds synced or plain lyrics from LRCLIB (FR-M03 / P1).
type LyricsResult struct {
	TrackName    string `json:"track_name"`
	ArtistName   string `json:"artist_name"`
	DurationSec  float64 `json:"duration_sec"`
	PlainLyrics  string `json:"plain_lyrics,omitempty"`
	SyncedLyrics string `json:"synced_lyrics,omitempty"`
}

// TimelineAddRequest represents a request to add a track to a motion.json project (FR-M05 / FR-M10).
type TimelineAddRequest struct {
	Track             MusicTrack `json:"track"`
	ProjectPath       string     `json:"project_path,omitempty"`
	VideoDurationSec  float64    `json:"video_duration_sec,omitempty"`
	FadeOutSec        float64    `json:"fade_out_sec,omitempty"`
	ConfirmAttribution bool      `json:"confirm_attribution,omitempty"`
}

// MotionMusicSnapshot is the license audit record persisted into motion.json (FR-M10).
type MotionMusicSnapshot struct {
	ID              string          `json:"id"`
	Source          string          `json:"source"`
	SourceID        string          `json:"source_id"`
	Title           string          `json:"title"`
	Artist          string          `json:"artist"`
	License         string          `json:"license"`
	LicenseLevel    LicenseLevel    `json:"license_level"`
	LicenseSnapshot LicenseSnapshot `json:"license_snapshot"`
	Attribution     string          `json:"attribution"`
	FillFullVideo   bool            `json:"fill_full_video"`
	DurationSec     float64         `json:"duration_sec"`
	FadeOutSec      float64         `json:"fade_out_sec"`
}

// VerifyExportRequest submits tracks/snapshots to be audited before export (FR-M10 / FR-M11).
type VerifyExportRequest struct {
	Tracks []VerifyTrackItem `json:"tracks"`
}

// VerifyTrackItem describes one track entry checked during pre-export verification.
type VerifyTrackItem struct {
	ID              string          `json:"id"`
	Source          string          `json:"source"`
	SourceID        string          `json:"source_id"`
	Title           string          `json:"title"`
	Artist          string          `json:"artist"`
	License         string          `json:"license"`
	LicenseLevel    LicenseLevel    `json:"license_level"`
	LicenseSnapshot LicenseSnapshot `json:"license_snapshot"`
	Attribution     string          `json:"attribution"`
}

// VerifyExportCheck is the per-track audit outcome.
type VerifyExportCheck struct {
	ID                 string       `json:"id"`
	LicenseLevel       LicenseLevel `json:"license_level"`
	CanExport          bool         `json:"can_export"`
	MissingAttribution bool         `json:"missing_attribution,omitempty"`
	Reason             string       `json:"reason,omitempty"`
}

// VerifyExportResponse is the aggregate export guard response.
type VerifyExportResponse struct {
	ExportAllowed bool                `json:"export_allowed"`
	Checks        []VerifyExportCheck `json:"checks"`
}

// AttributionRequest generates standardized credit lines for tracks (FR-M11).
type AttributionRequest struct {
	Tracks []VerifyTrackItem `json:"tracks"`
}

// AttributionResponse returns formatted attribution lines.
type AttributionResponse struct {
	Lines []string `json:"lines"`
	Text  string   `json:"text"`
}

package attribution

import (
	"fmt"
	"strings"

	"music-aggregator/internal/license"
	"music-aggregator/internal/model"
)

// Build formats a standardized commercial attribution string containing title, artist,
// source platform, and license (FR-M11).
func Build(title, artist, source, rawLicense string) string {
	t := strings.TrimSpace(title)
	if t == "" {
		t = "Untitled Track"
	}
	a := strings.TrimSpace(artist)
	if a == "" {
		a = "Unknown Artist"
	}
	src := formatSourceName(source)
	lic := strings.TrimSpace(rawLicense)
	if lic == "" {
		lic = "Unknown License"
	}
	return fmt.Sprintf("%s by %s (%s, %s)", t, a, src, lic)
}

// BuildForTrack returns an attribution string for A/B commercial tracks.
func BuildForTrack(tr model.MusicTrack) string {
	if !tr.LicenseLevel.CanExport() {
		return ""
	}
	return Build(tr.Title, tr.Artist, tr.Source, tr.License)
}

// ValidateExportAttribution verifies whether a track has valid attribution when required (FR-M11).
func ValidateExportAttribution(level model.LicenseLevel, rawLicense, credit string) bool {
	if !license.RequiresAttribution(level, rawLicense) {
		return true
	}
	return strings.TrimSpace(credit) != ""
}

func formatSourceName(src string) string {
	switch strings.ToLower(strings.TrimSpace(src)) {
	case "audius":
		return "Audius"
	case "ccmixter":
		return "ccMixter"
	case "archive":
		return "Internet Archive"
	case "deezer":
		return "Deezer"
	case "itunes":
		return "iTunes"
	default:
		if src == "" {
			return "Unknown"
		}
		return src
	}
}

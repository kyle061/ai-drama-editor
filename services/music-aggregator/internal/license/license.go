package license

import (
	"strings"

	"music-aggregator/internal/model"
)

// Classify maps (raw upstream license string, source identifier) into a strictly typed
// LicenseLevel (FR-M09). Order is non-negotiable: reject non-commercial/unknown first.
func Classify(raw, source string) model.LicenseLevel {
	src := strings.ToLower(strings.TrimSpace(source))
	s := strings.ToLower(strings.TrimSpace(raw))

	// 1) Self-hosted reverse-engineered source -> LevelD (highest-priority commercial block)
	if src == "selfhosted" {
		return model.LevelD
	}

	// 2) Preview-only metadata sources -> LevelC
	if src == "deezer" || src == "itunes" {
		return model.LevelC
	}

	// 3) Explicitly non-commercial / all rights reserved / empty / none -> LevelC
	if s == "" || s == "none" ||
		strings.Contains(s, "all rights reserved") ||
		strings.Contains(s, "-nc") ||
		strings.Contains(s, "by-nc") ||
		strings.Contains(s, "noncommercial") ||
		strings.Contains(s, "non-commercial") {
		return model.LevelC
	}

	// 4) Explicitly commercial-safe licenses
	isCC0 := strings.Contains(s, "cc0") ||
		strings.Contains(s, "public domain") ||
		strings.Contains(s, "publicdomain/zero")
	isOML := strings.Contains(s, "oml") ||
		strings.Contains(s, "open music license")
	isCCCommercial := strings.Contains(s, "cc by") ||
		strings.Contains(s, "cc-by") ||
		strings.Contains(s, "attribution") ||
		strings.Contains(s, "creativecommons.org/licenses/by")

	if !isCC0 && !isOML && !isCCCommercial {
		// Conservative fallback: unknown license is always blocked as LevelC
		return model.LevelC
	}

	if isCC0 || isOML {
		return model.LevelA
	}
	if src == "audius" {
		return model.LevelB
	}
	return model.LevelA
}

// RequiresAttribution reports whether commercial export requires an explicit credit string (FR-M11).
func RequiresAttribution(level model.LicenseLevel, raw string) bool {
	if !level.CanExport() {
		return false
	}
	s := strings.ToLower(strings.TrimSpace(raw))
	if strings.Contains(s, "cc0") || strings.Contains(s, "public domain") || strings.Contains(s, "publicdomain/zero") {
		return false
	}
	// OML, CC BY*, and Audius LevelB all require attribution for commercial export
	return true
}

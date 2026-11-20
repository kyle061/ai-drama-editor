package editor

import "os"

// Compatibility release reads and renders layouts before creating them by default.
func VideoLayersEnabled() bool { return os.Getenv("AUTO_STUDIO_VIDEO_LAYERS") == "1" }

func hasVideoLayout(p Project) bool {
	for _, c := range p.Clips {
		if c.VideoLayer != 0 || c.Box != nil {
			return true
		}
	}
	return false
}

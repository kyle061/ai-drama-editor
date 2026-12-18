package editor

// Audio effects are relative to the trimmed clip, before its timeline delay.
// Explicitly reset PTS: input seeking must not shift the fade envelope.
func audioFilter(c Clip) string {
	filter := "asetpts=PTS-STARTPTS,volume=" + f(c.Volume)
	if c.AudioFadeInMS > 0 {
		filter += ",afade=t=in:st=0:d=" + f(c.AudioFadeInMS/1000) + ":curve=tri"
	}
	if c.AudioFadeOutMS > 0 {
		filter += ",afade=t=out:st=" + f((c.Duration()-c.AudioFadeOutMS)/1000) + ":d=" + f(c.AudioFadeOutMS/1000) + ":curve=tri"
	}
	return filter
}

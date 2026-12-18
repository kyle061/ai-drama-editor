package editor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"os/exec"
)

// ArticleNarrationClip finds one editable narration clip covering the entire
// verified paragraph slot, and protects any caption edit that would be lost.
func ArticleNarrationClip(p Project, start, end float64) (Clip, error) {
	conflict := errors.New("这段旁白已裁切或锁定，请先恢复完整段落")
	var selected Clip
	for _, clip := range p.Clips {
		clipEnd := clip.TimelineInMS + clip.Duration()
		if clip.Track != "audio" || clip.AudioLayer != 0 || clipEnd <= start || clip.TimelineInMS >= end {
			continue
		}
		left, right := start-clip.TimelineInMS, clipEnd-end
		if selected.ID != "" || left < 0 || right < -.5 || clip.Locked || clip.MustKeep ||
			clip.AudioStatus != "native" || clip.ImportedAudioAssetID != "" || clip.AudioFadeInMS != 0 || clip.AudioFadeOutMS != 0 ||
			(left > 0 && left < 40) || (right > .5 && right < 40) {
			return Clip{}, conflict
		}
		selected = clip
	}
	if selected.ID == "" || end-start < 100 {
		return Clip{}, conflict
	}
	for _, cue := range p.Cues {
		cueAt, ok := cueStart(p, cue)
		if !ok || cueAt+cue.DurationMS <= start || cueAt >= end {
			continue
		}
		if cue.ClipID == selected.ID && (cueAt < start || cueAt+cue.DurationMS > end ||
			cue.ManualProof || cue.Origin != "auto" || cue.Role != "source" || len(cue.Style) > 0 && string(cue.Style) != "null") {
			return Clip{}, errors.New("这段包含跨界或手工修改的字幕，请先处理字幕冲突")
		}
	}
	return selected, nil
}

// FitArticleVoice keeps the existing slot length. Shorter takes are padded,
// and small tempo adjustments preserve pitch without disturbing adjacent clips.
func FitArticleVoice(ctx context.Context, source io.Reader, destination string, slotMS int64, tempo float64) error {
	if slotMS < 100 || slotMS > 300000 || tempo < 1 || tempo > 1.35 || math.IsNaN(tempo) {
		return errors.New("无效的讲解配音长度或语速")
	}
	filter := "aresample=24000"
	if tempo > 1 {
		filter += ",atempo=" + f(tempo)
	}
	filter += fmt.Sprintf(",apad,atrim=end_sample=%d", slotMS*24)
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error",
		"-y", "-xerror", "-f", "wav", "-i", "pipe:0", "-map", "0:a:0", "-af", filter,
		"-ac", "1", "-c:a", "pcm_s16le", "-f", "wav", destination)
	cmd.Stdin = source
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("无法将新配音放入当前讲解段落")
	}
	return nil
}

func ReplaceArticleNarration(p Project, old, replacement Clip) (CommandResult, error) {
	start, end := replacement.TimelineInMS, replacement.TimelineInMS+replacement.Duration()
	noRipple := false
	commands := []Command{}
	targetID := old.ID
	if start > old.TimelineInMS {
		targetID = id("clip")
		commands = append(commands, Command{Type: "split", ClipID: old.ID, RightID: targetID, AtMS: &start})
	}
	if old.TimelineInMS+old.Duration()-end > .5 {
		commands = append(commands, Command{Type: "split", ClipID: targetID, RightID: id("clip"), AtMS: &end})
	}
	commands = append(commands,
		Command{Type: "delete", ClipID: targetID, Ripple: &noRipple},
		Command{Type: "move", ClipID: replacement.ID, TimelineInMS: &start, Ripple: &noRipple},
		Command{Type: "setVolume", ClipID: replacement.ID, Volume: &old.Volume},
	)
	return ApplyCommands(p, commands)
}

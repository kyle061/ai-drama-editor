package editor

import (
	"errors"
	"math"
)

// MusicFitCommands prepares a non-ripple tail trim at the last visible EDL tick.
func MusicFitCommands(p Project, clipID string) ([]Command, error) {
	i, err := index(&p, clipID)
	if err != nil {
		return nil, err
	}
	clip := p.Clips[i]
	if clip.Track != "audio" {
		return nil, errors.New("请选择声音轨上的独立音频片段")
	}
	if err := mutable(clip, false); err != nil {
		return nil, err
	}
	if clip.MustKeep {
		return nil, errors.New("音频设为必保，请先解除必保设置")
	}

	var pictureEnd int64
	for _, candidate := range p.Clips {
		if candidate.Track == "video" {
			end := ticks(candidate.TimelineInMS) + ticks(candidate.SourceOutMS) - ticks(candidate.SourceInMS)
			pictureEnd = max(pictureEnd, end)
		}
	}
	if pictureEnd == 0 {
		return nil, errors.New("时间线上没有画面，请先导入视频或图片")
	}
	retainedTicks := pictureEnd - ticks(clip.TimelineInMS)
	sourceIn := ticks(clip.SourceInMS)
	if retainedTicks >= ticks(clip.SourceOutMS)-sourceIn {
		return nil, errors.New("音频尾端已在画面范围内")
	}
	sourceOut := millis(sourceIn + retainedTicks)
	retainedMS := sourceOut - clip.SourceInMS
	if retainedMS < 40 {
		return nil, errors.New("画面结束前不足 40 毫秒，请先将音频向前移动")
	}

	var commands []Command
	fadeIn := clip.AudioFadeInMS
	maxFadeOut := retainedMS - fadeIn
	maxFadeOutTicks := retainedTicks - ticks(fadeIn)
	if maxFadeOut < 0 || maxFadeOutTicks < 0 {
		return nil, errors.New("保留的音频无法容纳淡入，请先缩短淡入")
	}
	if fadeIn+clip.AudioFadeOutMS > retainedMS || ticks(clip.AudioFadeOutMS) > maxFadeOutTicks {
		fadeOut := min(clip.AudioFadeOutMS, maxFadeOut, millis(maxFadeOutTicks))
		if fadeIn+fadeOut > retainedMS {
			fadeOut = max(0, math.Nextafter(retainedMS, 0)-fadeIn)
		}
		commands = append(commands, Command{Type: "setAudioFades", ClipID: clipID, FadeInMS: &fadeIn, FadeOutMS: &fadeOut})
	}
	ripple := false
	commands = append(commands, Command{Type: "trim", ClipID: clipID, SourceOutMS: &sourceOut, Ripple: &ripple})
	if _, err := ApplyCommands(p, commands); err != nil {
		return nil, err
	}
	return commands, nil
}

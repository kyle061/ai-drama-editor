package editor

import (
	"errors"
	"fmt"
	"math"
	"strings"
)

type TranscriptWord struct {
	StartMS float64 `json:"startMs"`
	EndMS   float64 `json:"endMs"`
	Text    string  `json:"text"`
}

type TranscriptSegment struct {
	StartMS  float64          `json:"startMs"`
	EndMS    float64          `json:"endMs"`
	Text     string           `json:"text"`
	Language string           `json:"language"`
	Words    []TranscriptWord `json:"words,omitempty"`
}

// TranscriptCommands maps real source timestamps through the current trimmed,
// split and reordered clips. Existing manual/translated captions stay intact.
func TranscriptCommands(p Project, assetID string, segments []TranscriptSegment) (CommandResult, error) {
	if len(segments) > 5000 {
		return CommandResult{}, errors.New("字幕分段过多，请分批处理素材")
	}
	found := false
	duration := 0.0
	for _, asset := range p.Assets {
		if asset.ID == assetID && asset.HasAudio && asset.Status == "ready" {
			found = true
			duration = asset.DurationMS
		}
	}
	if !found {
		return CommandResult{}, errors.New("请选择带音轨的可用素材")
	}
	hasVideo := false
	for _, clip := range p.Clips {
		if clip.AssetID == assetID && clip.Track == "video" {
			hasVideo = true
		}
	}
	commands := []Command{}
	seen := map[string]bool{}
	key := func(clipID string, start, end float64, text string) string {
		return fmt.Sprintf("%s/%g/%g/%s", clipID, start, end, text)
	}
	for _, cue := range p.Cues {
		seen[key(cue.ClipID, cue.OffsetMS, cue.OffsetMS+cue.DurationMS, cue.Text)] = true
	}
	for _, segment := range segments {
		segment.Text = strings.TrimSpace(segment.Text)
		if math.IsNaN(segment.StartMS) || math.IsNaN(segment.EndMS) || math.IsInf(segment.StartMS, 0) || math.IsInf(segment.EndMS, 0) || segment.StartMS < 0 || segment.EndMS <= segment.StartMS || segment.EndMS > duration+1 || segment.Text == "" || len(segment.Text) > 60000 || len(segment.Language) > 12 {
			return CommandResult{}, errors.New("转写结果时间戳或文字无效")
		}
		for _, clip := range p.Clips {
			if clip.AssetID != assetID || (hasVideo && clip.Track != "video") {
				continue
			}
			start, end := math.Max(clip.SourceInMS, segment.StartMS), math.Min(clip.SourceOutMS, segment.EndMS)
			if end <= start {
				continue
			}
			identity := key(clip.ID, start-clip.SourceInMS, end-clip.SourceInMS, segment.Text)
			if seen[identity] {
				continue
			}
			seen[identity] = true
			language := segment.Language
			if language == "" {
				language = p.SourceLanguage
			}
			cue := Cue{ID: id("cue"), GroupID: id("group"), ClipID: clip.ID, OffsetMS: start - clip.SourceInMS, DurationMS: end - start, Text: segment.Text, Language: language, Role: "source", ManualProof: false, Uncertain: true, Origin: "auto", Quality: "source"}
			commands = append(commands, Command{Type: "addCue", Cue: &cue})
			if len(commands) > 5000 {
				return CommandResult{}, errors.New("时间线字幕过多，请分批转写素材")
			}
		}
	}
	if len(commands) == 0 {
		return CommandResult{}, errors.New("没有可添加到当前时间线的新语音字幕")
	}
	return applyCommandBatches(p, commands)
}

func applyCommandBatches(p Project, commands []Command) (CommandResult, error) {
	current := p
	records := []AtomicRecord{}
	for len(commands) > 0 {
		count := len(commands)
		if count > 200 {
			count = 200
		}
		result, err := ApplyCommands(current, commands[:count])
		if err != nil {
			return CommandResult{}, err
		}
		current = result.Project
		records = append(records, result.Operations...)
		commands = commands[count:]
	}
	return CommandResult{current, records}, nil
}

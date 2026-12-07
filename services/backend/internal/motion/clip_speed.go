package motion

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"

	"auto-studio/backend/internal/editor"
)

type ClipSpeedRequest struct {
	Timeline json.RawMessage `json:"timeline"`
	ClipID   string          `json:"clipId"`
	Rate     float64         `json:"rate"`
}

func (s *Store) ChangeClipSpeed(ctx context.Context, input ClipSpeedRequest) (ClipEditResult, error) {
	var timeline introObject
	var media []introObject
	if json.Unmarshal(input.Timeline, &timeline) != nil || json.Unmarshal(timeline["mediaTrack"], &media) != nil {
		return ClipEditResult{}, errors.New("工程时间线无法读取")
	}
	if !(input.Rate >= .5 && input.Rate <= 2) || input.Rate == 1 {
		return ClipEditResult{}, errors.New("请选择 0.5 至 2 倍的变速")
	}
	var selected introObject
	for _, item := range media {
		if textField(item, "id") == input.ClipID && textField(item, "type") == "video" {
			selected = item
			break
		}
	}
	start, startErr := introNumber(selected, "start")
	end, endErr := introNumber(selected, "end")
	fps, fpsErr := introNumber(timeline, "fps")
	length, lengthErr := introNumber(timeline, "durationSec")
	if input.ClipID == "" || startErr != nil || endErr != nil || fpsErr != nil || lengthErr != nil ||
		!(end > start && start >= 0 && end <= length+0.001 && fps >= 15 && fps <= 120 && fps == math.Trunc(fps)) {
		return ClipEditResult{}, errors.New("请选择有效的视频片段")
	}
	frames := math.Round((end - start) / input.Rate * fps)
	duration := frames / fps
	if duration < .05 || math.Abs(duration-(end-start)) < 0.000001 {
		return ClipEditResult{}, errors.New("片段太短，无法按当前帧率变速")
	}
	sourceIn := 0.0
	if selected["sourceStart"] != nil {
		value, err := introNumber(selected, "sourceStart")
		if err != nil || value < 0 {
			return ClipEditResult{}, errors.New("视频源入点无效")
		}
		sourceIn = value
	}
	var locks map[string]bool
	_ = json.Unmarshal(timeline["lockedTracks"], &locks)
	url := textField(selected, "src")
	factor := duration / (end - start)
	mapTime := func(at float64) float64 {
		switch {
		case at <= start:
			return at
		case at >= end:
			return start + duration + (at - end)
		default:
			return start + (at-start)*factor
		}
	}
	var linked []introObject
	tracks := []struct{ field, lock, name string }{
		{"mediaTrack", "media", "画面"}, {"audioTracks", "audio", "音频"},
		{"subtitleTrack", "subtitle", "字幕"}, {"motionTrack", "motion", "动效"},
		{"canvasOverlays", "overlay", "画布图层"}, {"mixGainRanges", "audio", "区间混音"},
	}
	rowsByTrack := make(map[string][]introObject, len(tracks))
	for _, track := range tracks {
		var rows []introObject
		if data := timeline[track.field]; data == nil {
			continue
		} else if json.Unmarshal(data, &rows) != nil {
			return ClipEditResult{}, errors.New("工程轨道无法读取")
		}
		for _, row := range rows {
			a, errA := introNumber(row, "start")
			b, errB := introNumber(row, "end")
			if errA != nil || errB != nil || a < 0 || b <= a {
				return ClipEditResult{}, errors.New("轨道存在无效的起止时间")
			}
			newStart, newEnd := mapTime(a), mapTime(b)
			if track.field == "audioTracks" && a < end && b > start {
				if textField(row, "linkedMediaId") == input.ClipID ||
					(isLegacyOriginalAudio(row, input.ClipID) && textField(row, "src") == url && a == start && b == end) {
					if row["gainPoints"] != nil {
						var points []editor.ClipGainPoint
						gainIn := sourceIn
						if row["sourceStart"] != nil {
							var err error
							gainIn, err = introNumber(row, "sourceStart")
							if err != nil || gainIn != sourceIn {
								return ClipEditResult{}, errors.New("原声音量点与视频源入点不一致")
							}
						}
						if json.Unmarshal(row["gainPoints"], &points) != nil {
							return ClipEditResult{}, errors.New("原声音量点无法读取")
						}
						remapped, err := editor.RetimeClipGain(editor.ClipGainInput{SourceStart: gainIn, GainPoints: points}, end-start, factor)
						if err != nil {
							return ClipEditResult{}, err
						}
						row["gainPoints"], _ = json.Marshal(remapped)
					}
					linked = append(linked, row)
					for _, field := range []string{"fadeInSec", "fadeOutSec"} {
						if fade, err := introNumber(row, field); err == nil {
							putIntroNumber(row, field, math.Min(10, math.Min(duration, fade*factor)))
						}
					}
				} else if textField(row, "role") == "bgm" && a <= start && b >= end {
					newEnd = math.Min(b, newEnd)
				} else {
					return ClipEditResult{}, errors.New("请先调整与该片段重叠的独立配音、局部配乐或音效")
				}
			}
			if newStart == a && newEnd == b {
				continue
			}
			if locks[track.lock] {
				return ClipEditResult{}, fmt.Errorf("%s轨已锁定，请解锁后变速", track.name)
			}
			if track.field == "mixGainRanges" && newEnd-newStart < .05 {
				return ClipEditResult{}, errors.New("变速后音量调整区间过短，请先调整混音范围")
			}
			putIntroNumber(row, "start", newStart)
			putIntroNumber(row, "end", newEnd)
			if err := retimeClipCompanions(row, a, newStart, mapTime); err != nil {
				return ClipEditResult{}, err
			}
		}
		rowsByTrack[track.field] = rows
	}
	label := strconv.FormatFloat(input.Rate, 'f', -1, 64) + "×"
	asset, err := s.renderClipAsset(ctx, url, "video", label, func(source, output string, original AssetRecord) error {
		var probe struct {
			DurationSec float64 `json:"durationSec"`
			HasAudio    bool    `json:"hasAudio"`
		}
		if json.Unmarshal(original.Probe, &probe) != nil || sourceIn+(end-start) > probe.DurationSec+0.001 ||
			(len(linked) > 0 && !probe.HasAudio) {
			return errors.New("选段超过可用源素材时长，或原声音轨无法读取")
		}
		return editor.RenderClipSpeed(ctx, source, output, sourceIn, end-start, duration, int(fps), probe.HasAudio)
	})
	if err != nil {
		return ClipEditResult{}, err
	}
	nextURL, _ := json.Marshal(asset.URL)
	for _, row := range rowsByTrack["mediaTrack"] {
		if textField(row, "id") == input.ClipID {
			row["src"] = nextURL
			row["label"], _ = json.Marshal(introTitle(textField(row, "label") + " · " + label))
			putIntroNumber(row, "sourceStart", 0)
			break
		}
	}
	for _, row := range linked {
		row["src"] = nextURL
		row["linkedMediaId"], _ = json.Marshal(input.ClipID)
		putIntroNumber(row, "sourceStart", 0)
	}
	for key, rows := range rowsByTrack {
		timeline[key], _ = json.Marshal(rows)
	}
	putIntroNumber(timeline, "durationSec", mapTime(length))
	result, err := json.Marshal(timeline)
	return ClipEditResult{Timeline: result, Asset: asset}, err
}

func isLegacyOriginalAudio(audio introObject, clipID string) bool {
	return textField(audio, "id") == "voice_"+clipID && textField(audio, "label") == "视频原声" && textField(audio, "role") == "voice"
}

func retimeClipCompanions(row introObject, originalStart, newStart float64, mapTime func(float64) float64) error {
	if row["words"] != nil {
		var words []introObject
		if json.Unmarshal(row["words"], &words) != nil {
			return errors.New("逐词字幕无法读取")
		}
		for _, word := range words {
			start, startErr := introNumber(word, "start")
			end, endErr := introNumber(word, "end")
			if startErr != nil || endErr != nil || end <= start {
				return errors.New("逐词字幕时间无效")
			}
			putIntroNumber(word, "start", mapTime(start))
			putIntroNumber(word, "end", mapTime(end))
		}
		row["words"], _ = json.Marshal(words)
	}
	var sfx introObject
	if json.Unmarshal(row["sfx"], &sfx) == nil && sfx != nil {
		if offset, err := introNumber(sfx, "offsetMs"); err == nil {
			shiftedOffset := math.Round((mapTime(originalStart+offset/1000) - newStart) * 1000)
			if shiftedOffset < -2000 || shiftedOffset > 5000 {
				return errors.New("变速后的音效偏移超出范围，请先调整音效位置")
			}
			putIntroNumber(sfx, "offsetMs", shiftedOffset)
			row["sfx"], _ = json.Marshal(sfx)
		}
	}
	return nil
}

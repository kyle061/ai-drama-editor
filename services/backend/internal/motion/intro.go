package motion

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf16"
)

type IntroResult struct {
	Timeline    json.RawMessage `json:"timeline"`
	ClipID      string          `json:"clipId"`
	DurationSec float64         `json:"durationSec"`
}

type introObject map[string]json.RawMessage

func introNumber(obj introObject, key string) (float64, error) {
	var value *float64
	if json.Unmarshal(obj[key], &value) != nil || value == nil {
		return 0, fmt.Errorf("时间线字段 %s 无效", key)
	}
	return *value, nil
}

func putIntroNumber(obj introObject, key string, value float64) {
	obj[key] = json.RawMessage(strconv.FormatFloat(value, 'f', -1, 64))
}

func introTitle(title string) string {
	units := utf16.Encode([]rune(strings.TrimSpace(title)))
	if len(units) > 60 {
		units = units[:60]
		if last := units[len(units)-1]; last >= 0xd800 && last <= 0xdbff {
			units = units[:len(units)-1]
		}
	}
	return string(utf16.Decode(units))
}

// PrependIntro changes timeline positions only. Source offsets, animation clocks,
// relative audio fades and anchor identities stay attached to their original clips.
func PrependIntro(raw json.RawMessage, requested float64) (IntroResult, error) {
	var timeline introObject
	if err := json.Unmarshal(raw, &timeline); err != nil || timeline == nil {
		return IntroResult{}, errors.New("工程时间线无法读取")
	}
	fps, err := introNumber(timeline, "fps")
	if err != nil || fps < 15 || fps > 120 || math.Trunc(fps) != fps ||
		!(requested >= 1 && requested <= 10) {
		return IntroResult{}, errors.New("请选择 1 至 10 秒的片头")
	}
	length, err := introNumber(timeline, "durationSec")
	if err != nil || length <= 0 || length > 1e6 {
		return IntroResult{}, errors.New("工程时长无效")
	}
	var title string
	_ = json.Unmarshal(timeline["title"], &title)
	title = introTitle(title)
	if title == "" {
		return IntroResult{}, errors.New("请先为工程填写名称")
	}
	var hidden bool
	_ = json.Unmarshal(timeline["hideMotionLayer"], &hidden)
	if hidden {
		return IntroResult{}, errors.New("请先显示动效图层，再插入片头")
	}
	frames := math.Round(requested * fps)
	shifted := func(t float64) float64 { return (t*fps + frames) / fps }
	shift := shifted(0)
	move := func(obj introObject) error {
		start, errStart := introNumber(obj, "start")
		end, errEnd := introNumber(obj, "end")
		if errStart != nil || errEnd != nil || start < 0 || end <= start || end > 1e6 {
			return errors.New("工程存在无效的起止时间")
		}
		putIntroNumber(obj, "start", shifted(start))
		putIntroNumber(obj, "end", shifted(end))
		return nil
	}
	var locks map[string]bool
	_ = json.Unmarshal(timeline["lockedTracks"], &locks)
	tracks := []struct{ field, key, name string }{
		{"motionTrack", "motion", "动效镜头"}, {"mediaTrack", "media", "视频素材"},
		{"subtitleTrack", "subtitle", "字幕"}, {"audioTracks", "audio", "音频"},
		{"canvasOverlays", "overlay", "画布图层"},
	}
	result := IntroResult{ClipID: "intro_" + randomHex(12), DurationSec: shift}
	hasContent := false
	for _, track := range tracks {
		rows := []introObject{}
		if data := timeline[track.field]; data != nil {
			if err := json.Unmarshal(data, &rows); err != nil {
				return IntroResult{}, errors.New("轨道内容无法读取")
			}
		}
		hasContent = hasContent || len(rows) > 0
		if locks[track.key] && (len(rows) > 0 || track.key == "motion") {
			return IntroResult{}, fmt.Errorf("%s轨已锁定，无法统一后移", track.name)
		}
		for _, item := range rows {
			if track.key == "motion" {
				var sfx introObject
				if json.Unmarshal(item["sfx"], &sfx) == nil && sfx != nil {
					start, _ := introNumber(item, "start")
					offset, _ := introNumber(sfx, "offsetMs")
					if start*1000+offset < 0 {
						putIntroNumber(sfx, "offsetMs", -start*1000)
						item["sfx"], _ = json.Marshal(sfx)
					}
				}
			}
			if err := move(item); err != nil {
				return IntroResult{}, err
			}
			if track.key == "subtitle" && item["words"] != nil {
				var words []introObject
				if err := json.Unmarshal(item["words"], &words); err != nil {
					return IntroResult{}, errors.New("逐词字幕无法读取")
				}
				for _, word := range words {
					if err := move(word); err != nil {
						return IntroResult{}, err
					}
				}
				item["words"], _ = json.Marshal(words)
			}
		}
		if track.key == "motion" {
			clip, _ := json.Marshal(map[string]any{
				"id": result.ClipID, "label": "片头", "component": "TitleHook", "start": 0, "end": shift,
				"props": map[string]any{"title": title, "badge": "", "subtitle": "", "shake": false,
					"accentColor": "#38bdf8", "techLines": true},
			})
			var intro introObject
			_ = json.Unmarshal(clip, &intro)
			rows = append([]introObject{intro}, rows...)
		}
		timeline[track.field], _ = json.Marshal(rows)
	}
	var grid introObject
	if json.Unmarshal(timeline["beatGrid"], &grid) == nil && grid != nil {
		var beats []float64
		if json.Unmarshal(grid["beats"], &beats) != nil {
			return IntroResult{}, errors.New("节拍数据无效")
		}
		for i := range beats {
			beats[i] = shifted(beats[i])
		}
		grid["beats"], _ = json.Marshal(beats)
		timeline["beatGrid"], _ = json.Marshal(grid)
	}
	var ignored []string
	if json.Unmarshal(timeline["ignoredQcGapIds"], &ignored) == nil {
		for i, id := range ignored {
			if !strings.HasPrefix(id, "qc_gap_") {
				continue
			}
			parts := strings.Split(strings.TrimPrefix(id, "qc_gap_"), "_")
			if len(parts) != 2 {
				continue
			}
			a, eA := strconv.ParseFloat(parts[0], 64)
			b, eB := strconv.ParseFloat(parts[1], 64)
			if eA == nil && eB == nil {
				format := func(t float64) string { return strconv.FormatFloat(math.Round(shifted(t)*100)/100, 'f', -1, 64) }
				ignored[i] = "qc_gap_" + format(a) + "_" + format(b)
			}
		}
		timeline["ignoredQcGapIds"], _ = json.Marshal(ignored)
	}
	if !hasContent {
		length = 0
	}
	putIntroNumber(timeline, "durationSec", shifted(length))
	result.Timeline, err = json.Marshal(timeline)
	return result, err
}

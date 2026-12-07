package motion

import (
	"encoding/json"
	"errors"
	"math"
)

type TalkingHeadSourceRequest struct {
	AssetID  string          `json:"assetId"`
	Timeline json.RawMessage `json:"timeline"`
}

// PrepareTalkingHeadSource returns a detached timeline. The caller publishes
// it only after transcription, anchor resolution and source verification.
func (s *Store) PrepareTalkingHeadSource(input TalkingHeadSourceRequest) (json.RawMessage, error) {
	var timeline introObject
	var tracks struct {
		LockedTracks map[string]bool   `json:"lockedTracks"`
		MediaTrack   []introObject     `json:"mediaTrack"`
		AudioTracks  []json.RawMessage `json:"audioTracks"`
	}
	if json.Unmarshal(input.Timeline, &timeline) != nil || timeline == nil ||
		json.Unmarshal(input.Timeline, &tracks) != nil {
		return nil, errors.New("工程时间线无法读取")
	}
	if len(tracks.MediaTrack) != 0 {
		return nil, errors.New("画面轨已有素材，请直接生成当前时间线的口播成片")
	}
	if tracks.LockedTracks["media"] || tracks.LockedTracks["audio"] {
		return nil, errors.New("请先解锁画面轨和音频轨，再从素材库生成口播成片")
	}

	asset := s.pauseAssets()[input.AssetID]
	var probe struct {
		HasAudio    bool    `json:"hasAudio"`
		DurationSec float64 `json:"durationSec"`
	}
	unavailable := errors.New("请从素材库选择一段可读取的有声视频")
	if asset.Kind != "video" || json.Unmarshal(asset.Probe, &probe) != nil ||
		!probe.HasAudio || probe.DurationSec < .25 || asset.URL == "" {
		return nil, unavailable
	}
	if _, err := s.registeredMediaFile(asset, asset.SHA256, unavailable); err != nil {
		return nil, err
	}

	duration := math.Floor(probe.DurationSec*1000) / 1000
	used := make(map[string]bool)
	length := duration
	for _, key := range []string{"audioTracks", "subtitleTrack", "motionTrack", "canvasOverlays", "mixGainRanges"} {
		if timeline[key] == nil {
			continue
		}
		var rows []introObject
		if json.Unmarshal(timeline[key], &rows) != nil {
			return nil, errors.New("工程轨道无法读取")
		}
		for _, row := range rows {
			end, err := introNumber(row, "end")
			if err != nil || end <= 0 {
				return nil, errors.New("工程轨道的结束时间无效")
			}
			length = math.Max(length, end)
			var id string
			_ = json.Unmarshal(row["id"], &id)
			used[id] = true
		}
	}

	id := "talk_" + asset.ID
	for used[id] || used["voice_"+id] {
		id += "_new"
	}
	media, err := json.Marshal([]map[string]any{{
		"id": id, "type": "video", "src": asset.URL, "label": introTitle(asset.Name),
		"start": 0, "end": duration, "sourceStart": 0, "opacity": 1,
	}})
	if err != nil {
		return nil, err
	}
	voice, err := json.Marshal(map[string]any{
		"id": "voice_" + id, "linkedMediaId": id, "role": "voice",
		"src": asset.URL, "label": "视频原声", "start": 0, "end": duration,
		"sourceStart": 0, "volume": 1, "lufsTarget": -16,
	})
	if err != nil {
		return nil, err
	}
	audio, err := json.Marshal(append(tracks.AudioTracks, voice))
	if err != nil {
		return nil, err
	}
	timeline["mediaTrack"] = media
	timeline["audioTracks"] = audio
	putIntroNumber(timeline, "durationSec", length)
	return json.Marshal(timeline)
}

package motion

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"os"
	"time"

	"auto-studio/backend/internal/editor"
)

type AudioBalanceTrack struct {
	TrackPeakInput
	Role string `json:"role"`
}

type AudioBalanceRequest struct {
	Tracks   []AudioBalanceTrack `json:"tracks"`
	Builtins map[string]string   `json:"builtins"`
}

type AudioBalanceRow struct {
	ID string `json:"id"`
	editor.MotionTrackLevels
	Volume     float64  `json:"volume"`
	TargetLUFS *float64 `json:"targetLufs"`
	NextVolume float64  `json:"nextVolume"`
	Limited    bool     `json:"limited"`
	State      string   `json:"state"`
}

func (s *Store) MeasureAudioBalance(ctx context.Context, request AudioBalanceRequest) ([]AudioBalanceRow, error) {
	if len(request.Tracks) == 0 || len(request.Tracks) > 64 {
		return nil, errors.New("请选择 1 至 64 条有声音的音轨")
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	assets := map[string]AssetRecord{}
	for _, asset := range s.ListAssets() {
		assets[asset.URL] = asset
	}
	result := make([]AudioBalanceRow, 0, len(request.Tracks))
	for _, track := range request.Tracks {
		if ctx.Err() != nil {
			return nil, errors.New("逐轨响度检测超时，请缩短素材后重试")
		}
		row := AudioBalanceRow{ID: track.ID, Volume: track.Volume, NextVolume: track.Volume, State: "unavailable"}
		if levels, err := s.measureAudioBalanceTrack(ctx, track, assets, request.Builtins); err == nil {
			row = balanceAudioTrack(track, levels)
		}
		result = append(result, row)
	}
	if ctx.Err() != nil {
		return nil, errors.New("逐轨响度检测超时，请缩短素材后重试")
	}
	return result, nil
}

func (s *Store) measureAudioBalanceTrack(ctx context.Context, track AudioBalanceTrack, assets map[string]AssetRecord, builtins map[string]string) (editor.MotionTrackLevels, error) {
	var empty editor.MotionTrackLevels
	if track.ID == "" || !(track.SourceStart >= 0 && track.Duration > 0 && track.Duration <= 3600 && track.Volume > 0 && track.Volume <= 2) {
		return empty, errors.New("所选音轨范围无效")
	}
	file, _, expected, err := s.packageSource(track.Src, assets, builtins)
	if err != nil || (expected == "" && builtins[track.Src] == "") {
		return empty, errors.New("音轨素材不可用")
	}
	before, err := packageFile(file)
	if err != nil {
		return empty, err
	}
	probe := assets[track.Src].Probe
	if expected == "" {
		probe, err = editor.ProbePortableMedia(ctx, file, "audio")
		if err != nil {
			return empty, err
		}
	}
	var metadata struct {
		DurationSec float64 `json:"durationSec"`
		HasAudio    bool    `json:"hasAudio"`
	}
	if json.Unmarshal(probe, &metadata) != nil || !metadata.HasAudio || track.SourceStart+track.Duration > metadata.DurationSec+.025 {
		return empty, errors.New("音轨超过可测量的源区间")
	}
	if expected != "" {
		hash, hashErr := editor.MediaSHA256(ctx, file)
		if hashErr != nil || hash != expected {
			return empty, errors.New("音轨素材已变化")
		}
	}
	levels, err := editor.MeasureMotionTrackLevels(ctx, file, track.ClipGainInput, track.Duration, track.Volume)
	if err != nil {
		return empty, err
	}
	after, err := packageFile(file)
	if err != nil || !os.SameFile(before, after) || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) {
		return empty, errors.New("音轨在测量期间发生变化")
	}
	return levels, nil
}

func balanceAudioTrack(track AudioBalanceTrack, levels editor.MotionTrackLevels) AudioBalanceRow {
	row := AudioBalanceRow{ID: track.ID, MotionTrackLevels: levels, Volume: track.Volume, NextVolume: track.Volume, State: "measured"}
	targets := map[string]float64{"voice": -18, "bgm": -30, "sfx": -22}
	target, supported := targets[track.Role]
	if supported {
		row.TargetLUFS = &target
	}
	if levels.IntegratedLUFS == nil && levels.TruePeakDBTP == nil {
		row.State = "silent"
		return row
	}
	gainDB := 0.0
	if supported && levels.IntegratedLUFS != nil {
		gainDB = target - *levels.IntegratedLUFS
		if math.Abs(gainDB) < .15 {
			gainDB = 0
		}
	}
	requested := gainDB
	if levels.TruePeakDBTP != nil {
		gainDB = math.Min(gainDB, -3-*levels.TruePeakDBTP)
	}
	if gainDB == 0 {
		row.Limited = math.Abs(requested) >= .15
		return row
	}
	gain := track.Volume * math.Pow(10, gainDB/20)
	row.Limited = gainDB < requested || gain > 2
	row.NextVolume = math.Floor(math.Min(2, gain)*10000) / 10000
	return row
}

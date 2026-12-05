package motion

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

type FreezeRequest struct {
	Timeline json.RawMessage `json:"timeline"`
	ClipID   string          `json:"clipId"`
	TimeSec  float64         `json:"timeSec"`
}

type FreezeResult struct {
	Timeline json.RawMessage `json:"timeline"`
	Asset    AssetRecord     `json:"asset"`
}

func (s *Store) FreezeClip(ctx context.Context, input FreezeRequest) (FreezeResult, error) {
	var timeline introObject
	var media, audio []introObject
	if err := json.Unmarshal(input.Timeline, &timeline); err != nil || timeline == nil ||
		json.Unmarshal(timeline["mediaTrack"], &media) != nil || json.Unmarshal(timeline["audioTracks"], &audio) != nil {
		return FreezeResult{}, errors.New("工程时间线无法读取")
	}
	var locks map[string]bool
	_ = json.Unmarshal(timeline["lockedTracks"], &locks)
	if locks["media"] {
		return FreezeResult{}, errors.New("画面轨已锁定，请解锁后定格")
	}
	var selected introObject
	for _, clip := range media {
		if textField(clip, "id") == input.ClipID && textField(clip, "type") == "video" {
			selected = clip
			break
		}
	}
	start, startErr := introNumber(selected, "start")
	end, endErr := introNumber(selected, "end")
	if input.ClipID == "" || startErr != nil || endErr != nil || !(input.TimeSec >= start && input.TimeSec < end) {
		return FreezeResult{}, errors.New("请选择视频片段并把播放头放到片段内")
	}
	sourceStart := 0.0
	if selected["sourceStart"] != nil {
		var err error
		sourceStart, err = introNumber(selected, "sourceStart")
		if err != nil || sourceStart < 0 {
			return FreezeResult{}, errors.New("视频源入点无效")
		}
	}
	for _, track := range audio {
		if textField(track, "linkedMediaId") == input.ClipID {
			if locks["audio"] {
				return FreezeResult{}, errors.New("请先解锁音频轨，以便保留片段原声")
			}
			delete(track, "linkedMediaId")
		}
	}
	asset, err := s.saveFreezeImage(ctx, textField(selected, "src"), sourceStart+(input.TimeSec-start))
	if err != nil {
		return FreezeResult{}, err
	}
	selected["type"] = json.RawMessage(`"image"`)
	selected["src"], _ = json.Marshal(asset.URL)
	selected["label"], _ = json.Marshal(introTitle(strings.TrimSuffix(asset.Name, ".png")))
	delete(selected, "sourceStart")
	timeline["mediaTrack"], _ = json.Marshal(media)
	timeline["audioTracks"], _ = json.Marshal(audio)
	result, err := json.Marshal(timeline)
	return FreezeResult{Timeline: result, Asset: asset}, err
}

func textField(item introObject, key string) string {
	var value string
	_ = json.Unmarshal(item[key], &value)
	return value
}

func (s *Store) saveFreezeImage(ctx context.Context, url string, at float64) (AssetRecord, error) {
	var source AssetRecord
	for _, candidate := range s.ListAssets() {
		if candidate.URL == url && candidate.Kind == "video" {
			source = candidate
			break
		}
	}
	unavailable := errors.New("定格需要已登记的本地视频，请重新导入素材")
	file, err := s.registeredMediaFile(source, source.SHA256, unavailable)
	if err != nil {
		return AssetRecord{}, err
	}
	if err := editor.VerifyVideoPauseSource(ctx, file, source.SHA256); err != nil {
		return AssetRecord{}, errors.New("源视频已变化，请重新导入或链接后再试")
	}
	root, rootErr := filepath.EvalSymlinks(s.baseDir)
	mediaDir, dirErr := filepath.EvalSymlinks(filepath.Join(s.baseDir, "media"))
	if rootErr != nil || dirErr != nil || mediaDir != filepath.Join(root, "media") {
		return AssetRecord{}, errors.New("工程素材目录不可用")
	}
	stage, err := os.CreateTemp(mediaDir, ".freeze-*.png")
	if err != nil {
		return AssetRecord{}, errors.New("无法为定格帧创建暂存文件")
	}
	temp := stage.Name()
	defer os.Remove(temp)
	if err := stage.Close(); err != nil {
		return AssetRecord{}, errors.New("无法准备定格帧")
	}
	if err := editor.RenderVideoStill(ctx, file, at, temp); err != nil {
		return AssetRecord{}, err
	}
	if err := editor.VerifyVideoPauseSource(ctx, file, source.SHA256); err != nil {
		return AssetRecord{}, errors.New("定格期间源视频发生变化，未应用定格")
	}
	probe, err := editor.ProbePortableMedia(ctx, temp, "image")
	if err != nil {
		return AssetRecord{}, err
	}
	data, err := os.ReadFile(temp)
	if err != nil || ctx.Err() != nil {
		return AssetRecord{}, errors.New("无法读取定格结果")
	}
	stored := "freeze_" + randomHex(12) + ".png"
	dest := filepath.Join(s.baseDir, "media", stored)
	if err := os.Rename(temp, dest); err != nil {
		return AssetRecord{}, errors.New("无法保存定格帧")
	}
	name := introTitle(strings.TrimSuffix(source.Name, filepath.Ext(source.Name))+" · 定格") + ".png"
	saved, duplicate, err := s.UpsertAsset(AssetRecord{
		Name: name, StoredName: stored, SHA256: packageSHA(data), Mode: "copy", Kind: "image",
		LocalPath: dest, URL: "/__motion/media/" + stored, Probe: probe,
	})
	if err != nil || duplicate {
		_ = os.Remove(dest)
	}
	return saved, err
}

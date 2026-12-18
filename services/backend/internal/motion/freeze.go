package motion

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type FreezeRequest struct {
	Timeline json.RawMessage `json:"timeline"`
	ClipID   string          `json:"clipId"`
	TimeSec  float64         `json:"timeSec"`
}

type ClipEditResult struct {
	Timeline json.RawMessage `json:"timeline"`
	Asset    AssetRecord     `json:"asset"`
}

func (s *Store) FreezeClip(ctx context.Context, input FreezeRequest) (ClipEditResult, error) {
	var timeline introObject
	var media, audio []introObject
	if err := json.Unmarshal(input.Timeline, &timeline); err != nil || timeline == nil ||
		json.Unmarshal(timeline["mediaTrack"], &media) != nil || json.Unmarshal(timeline["audioTracks"], &audio) != nil {
		return ClipEditResult{}, errors.New("工程时间线无法读取")
	}
	var locks map[string]bool
	_ = json.Unmarshal(timeline["lockedTracks"], &locks)
	if locks["media"] {
		return ClipEditResult{}, errors.New("画面轨已锁定，请解锁后定格")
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
		return ClipEditResult{}, errors.New("请选择视频片段并把播放头放到片段内")
	}
	sourceStart := 0.0
	if selected["sourceStart"] != nil {
		var err error
		sourceStart, err = introNumber(selected, "sourceStart")
		if err != nil || sourceStart < 0 {
			return ClipEditResult{}, errors.New("视频源入点无效")
		}
	}
	for _, track := range audio {
		if textField(track, "linkedMediaId") == input.ClipID {
			if locks["audio"] {
				return ClipEditResult{}, errors.New("请先解锁音频轨，以便保留片段原声")
			}
			delete(track, "linkedMediaId")
		}
	}
	asset, err := s.renderClipAsset(ctx, textField(selected, "src"), "image", "定格",
		func(file, output string, _ AssetRecord) error {
			return editor.RenderVideoStill(ctx, file, sourceStart+(input.TimeSec-start), output)
		})
	if err != nil {
		return ClipEditResult{}, err
	}
	selected["type"] = json.RawMessage(`"image"`)
	selected["src"], _ = json.Marshal(asset.URL)
	selected["label"], _ = json.Marshal(introTitle(strings.TrimSuffix(asset.Name, ".png")))
	delete(selected, "sourceStart")
	timeline["mediaTrack"], _ = json.Marshal(media)
	timeline["audioTracks"], _ = json.Marshal(audio)
	result, err := json.Marshal(timeline)
	return ClipEditResult{Timeline: result, Asset: asset}, err
}

func textField(item introObject, key string) string {
	var value string
	_ = json.Unmarshal(item[key], &value)
	return value
}

func (s *Store) renderClipAsset(ctx context.Context, url, kind, suffix string, render func(string, string, AssetRecord) error) (AssetRecord, error) {
	var source AssetRecord
	for _, candidate := range s.ListAssets() {
		if candidate.URL == url && candidate.Kind == "video" {
			source = candidate
			break
		}
	}
	unavailable := errors.New("请选择已登记的本地视频，或重新导入素材")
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
	extension := ".mp4"
	if kind == "image" {
		extension = ".png"
	}
	stage, err := os.CreateTemp(mediaDir, ".clip-*"+extension)
	if err != nil {
		return AssetRecord{}, errors.New("无法创建素材暂存文件")
	}
	temp := stage.Name()
	defer os.Remove(temp)
	if err := stage.Close(); err != nil {
		return AssetRecord{}, errors.New("无法准备素材暂存文件")
	}
	if err := render(file, temp, source); err != nil {
		return AssetRecord{}, err
	}
	if err := editor.VerifyVideoPauseSource(ctx, file, source.SHA256); err != nil {
		return AssetRecord{}, errors.New("处理期间源视频发生变化，请重新导入")
	}
	probe, err := editor.ProbePortableMedia(ctx, temp, kind)
	if err != nil {
		return AssetRecord{}, err
	}
	created, err := os.Open(temp)
	if err != nil {
		return AssetRecord{}, errors.New("无法读取生成的素材")
	}
	info, err := created.Stat()
	if err != nil {
		_ = created.Close()
		return AssetRecord{}, errors.New("无法核对生成的素材")
	}
	hash, hashErr := copyPackageBytes(ctx, io.Discard, created, info.Size())
	_ = created.Close()
	if hashErr != nil {
		return AssetRecord{}, errors.New("无法核对生成素材的摘要")
	}
	stored := "clip_" + randomHex(12) + extension
	dest := filepath.Join(s.baseDir, "media", stored)
	if err := os.Rename(temp, dest); err != nil {
		return AssetRecord{}, errors.New("无法保存生成的素材")
	}
	name := introTitle(strings.TrimSuffix(source.Name, filepath.Ext(source.Name))+" · "+suffix) + extension
	saved, duplicate, err := s.UpsertAsset(AssetRecord{
		Name: name, StoredName: stored, SHA256: hash, Mode: "copy", Kind: kind,
		LocalPath: dest, URL: "/__motion/media/" + stored, Probe: probe,
	})
	if err != nil || duplicate {
		_ = os.Remove(dest)
	}
	return saved, err
}

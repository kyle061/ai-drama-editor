package motion

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// RestoreCopiedAsset restores exact bytes at the existing workspace URL. Asset
// identity and the timelines that reference it stay the same.
func (s *Store) RestoreCopiedAsset(ctx context.Context, id, source string) (AssetRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	raw, err := os.ReadFile(s.assetsPath)
	if err != nil {
		return AssetRecord{}, err
	}
	var assets []AssetRecord
	if err := json.Unmarshal(raw, &assets); err != nil {
		return AssetRecord{}, errors.New("现有素材库无法读取")
	}
	for i, asset := range assets {
		if asset.ID != id || asset.Mode != "copy" {
			continue
		}
		return s.restoreCopiedFile(ctx, source, assets, i)
	}
	return AssetRecord{}, errors.New("未找到需要恢复的工程副本")
}

func (s *Store) restoreCopiedFile(ctx context.Context, source string, assets []AssetRecord, index int) (AssetRecord, error) {
	asset := assets[index]
	const prefix = "/__motion/media/"
	name, err := url.PathUnescape(strings.TrimPrefix(asset.URL, prefix))
	if err != nil || !strings.HasPrefix(asset.URL, prefix) || name != asset.StoredName ||
		name != filepath.Base(name) || strings.ContainsAny(name, "/\\:") || packageFormats[strings.ToLower(filepath.Ext(name))] == "" {
		return AssetRecord{}, errors.New("素材没有可恢复的工程文件名")
	}
	root, rootErr := filepath.EvalSymlinks(s.baseDir)
	mediaDir := filepath.Join(s.baseDir, "media")
	dir, dirErr := filepath.EvalSymlinks(mediaDir)
	if rootErr != nil || dirErr != nil || dir != filepath.Join(root, "media") {
		return AssetRecord{}, errors.New("工程素材目录不可用")
	}
	target := filepath.Join(mediaDir, name)
	if _, err := os.Lstat(target); err == nil || !os.IsNotExist(err) {
		return AssetRecord{}, errors.New("现有素材文件仍在，请刷新素材库")
	}
	if !filepath.IsAbs(source) {
		return AssetRecord{}, errors.New("请选择原文件的完整路径")
	}
	info, err := packageFile(source)
	if err != nil {
		return AssetRecord{}, errors.New("找不到原文件或无法读取")
	}
	original, err := os.Open(source)
	if err != nil {
		return AssetRecord{}, errors.New("无法打开原文件")
	}
	defer original.Close()
	staged, err := os.CreateTemp(mediaDir, ".restore-*.tmp")
	if err != nil {
		return AssetRecord{}, err
	}
	defer os.Remove(staged.Name())
	hash, copyErr := copyPackageBytes(ctx, staged, original, info.Size())
	syncErr := staged.Sync()
	closeErr := staged.Close()
	if copyErr != nil || syncErr != nil || closeErr != nil {
		return AssetRecord{}, errors.New("复制原文件失败，请重试")
	}
	if hash != asset.SHA256 {
		return AssetRecord{}, errors.New("所选文件与原素材的 SHA-256 不一致")
	}
	if err := os.Rename(staged.Name(), target); err != nil {
		return AssetRecord{}, err
	}
	asset.LocalPath = target
	asset.Missing = false
	assets[index] = asset
	next, err := json.MarshalIndent(assets, "", "  ")
	if err == nil {
		err = writeFileAtomic(s.assetsPath, append(next, '\n'))
	}
	if err != nil {
		_ = os.Remove(target)
		return AssetRecord{}, err
	}
	return asset, nil
}

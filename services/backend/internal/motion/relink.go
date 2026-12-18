package motion

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

type ReferenceRelinkRequest struct {
	ID     string   `json:"id,omitempty"`
	IDs    []string `json:"ids,omitempty"`
	Source string   `json:"source"`
}

type ReferenceRelinkFailure struct {
	File  string `json:"file"`
	Error string `json:"error"`
}

type ReferenceRelinkResult struct {
	Linked []AssetRecord            `json:"linked"`
	Errors []ReferenceRelinkFailure `json:"errors"`
}

// RelinkReferences changes only the locations of missing read-only references.
// A folder is matched by filename and then content, with one registry save for
// all verified files. Each failed lookup leaves its original reference intact.
func (s *Store) RelinkReferences(ctx context.Context, request ReferenceRelinkRequest) (ReferenceRelinkResult, error) {
	result := ReferenceRelinkResult{Linked: []AssetRecord{}, Errors: []ReferenceRelinkFailure{}}
	single := request.ID != ""
	if !filepath.IsAbs(request.Source) || single == (len(request.IDs) > 0) {
		return result, errors.New("请选择原文件或原素材目录的新位置")
	}
	source := filepath.Clean(request.Source)
	ids := request.IDs
	if single {
		ids = []string{request.ID}
	} else {
		directory, err := filepath.EvalSymlinks(source)
		if err != nil {
			return result, errors.New("所选素材目录不可读取")
		}
		info, err := os.Stat(directory)
		if err != nil || !info.IsDir() {
			return result, errors.New("请选择包含原素材的文件夹")
		}
		source = directory
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := os.ReadFile(s.assetsPath)
	if err != nil {
		return result, err
	}
	var assets []AssetRecord
	if err := json.Unmarshal(raw, &assets); err != nil {
		return result, errors.New("现有素材库无法读取")
	}
	byID := make(map[string]int, len(assets))
	for i, asset := range assets {
		byID[asset.ID] = i
	}
	for _, id := range ids {
		if err := ctx.Err(); err != nil {
			return ReferenceRelinkResult{}, err
		}
		i, found := byID[id]
		if !found || assets[i].Mode != "linked" {
			result.Errors = append(result.Errors, ReferenceRelinkFailure{File: id, Error: "未找到只读引用"})
			continue
		}
		delete(byID, id)
		asset := assets[i]
		file := source
		if !single {
			name := filepath.Base(asset.LocalPath)
			if name == "." || name == ".." || name == "" || strings.ContainsAny(name, "/\\:") {
				result.Errors = append(result.Errors, ReferenceRelinkFailure{File: asset.Name, Error: "请单独选择原文件"})
				continue
			}
			file = filepath.Join(source, name)
		}
		if err := verifyRelink(ctx, asset, file); err != nil {
			result.Errors = append(result.Errors, ReferenceRelinkFailure{File: asset.Name, Error: err.Error()})
			continue
		}
		asset.LocalPath, asset.Missing = file, false
		assets[i] = asset
		result.Linked = append(result.Linked, asset)
	}
	if err := ctx.Err(); err != nil {
		return ReferenceRelinkResult{}, err
	}
	if len(result.Linked) > 0 {
		next, err := json.MarshalIndent(assets, "", "  ")
		if err == nil {
			err = writeFileAtomic(s.assetsPath, append(next, '\n'))
		}
		if err != nil {
			return ReferenceRelinkResult{}, err
		}
	}
	return result, nil
}

func verifyRelink(ctx context.Context, asset AssetRecord, file string) error {
	if info, err := os.Stat(asset.LocalPath); err == nil && info.Mode().IsRegular() {
		return errors.New("原引用仍可读取，请刷新素材库")
	} else if err != nil && !os.IsNotExist(err) {
		return errors.New("无法确定原文件状态，请检查访问权限")
	}
	ext := strings.ToLower(filepath.Ext(file))
	if kind := packageFormats[ext]; kind == "" || kind != asset.Kind && ext != strings.ToLower(filepath.Ext(asset.LocalPath)) {
		return errors.New("请选择与原素材相同种类的文件")
	}
	info, err := packageFile(file)
	if err != nil {
		return errors.New("找不到可读取的原文件")
	}
	reader, err := os.Open(file)
	if err != nil {
		return errors.New("无法打开所选文件")
	}
	defer reader.Close()
	opened, err := reader.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return errors.New("所选文件已变化，请重新选择")
	}
	hash, err := copyPackageBytes(ctx, io.Discard, reader, info.Size())
	if err != nil || hash != asset.SHA256 {
		return errors.New("文件与原素材的 SHA-256 不一致")
	}
	check, err := packageFile(file)
	if err != nil || !os.SameFile(info, check) || info.Size() != check.Size() || !info.ModTime().Equal(check.ModTime()) {
		return errors.New("所选文件在核对时发生变化")
	}
	return nil
}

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

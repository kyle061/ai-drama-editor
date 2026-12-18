package motion

import (
	"archive/zip"
	"auto-studio/backend/internal/editor"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"
)

const (
	maxPackageBytes = 2 << 30
	maxPackageMedia = 256
	maxPackageJSON  = 8 << 20
	maxPackageSFX   = 16 << 20
)

var packageID = regexp.MustCompile("^[0-9a-f]{32}$")
var packageWAV = regexp.MustCompile("^[a-zA-Z0-9_.-]+[.]wav$")
var packageColor = regexp.MustCompile(`(?i)^(#[a-f0-9]{3,8}|[a-z]+|(rgba?|hsla?)\([0-9.,% /+-]+\))$`)
var packageFormats = map[string]string{
	".mp4": "video", ".mov": "video", ".webm": "video", ".mkv": "video", ".avi": "video",
	".m4a": "audio", ".mp3": "audio", ".wav": "audio", ".aac": "audio", ".ogg": "audio", ".flac": "audio",
	".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image",
}

type PackageMedia struct {
	File  string `json:"file"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	SHA   string `json:"sha256"`
	Bytes int64  `json:"bytes"`
}

type packageManifest struct {
	Format      string               `json:"format"`
	TimelineSHA string               `json:"timelineSha256"`
	Media       []PackageMedia       `json:"media"`
	Versions    []packageVersionFile `json:"versions,omitempty"`
}

type PackagePreview struct {
	Project  ProjectMeta      `json:"project"`
	Timeline json.RawMessage  `json:"timeline"`
	Digest   string           `json:"digest"`
	Media    []PackageMedia   `json:"media"`
	Versions []packageVersion `json:"versions"`
}

type PackageImport struct {
	Project ProjectMeta   `json:"project"`
	Index   ProjectsIndex `json:"index"`
}

func packageSHA(data []byte) string {
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}

func (s *Store) packageStage(id string) (string, error) {
	if !packageID.MatchString(id) {
		return "", errors.New("工程包编号无效")
	}
	stage := filepath.Join(s.baseDir, ".project-packages", id)
	info, err := os.Lstat(stage)
	if err != nil || !info.IsDir() || time.Since(info.ModTime()) > 30*time.Minute {
		return "", errors.New("工程包已过期，请重新选择文件")
	}
	return stage, nil
}

// Rewrite only media fields. Keep clip IDs, timing, word anchors and project data.
func rewritePackageTimeline(raw json.RawMessage, resolve func(src, kind string) (string, error)) (json.RawMessage, error) {
	var timeline map[string]any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&timeline); err != nil || timeline == nil || !json.Valid(raw) {
		return nil, errors.New("无效的工程时间线")
	}
	rewrite := func(row map[string]any, field, kind string) error {
		src, _ := row[field].(string)
		if src == "" {
			return nil
		}
		next, err := resolve(src, kind)
		if err == nil {
			row[field] = next
		}
		return err
	}
	for _, track := range []string{"mediaTrack", "audioTracks", "canvasOverlays", "motionTrack"} {
		rows, _ := timeline[track].([]any)
		for _, value := range rows {
			row, _ := value.(map[string]any)
			switch track {
			case "motionTrack":
				if sfx, ok := row["sfx"].(map[string]any); ok {
					src, _ := sfx["src"].(string)
					name, _ := sfx["name"].(string)
					if src == "" && packageWAV.MatchString(name+".wav") {
						sfx["src"] = "/__motion/sfx/" + name + ".wav"
					}
					if err := rewrite(sfx, "src", "audio"); err != nil {
						return nil, err
					}
				}
				props, _ := row["props"].(map[string]any)
				if row["component"] == "PipOverlay" {
					kind, _ := props["mediaType"].(string)
					if err := rewrite(props, "mediaSrc", kind); err != nil {
						return nil, err
					}
				}
			case "canvasOverlays":
				code, _ := row["code"].(string)
				if len(code) > 8000 || (row["type"] != "customCode" && strings.TrimSpace(code) != "") {
					return nil, errors.New("工程包含有无效的动效代码字段")
				}
				if bg, _ := row["bgColor"].(string); bg != "" && !packageColor.MatchString(strings.TrimSpace(bg)) {
					return nil, errors.New("工程包图层背景必须使用纯色")
				}
				if err := rewrite(row, "imageSrc", "image"); err != nil {
					return nil, err
				}
			case "audioTracks":
				if err := rewrite(row, "src", "sound"); err != nil {
					return nil, err
				}
			case "mediaTrack":
				kind, _ := row["type"].(string)
				if err := rewrite(row, "src", kind); err != nil {
					return nil, err
				}
			}
		}
	}
	if row, ok := timeline["beatGrid"].(map[string]any); ok {
		if err := rewrite(row, "src", "sound"); err != nil {
			return nil, err
		}
	}
	return json.Marshal(timeline)
}

func packageKindMatches(declared, actual string) bool {
	return declared == actual || declared == "" || declared == "demo" ||
		(declared == "sound" && (actual == "audio" || actual == "video"))
}

func checkPackageSFX(kind string, size int64) error {
	if kind == "audio" && size > maxPackageSFX {
		return errors.New("单个动效音效不能超过 16 MB")
	}
	return nil
}

func packageFile(file string) (os.FileInfo, error) {
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxPackageBytes {
		return nil, errors.New("文件缺失、为空或超出工程包容量")
	}
	return info, nil
}

func (s *Store) packageSource(src string, assets map[string]AssetRecord, builtins map[string]string) (file, name, expected string, err error) {
	if asset, ok := assets[src]; ok {
		file, err = s.registeredMediaFile(asset, asset.SHA256, errors.New("素材缺失，请重新链接："+asset.Name))
		return file, asset.Name, asset.SHA256, err
	}
	for _, folder := range []string{"bgm", "sfx", "media"} {
		prefix := "/__motion/" + folder + "/"
		if !strings.HasPrefix(src, prefix) {
			continue
		}
		name = builtins[src]
		if folder == "media" {
			name, _ = url.PathUnescape(strings.TrimPrefix(src, prefix))
		} else if !packageWAV.MatchString(name) {
			break
		}
		if name == "" || name != filepath.Base(name) || strings.ContainsAny(name, "/\\:") {
			break
		}
		root, rootErr := filepath.EvalSymlinks(s.baseDir)
		dir, dirErr := filepath.EvalSymlinks(filepath.Join(s.baseDir, folder))
		if rootErr == nil && dirErr == nil && dir == filepath.Join(root, folder) {
			return filepath.Join(dir, name), name, "", nil
		}
		break
	}
	return "", "", "", errors.New("存在无法打包的素材，请导入或重新链接为本机素材")
}

func packageName(name string) string {
	name = path.Base(strings.ReplaceAll(name, "\\", "/"))
	return strings.Map(func(r rune) rune {
		if r < 32 || r == 127 || r == ':' {
			return '_'
		}
		return r
	}, name)
}

type packageReader struct {
	ctx context.Context
	io.Reader
}

func (r packageReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.Reader.Read(p)
}

func copyPackageBytes(ctx context.Context, dest io.Writer, src io.Reader, size int64) (string, error) {
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dest, h), io.LimitReader(packageReader{ctx, src}, size+1))
	if err != nil || n != size {
		return "", errors.New("文件大小或内容与清单不一致")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (s *Store) ExportPackage(ctx context.Context, id, projectID, tag string, builtins map[string]string, versions []PackageVersionTarget) (string, error) {
	stage, err := s.packageStage(id)
	if err != nil {
		return "", err
	}
	s.mu.RLock()
	index := s.readIndexLocked()
	raw, err := os.ReadFile(s.timelinePath)
	s.mu.RUnlock()
	if err != nil || index.ActiveProjectID != projectID || tag != "\""+packageSHA(raw)+"\"" {
		return "", errors.New("工程已更新，请重新载入后再打包")
	}
	if len(raw) > maxPackageJSON {
		return "", errors.New("时间线超过工程包容量")
	}
	assets := make(map[string]AssetRecord)
	for _, r := range s.ListAssets() {
		assets[r.URL] = r
	}
	out, err := os.OpenFile(filepath.Join(stage, "export.zip"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	defer out.Close()
	archive := zip.NewWriter(out)
	manifest := packageManifest{Format: "motion-package-1", Media: []PackageMedia{}}
	mapped := make(map[string]PackageMedia)
	documentLimit := 2 * maxPackageJSON
	if len(versions) != 0 {
		documentLimit = maxPackageDocuments
	}
	var total int64
	resolve := func(src, required string) (string, error) {
		if asset := mapped[src]; asset.File != "" {
			if !packageKindMatches(required, asset.Kind) {
				return "", errors.New("素材类型与时间线引用不匹配")
			}
			return "asset://" + asset.File, checkPackageSFX(required, asset.Bytes)
		}
		file, name, expected, err := s.packageSource(src, assets, builtins)
		if err != nil {
			return "", err
		}
		info, err := packageFile(file)
		if err != nil {
			return "", fmt.Errorf("无法打包素材「%s」：%w", packageName(name), err)
		}
		if err := checkPackageSFX(required, info.Size()); err != nil {
			return "", err
		}
		ext := strings.ToLower(filepath.Ext(file))
		kind := packageFormats[ext]
		if kind == "" || !packageKindMatches(required, kind) || len(manifest.Media) >= maxPackageMedia || total+info.Size() > int64(maxPackageBytes-documentLimit) {
			return "", errors.New("工程包的素材格式、数量或总容量超出支持范围")
		}
		asset := PackageMedia{File: fmt.Sprintf("media/%04d%s", len(manifest.Media)+1, ext),
			Name: packageName(name), Kind: kind, Bytes: info.Size()}
		in, err := os.Open(file)
		if err != nil {
			return "", err
		}
		defer in.Close()
		target, err := archive.CreateHeader(&zip.FileHeader{Name: asset.File, Method: zip.Store})
		if err != nil {
			return "", err
		}
		asset.SHA, err = copyPackageBytes(ctx, target, in, info.Size())
		if err != nil || (expected != "" && asset.SHA != expected) {
			return "", fmt.Errorf("素材「%s」已经变化，请重新链接后打包", asset.Name)
		}
		manifest.Media = append(manifest.Media, asset)
		total += info.Size()
		mapped[src] = asset
		return "asset://" + asset.File, nil
	}
	timeline, err := rewritePackageTimeline(raw, resolve)
	if err != nil {
		return "", err
	}
	documentBytes := len(timeline)
	if len(versions) != 0 {
		manifest.Format = "motion-package-2"
		manifest.Versions, err = s.writePackageVersions(archive, projectID, versions, resolve, &documentBytes)
		if err != nil {
			return "", err
		}
	}
	manifest.TimelineSHA = packageSHA(timeline)
	manifestData, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return "", err
	}
	if documentBytes+len(manifestData) > maxPackageDocuments {
		return "", errors.New("工程包的时间线与版本记录超过容量")
	}
	if err := writePackageDocument(archive, "timeline.json", timeline); err != nil {
		return "", err
	}
	if err := writePackageDocument(archive, "manifest.json", manifestData); err != nil {
		return "", err
	}
	if err := archive.Close(); err != nil {
		return "", err
	}
	var header ProjectMeta
	if err := json.Unmarshal(timeline, &header); err != nil {
		return "", err
	}
	return header.Title, out.Close()
}

func readPackageJSON(entry *zip.File) ([]byte, error) {
	if entry == nil || entry.UncompressedSize64 > maxPackageJSON {
		return nil, errors.New("工程包缺少清单或时间线，或 JSON 超出限制")
	}
	reader, err := entry.Open()
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	raw, err := io.ReadAll(io.LimitReader(reader, maxPackageJSON+1))
	if err != nil || len(raw) > maxPackageJSON || !json.Valid(raw) {
		return nil, errors.New("工程包 JSON 不完整")
	}
	return raw, nil
}

func (s *Store) PreviewPackage(ctx context.Context, id string) (PackagePreview, error) {
	stage, err := s.packageStage(id)
	if err != nil {
		return PackagePreview{}, err
	}
	file := filepath.Join(stage, "upload.zip")
	if _, err := packageFile(file); err != nil {
		return PackagePreview{}, err
	}
	archive, err := zip.OpenReader(file)
	if err != nil {
		return PackagePreview{}, errors.New("无法读取工程包，需要有效的 ZIP 文件")
	}
	defer archive.Close()
	if len(archive.File) > maxPackageMedia+maxPackageVersions+2 {
		return PackagePreview{}, errors.New("工程包条目过多")
	}
	files := make(map[string]*zip.File)
	var uncompressed uint64
	for _, entry := range archive.File {
		if !entry.Mode().IsRegular() || files[entry.Name] != nil {
			return PackagePreview{}, errors.New("工程包包含重复或不受支持的条目")
		}
		if entry.UncompressedSize64 > uint64(maxPackageBytes)-uncompressed {
			return PackagePreview{}, errors.New("工程包解压后超过容量限制")
		}
		uncompressed += entry.UncompressedSize64
		files[entry.Name] = entry
	}
	meta, err := readPackageJSON(files["manifest.json"])
	if err != nil {
		return PackagePreview{}, err
	}
	raw, err := readPackageJSON(files["timeline.json"])
	if err != nil {
		return PackagePreview{}, err
	}
	var manifest packageManifest
	var header ProjectMeta
	if json.Unmarshal(meta, &manifest) != nil ||
		!((manifest.Format == "motion-package-1" && len(manifest.Versions) == 0) ||
			(manifest.Format == "motion-package-2" && len(manifest.Versions) > 0)) ||
		len(manifest.Media) > maxPackageMedia || len(manifest.Versions) > maxPackageVersions ||
		manifest.TimelineSHA != packageSHA(raw) || len(manifest.Media)+len(manifest.Versions)+2 != len(files) ||
		json.Unmarshal(raw, &header) != nil || header.Title == "" || header.DurationSec <= 0 ||
		header.Width < 320 || header.Width > 3840 || header.Height < 320 || header.Height > 3840 ||
		header.FPS < 15 || header.FPS > 120 {
		return PackagePreview{}, errors.New("工程包清单、时间线或文件数量不匹配")
	}
	media := make(map[string]PackageMedia)
	for i, asset := range manifest.Media {
		ext := strings.ToLower(filepath.Ext(asset.File))
		hash, hashErr := hex.DecodeString(asset.SHA)
		if asset.File != fmt.Sprintf("media/%04d%s", i+1, ext) || packageFormats[ext] != asset.Kind || asset.Kind == "" ||
			asset.Name == "" || asset.Name != packageName(asset.Name) || len(asset.Name) > 1024 ||
			hashErr != nil || len(hash) != 32 || asset.Bytes <= 0 || asset.Bytes > maxPackageBytes ||
			files[asset.File] == nil || uint64(asset.Bytes) != files[asset.File].UncompressedSize64 {
			return PackagePreview{}, errors.New("工程包素材清单无效")
		}
		media["asset://"+asset.File] = asset
	}
	used := make(map[string]bool)
	resolve := func(src, required string) (string, error) {
		if media[src].File == "" {
			return "", errors.New("工程包存在缺失或未登记的素材引用")
		}
		if !packageKindMatches(required, media[src].Kind) {
			return "", errors.New("工程包素材类型与时间线引用不匹配")
		}
		used[src] = true
		return src, checkPackageSFX(required, media[src].Bytes)
	}
	timeline, err := rewritePackageTimeline(raw, resolve)
	if err != nil {
		return PackagePreview{}, err
	}
	versions, err := readPackageVersions(files, manifest.Versions, resolve, len(meta)+len(raw))
	if err != nil {
		return PackagePreview{}, err
	}
	if len(used) != len(media) {
		return PackagePreview{}, errors.New("工程包包含未引用的素材")
	}
	records := make([]AssetRecord, 0, len(media))
	for _, asset := range manifest.Media {
		stored := "package_" + id + "_" + path.Base(asset.File)
		record, err := extractPackageMedia(ctx, files[asset.File], filepath.Join(stage, stored), stored, asset)
		if err != nil {
			return PackagePreview{}, fmt.Errorf("无法导入素材「%s」：%w", asset.Name, err)
		}
		records = append(records, record)
	}
	data, err := json.Marshal(records)
	if err != nil {
		return PackagePreview{}, err
	}
	for name, content := range map[string][]byte{"assets.json": data, "preview.json": timeline} {
		if err := writeFileAtomic(filepath.Join(stage, name), content); err != nil {
			return PackagePreview{}, err
		}
	}
	var versionData []byte
	if len(versions) != 0 {
		versionData, err = json.Marshal(versions)
		if err != nil {
			return PackagePreview{}, err
		}
		if err := writeFileAtomic(filepath.Join(stage, "preview-versions.json"), versionData); err != nil {
			return PackagePreview{}, err
		}
	}
	return PackagePreview{Project: header, Timeline: timeline, Digest: packagePreviewDigest(timeline, versionData),
		Media: manifest.Media, Versions: versions}, nil
}

func extractPackageMedia(ctx context.Context, entry *zip.File, file, stored string, asset PackageMedia) (AssetRecord, error) {
	in, err := entry.Open()
	if err != nil {
		return AssetRecord{}, err
	}
	defer in.Close()
	out, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return AssetRecord{}, err
	}
	hash, copyErr := copyPackageBytes(ctx, out, in, asset.Bytes)
	syncErr := out.Sync()
	closeErr := out.Close()
	if copyErr != nil || syncErr != nil || closeErr != nil || hash != asset.SHA {
		return AssetRecord{}, errors.New("文件与清单的 SHA-256 不一致")
	}
	probeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	probe, err := editor.ProbePortableMedia(probeCtx, file, asset.Kind)
	if err != nil {
		return AssetRecord{}, err
	}
	return AssetRecord{ID: "ast_" + randomHex(10), Name: asset.Name, StoredName: stored,
		SHA256: hash, Mode: "copy", Kind: asset.Kind, URL: "/__motion/media/" + stored,
		Probe: probe, AddedAt: time.Now().UTC().Format(time.RFC3339)}, nil
}

func packageProjectTitle(title string, index ProjectsIndex) string {
	taken := make(map[string]bool)
	for _, item := range index.Projects {
		taken[strings.ToLower(item.Title)] = true
	}
	if !taken[strings.ToLower(title)] {
		return title
	}
	for i := 1; ; i++ {
		suffix := fmt.Sprintf("（导入 %d）", i)
		chars := utf16.Encode([]rune(title))
		if limit := 120 - len(utf16.Encode([]rune(suffix))); len(chars) > limit {
			chars = chars[:limit]
			if last := chars[len(chars)-1]; last >= 0xd800 && last <= 0xdbff {
				chars = chars[:len(chars)-1]
			}
		}
		name := string(utf16.Decode(chars)) + suffix
		if !taken[strings.ToLower(name)] {
			return name
		}
	}
}

func (s *Store) ImportPackage(ctx context.Context, id, digest string) (PackageImport, error) {
	stage, err := s.packageStage(id)
	if err != nil {
		return PackageImport{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	index := s.readIndexLocked()
	projectID := "proj_package_" + id
	for _, project := range index.Projects {
		if project.ID == projectID {
			return PackageImport{Project: project, Index: index}, nil
		}
	}
	raw, err := os.ReadFile(filepath.Join(stage, "preview.json"))
	if err != nil {
		return PackageImport{}, errors.New("工程包预览已失效，请重新选择文件")
	}
	var versions []packageVersion
	versionRaw, err := os.ReadFile(filepath.Join(stage, "preview-versions.json"))
	if (err != nil && !os.IsNotExist(err)) || packagePreviewDigest(raw, versionRaw) != digest ||
		(len(versionRaw) > 0 && json.Unmarshal(versionRaw, &versions) != nil) {
		return PackageImport{}, errors.New("工程包预览已失效，请重新选择文件")
	}
	var imported []AssetRecord
	metadata, err := os.ReadFile(filepath.Join(stage, "assets.json"))
	if err != nil || json.Unmarshal(metadata, &imported) != nil {
		return PackageImport{}, errors.New("工程包素材暂存失效")
	}
	references := make(map[string]string)
	for _, asset := range imported {
		file := filepath.Join(stage, asset.StoredName)
		hash, err := editor.MediaSHA256(ctx, file)
		if err != nil || hash != asset.SHA256 {
			return PackageImport{}, errors.New("工程包素材在预览后已变化，请重新选择文件")
		}
		references["asset://media/"+strings.TrimPrefix(asset.StoredName, "package_"+id+"_")] = asset.URL
	}
	rewrite := func(raw json.RawMessage) (json.RawMessage, error) {
		return rewritePackageTimeline(raw, func(src, _ string) (string, error) {
			if to := references[src]; to != "" {
				return to, nil
			}
			return "", errors.New("工程包预览包含无法恢复的素材")
		})
	}
	rewritten, err := rewrite(raw)
	if err != nil {
		return PackageImport{}, err
	}
	var header ProjectMeta
	if err := json.Unmarshal(rewritten, &header); err != nil {
		return PackageImport{}, err
	}
	sourceTitle := header.Title
	header.ID = projectID
	header.Title = packageProjectTitle(sourceTitle, index)
	header.Aspect = fmt.Sprintf("%dx%d", header.Width, header.Height)
	header.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	header.UpdatedAt = header.CreatedAt
	var timeline map[string]json.RawMessage
	if err := json.Unmarshal(rewritten, &timeline); err != nil {
		return PackageImport{}, err
	}
	timeline["title"], _ = json.Marshal(header.Title)
	next, err := json.MarshalIndent(timeline, "", "  ")
	if err != nil {
		return PackageImport{}, err
	}
	previousAssets, err := os.ReadFile(s.assetsPath)
	if err != nil && !os.IsNotExist(err) {
		return PackageImport{}, err
	}
	hadAssets := err == nil
	var existing []AssetRecord
	if hadAssets && json.Unmarshal(previousAssets, &existing) != nil {
		return PackageImport{}, errors.New("现有素材库无法读取")
	}
	projectDir := filepath.Join(s.projectsDir, projectID)
	marker := filepath.Join(stage, "committing")
	if err := writeFileAtomic(marker, nil); err != nil {
		return PackageImport{}, err
	}
	if err := os.Mkdir(projectDir, 0700); err != nil {
		return PackageImport{}, err
	}
	// Publish an inactive project only after saving its media and timeline.
	var moved []string
	assetsPublished, keep := false, false
	defer func() {
		if keep {
			return
		}
		restored := true
		if assetsPublished {
			if hadAssets {
				restored = writeFileAtomic(s.assetsPath, previousAssets) == nil
			} else {
				restored = os.Remove(s.assetsPath) == nil
			}
		}
		for _, media := range moved {
			if os.Rename(media, filepath.Join(stage, filepath.Base(media))) != nil {
				restored = false
			}
		}
		if os.RemoveAll(projectDir) != nil {
			restored = false
		}
		if restored {
			_ = os.Remove(marker)
		}
	}()
	if err := writeFileAtomic(filepath.Join(projectDir, "timeline.json"), append(next, '\n')); err != nil {
		return PackageImport{}, err
	}
	rewriteVersion := func(raw json.RawMessage) (json.RawMessage, error) {
		rewritten, err := rewrite(raw)
		if err != nil || sourceTitle == header.Title {
			return rewritten, err
		}
		return renamePackageVersionTitle(rewritten, sourceTitle, header.Title)
	}
	if err := writeImportedVersions(projectDir, projectID, versions, rewriteVersion); err != nil {
		return PackageImport{}, err
	}
	for i := range imported {
		asset := &imported[i]
		asset.LocalPath = filepath.Join(s.baseDir, "media", asset.StoredName)
		if err := os.Rename(filepath.Join(stage, asset.StoredName), asset.LocalPath); err != nil {
			return PackageImport{}, err
		}
		moved = append(moved, asset.LocalPath)
	}
	if len(imported) > 0 {
		allAssets, err := json.MarshalIndent(append(imported, existing...), "", "  ")
		if err != nil {
			return PackageImport{}, err
		}
		if err := writeFileAtomic(s.assetsPath, append(allAssets, '\n')); err != nil {
			return PackageImport{}, err
		}
		assetsPublished = true
	}
	index.Projects = append([]ProjectMeta{header}, index.Projects...)
	data, err := json.MarshalIndent(index, "", "  ")
	if err == nil {
		err = writeFileAtomic(s.indexPath, append(data, '\n'))
	}
	if err != nil {
		return PackageImport{}, err
	}
	keep = true
	return PackageImport{Project: header, Index: index}, nil
}

// An interrupted import may have copied assets before the single project-index
// publication. Recover only entries owned by the interrupted package.
func (s *Store) recoverPackageImports() error {
	root := filepath.Join(s.baseDir, ".project-packages")
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		id := entry.Name()
		if !entry.IsDir() || !packageID.MatchString(id) {
			continue
		}
		stage := filepath.Join(root, id)
		if info, err := os.Lstat(filepath.Join(stage, "committing")); err != nil || !info.Mode().IsRegular() {
			continue
		}
		if err := s.recoverPackageImport(id, stage); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) recoverPackageImport(id, stage string) error {
	projectID := "proj_package_" + id
	var index ProjectsIndex
	indexData, err := os.ReadFile(s.indexPath)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(indexData, &index); err != nil {
		return err
	}
	for _, project := range index.Projects {
		if project.ID == projectID {
			return os.RemoveAll(stage)
		}
	}
	mediaDir := filepath.Join(s.baseDir, "media")
	prefix := "package_" + id + "_"
	owns := func(name string) bool {
		if filepath.Base(name) != name || !strings.HasPrefix(name, prefix) {
			return false
		}
		ext := filepath.Ext(name)
		n := strings.TrimSuffix(strings.TrimPrefix(name, prefix), ext)
		return len(n) == 4 && strings.Trim(n, "0123456789") == "" && packageFormats[ext] != ""
	}
	if data, err := os.ReadFile(s.assetsPath); err == nil {
		var assets []AssetRecord
		if err := json.Unmarshal(data, &assets); err != nil {
			return err
		}
		kept := make([]AssetRecord, 0, len(assets))
		for _, asset := range assets {
			if asset.Mode != "copy" || !owns(asset.StoredName) || asset.LocalPath != filepath.Join(mediaDir, asset.StoredName) {
				kept = append(kept, asset)
			}
		}
		if len(kept) != len(assets) {
			data, err := json.MarshalIndent(kept, "", "  ")
			if err != nil {
				return err
			}
			if err := writeFileAtomic(s.assetsPath, append(data, '\n')); err != nil {
				return err
			}
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	files, err := os.ReadDir(mediaDir)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	for _, file := range files {
		if file.Type().IsRegular() && owns(file.Name()) {
			if err := os.Remove(filepath.Join(mediaDir, file.Name())); err != nil {
				return err
			}
		}
	}
	if err := os.RemoveAll(filepath.Join(s.projectsDir, projectID)); err != nil {
		return err
	}
	return os.RemoveAll(stage)
}

package motion

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

const (
	maxPackageVersions  = 128
	maxPackageDocuments = 32 << 20
)

var snapshotID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,128}$")

type PackageVersionTarget struct {
	ID  string `json:"id"`
	Tag string `json:"tag"`
}

type packageVersionFile struct {
	File string `json:"file"`
	SHA  string `json:"sha256"`
}

type packageVersion struct {
	ID        string          `json:"id"`
	CreatedAt string          `json:"createdAt"`
	Reason    string          `json:"reason"`
	ClipCount int             `json:"clipCount"`
	ProjectID string          `json:"projectId,omitempty"`
	Timeline  json.RawMessage `json:"timeline"`
}

func readPackageVersion(raw []byte) (packageVersion, error) {
	var version packageVersion
	if err := json.Unmarshal(raw, &version); err != nil {
		return version, errors.New("无法读取保存的版本")
	}
	_, dateErr := time.Parse(time.RFC3339Nano, version.CreatedAt)
	if !snapshotID.MatchString(version.ID) || dateErr != nil || len(version.Reason) > 4096 ||
		version.ClipCount < 0 || len(version.Timeline) == 0 {
		return version, errors.New("保存的版本信息无效")
	}
	return version, nil
}

func (s *Store) readSelectedPackageVersion(projectID string, target PackageVersionTarget) (packageVersion, error) {
	if !snapshotID.MatchString(projectID) || !snapshotID.MatchString(target.ID) {
		return packageVersion{}, errors.New("工程或版本编号无效")
	}
	filename := target.ID + ".json"
	file := filepath.Join(s.projectsDir, projectID, "history", filename)
	if _, err := os.Lstat(file); os.IsNotExist(err) {
		file = filepath.Join(s.baseDir, "history", filename)
	}
	stat, err := os.Lstat(file)
	if err != nil || !stat.Mode().IsRegular() || stat.Size() > maxPackageJSON {
		return packageVersion{}, errors.New("保存的版本缺失或超过工程包容量")
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return packageVersion{}, err
	}
	version, err := readPackageVersion(raw)
	if err != nil {
		return packageVersion{}, err
	}
	if target.Tag != "\""+packageSHA(raw)+"\"" || version.ProjectID != projectID || version.ID != target.ID {
		return packageVersion{}, errors.New("保存的版本已更新或属于另一个工程")
	}
	version.ProjectID = ""
	return version, nil
}

func writePackageDocument(archive *zip.Writer, name string, raw []byte) error {
	if len(raw) > maxPackageJSON {
		return errors.New("工程包中的单个时间线或清单超过容量")
	}
	writer, err := archive.Create(name)
	if err != nil {
		return err
	}
	_, err = writer.Write(raw)
	return err
}

func (s *Store) writePackageVersions(archive *zip.Writer, projectID string, targets []PackageVersionTarget,
	resolve func(string, string) (string, error), documentBytes *int,
) ([]packageVersionFile, error) {
	if len(targets) > maxPackageVersions {
		return nil, errors.New("工程包最多包含 128 个保存的版本")
	}
	versions := make([]packageVersionFile, 0, len(targets))
	seen := make(map[string]bool)
	for _, target := range targets {
		if seen[target.ID] {
			return nil, errors.New("工程包包含重复版本")
		}
		seen[target.ID] = true
		version, err := s.readSelectedPackageVersion(projectID, target)
		if err != nil {
			return nil, err
		}
		version.Timeline, err = rewritePackageTimeline(version.Timeline, resolve)
		if err != nil {
			return nil, fmt.Errorf("版本「%s」无法打包：%w", version.Reason, err)
		}
		raw, err := json.Marshal(version)
		if err != nil {
			return nil, err
		}
		*documentBytes += len(raw)
		if *documentBytes > maxPackageDocuments {
			return nil, errors.New("工程包的时间线与版本记录超过容量")
		}
		file := fmt.Sprintf("versions/%04d.json", len(versions)+1)
		if err := writePackageDocument(archive, file, raw); err != nil {
			return nil, err
		}
		versions = append(versions, packageVersionFile{File: file, SHA: packageSHA(raw)})
	}
	return versions, nil
}

func readPackageVersions(files map[string]*zip.File, versions []packageVersionFile, resolve func(string, string) (string, error),
	documentBytes int,
) ([]packageVersion, error) {
	records := make([]packageVersion, 0, len(versions))
	seen := make(map[string]bool)
	for i, item := range versions {
		if item.File != fmt.Sprintf("versions/%04d.json", i+1) {
			return nil, errors.New("工程包的版本文件名无效")
		}
		raw, err := readPackageJSON(files[item.File])
		if err != nil {
			return nil, err
		}
		documentBytes += len(raw)
		if documentBytes > maxPackageDocuments || packageSHA(raw) != item.SHA {
			return nil, errors.New("版本文件与清单的 SHA-256 不一致或超出容量")
		}
		version, err := readPackageVersion(raw)
		if err != nil {
			return nil, err
		}
		if seen[version.ID] || version.ProjectID != "" {
			return nil, errors.New("工程包的版本编号重复或已绑定其他工程")
		}
		seen[version.ID] = true
		version.Timeline, err = rewritePackageTimeline(version.Timeline, resolve)
		if err != nil {
			return nil, fmt.Errorf("版本「%s」包含无效的素材引用：%w", version.Reason, err)
		}
		records = append(records, version)
	}
	return records, nil
}

func packagePreviewDigest(timeline, versions []byte) string {
	if len(versions) == 0 {
		return packageSHA(timeline)
	}
	hash := sha256.New()
	_, _ = hash.Write(timeline)
	_, _ = hash.Write([]byte{'\n'})
	_, _ = hash.Write(versions)
	return hex.EncodeToString(hash.Sum(nil))
}

func writeImportedVersions(dir, projectID string, versions []packageVersion, rewrite func(json.RawMessage) (json.RawMessage, error)) error {
	for _, version := range versions {
		if !snapshotID.MatchString(version.ID) {
			return errors.New("工程包预览包含无效的版本编号")
		}
		version.ProjectID = projectID
		timeline, err := rewrite(version.Timeline)
		if err != nil {
			return err
		}
		version.Timeline = timeline
		raw, err := json.MarshalIndent(version, "", "  ")
		if err != nil {
			return err
		}
		if err := writeFileAtomic(filepath.Join(dir, "history", version.ID+".json"), append(raw, '\n')); err != nil {
			return err
		}
	}
	return nil
}

func renamePackageVersionTitle(raw json.RawMessage, original, imported string) (json.RawMessage, error) {
	var timeline map[string]json.RawMessage
	if err := json.Unmarshal(raw, &timeline); err != nil {
		return nil, err
	}
	var title string
	if err := json.Unmarshal(timeline["title"], &title); err != nil {
		return nil, err
	}
	if title != original {
		return raw, nil
	}
	timeline["title"], _ = json.Marshal(imported)
	return json.Marshal(timeline)
}

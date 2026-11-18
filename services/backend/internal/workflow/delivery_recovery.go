package workflow

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image/jpeg"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"time"
	"unicode/utf8"
)

var errOtherDeliveryTask = errors.New("archive belongs to another task")
var deliveryTempName = regexp.MustCompile(`^\.bundle-[0-9]+\.tmp$`)

// Only uncommitted application scratch files are eligible. Published archives,
// records, project files and media are never deleted by recovery.
func cleanDeliveryTemps(ctx context.Context, dir string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !deliveryTempName.MatchString(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.Mode().IsRegular() && time.Since(info.ModTime()) > 24*time.Hour {
			if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}

// Called under the bundling semaphore. A crash between ZIP rename and JSON
// commit can be repaired from the existing manifest, without running a model
// or changing any project. Incomplete/tampered archives remain untouched.
func (e *Engine) recoverDelivery(ctx context.Context, task Task, dir, id string) (DeliveryRecord, error) {
	var record DeliveryRecord
	invalid := func() (DeliveryRecord, error) {
		return DeliveryRecord{}, problem("workflow_missing", "发现未提交的资料包，但完整性校验失败；已保留原文件，请检查production/deliveries")
	}
	path := filepath.Join(dir, id+".zip")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > (1<<30)+(16<<20) {
		return invalid()
	}
	file, err := os.Open(path)
	if err != nil {
		return invalid()
	}
	defer file.Close()
	archive, err := zip.NewReader(file, info.Size())
	if err != nil || len(archive.File) != 7 {
		return invalid()
	}
	limits := map[string]uint64{"video.mp4": 1 << 30, "subtitles.srt": 8 << 20, "cover.jpg": 4 << 20, "publication.txt": 64 << 10, "publication.json": 64 << 10, "quality-report.json": 64 << 10, "manifest.json": 64 << 10}
	entries := map[string]*zip.File{}
	read := func(entry *zip.File) ([]byte, error) {
		r, err := entry.Open()
		if err != nil {
			return nil, err
		}
		defer r.Close()
		return io.ReadAll(contextReader{ctx, io.LimitReader(r, int64(limits[entry.Name])+1)})
	}
	for _, entry := range archive.File {
		limit, ok := limits[entry.Name]
		if !ok || entries[entry.Name] != nil || entry.Method != zip.Store || !entry.Mode().IsRegular() || entry.Flags&1 != 0 || entry.UncompressedSize64 > limit {
			return invalid()
		}
		entries[entry.Name] = entry
	}
	manifest, err := read(entries["manifest.json"])
	if err != nil || json.Unmarshal(manifest, &record) != nil {
		return invalid()
	}
	if record.TaskID != task.ID {
		return DeliveryRecord{}, errOtherDeliveryTask
	}
	reviewed, err := reviewedPublication(task)
	if err != nil {
		return DeliveryRecord{}, err
	}
	if record.ID != id || record.ProjectID != task.ProjectID || record.ProjectSHA256 != task.Input.ProjectSHA256 || record.OperatorID != task.OperatorID || record.CoverAtMS < 0 || record.CoverAtMS > 86400000 || deliveryIdentity(task, reviewed, record.CoverAtMS) != id || len(record.Files) != 6 {
		return invalid()
	}
	if _, err := time.Parse(time.RFC3339Nano, record.CreatedAt); err != nil {
		return invalid()
	}
	seen := map[string]bool{}
	for _, item := range record.Files {
		entry := entries[item.Name]
		if entry == nil || item.Name == "manifest.json" || seen[item.Name] || item.Size < 0 || uint64(item.Size) != entry.UncompressedSize64 {
			return invalid()
		}
		seen[item.Name] = true
		r, err := entry.Open()
		if err != nil {
			return invalid()
		}
		hash := sha256.New()
		size, readErr := io.Copy(hash, contextReader{ctx, io.LimitReader(r, int64(limits[item.Name])+1)})
		r.Close()
		if readErr != nil || size != item.Size || hex.EncodeToString(hash.Sum(nil)) != item.SHA256 {
			return invalid()
		}
	}
	text, err := read(entries["publication.txt"])
	if err != nil || string(text) != publicationText(reviewed) {
		return invalid()
	}
	metadata, err := read(entries["publication.json"])
	var meta struct {
		Copy        PublishCopy `json:"copy"`
		TaskID      string      `json:"taskId"`
		ProjectID   string      `json:"projectId"`
		CoverSource string      `json:"coverSource"`
		CoverAtMS   int64       `json:"coverAtMs"`
	}
	if err != nil || json.Unmarshal(metadata, &meta) != nil || meta.TaskID != task.ID || meta.ProjectID != task.ProjectID || meta.CoverSource != "exported-video-frame" || meta.CoverAtMS != record.CoverAtMS {
		return invalid()
	}
	actual, _ := json.Marshal(meta.Copy)
	expected, _ := json.Marshal(reviewed)
	if !bytes.Equal(actual, expected) {
		return invalid()
	}
	cover, err := read(entries["cover.jpg"])
	if err != nil {
		return invalid()
	}
	image, err := jpeg.DecodeConfig(bytes.NewReader(cover))
	if err != nil || image.Width <= 0 || image.Height <= 0 || image.Width > 1280 || image.Height > 1280 {
		return invalid()
	}
	subtitles, err := read(entries["subtitles.srt"])
	if err != nil || !utf8.Valid(subtitles) {
		return invalid()
	}
	qualityJSON, err := read(entries["quality-report.json"])
	var quality struct {
		Decodable  bool    `json:"decodable"`
		SHA256     string  `json:"sha256"`
		DurationMS float64 `json:"durationMs"`
	}
	if err != nil || json.Unmarshal(qualityJSON, &quality) != nil || !quality.Decodable || quality.DurationMS <= float64(record.CoverAtMS) {
		return invalid()
	}
	for _, item := range record.Files {
		if item.Name == "video.mp4" && (item.Size <= 0 || item.SHA256 != quality.SHA256) {
			return invalid()
		}
	}
	if _, err := file.Seek(0, 0); err != nil {
		return invalid()
	}
	hash := sha256.New()
	size, err := io.Copy(hash, contextReader{ctx, file})
	if err != nil || size != info.Size() {
		return invalid()
	}
	record.Size, record.SHA256 = size, hex.EncodeToString(hash.Sum(nil))
	if err := ctx.Err(); err != nil {
		return DeliveryRecord{}, err
	}
	if _, err := os.Lstat(filepath.Join(dir, id+".json")); !errors.Is(err, os.ErrNotExist) {
		return invalid()
	}
	data, _ := json.Marshal(record)
	if err := atomicWrite(filepath.Join(dir, id+".json"), data); err != nil {
		return DeliveryRecord{}, err
	}
	return record, nil
}

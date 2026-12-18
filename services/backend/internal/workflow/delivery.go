package workflow

import (
	"archive/zip"
	"auto-studio/backend/internal/editor"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

type DeliveryFile struct {
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}
type DeliveryRecord struct {
	ID            string         `json:"id"`
	TaskID        string         `json:"taskId"`
	ProjectID     string         `json:"projectId"`
	ProjectSHA256 string         `json:"projectSha256"`
	OperatorID    string         `json:"operatorId"`
	CreatedAt     string         `json:"createdAt"`
	CoverAtMS     int64          `json:"coverAtMs"`
	Files         []DeliveryFile `json:"files"`
	Size          int64          `json:"size"`
	SHA256        string         `json:"sha256"`
}

var deliveryID = regexp.MustCompile(`^bundle_[a-f0-9]{32}$`)

func (e *Engine) deliveryDirectory() (string, error) {
	dir := filepath.Join(e.directory, "production", "deliveries")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil || real != dir {
		return "", errors.New("资料包目录不能是符号链接")
	}
	return dir, nil
}

type contextReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r contextReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(p)
}
func digestBytes(data []byte) string { sum := sha256.Sum256(data); return hex.EncodeToString(sum[:]) }

// CreateDelivery exports derived files only. Source media and project content
// remain untouched. The stable ID makes a lost response safe to look up again.
func (e *Engine) CreateDelivery(ctx context.Context, taskID string, revision int, atMS int64) (DeliveryRecord, error) {
	var record DeliveryRecord
	select {
	case e.bundling <- struct{}{}:
		defer func() { <-e.bundling }()
	case <-ctx.Done():
		return record, ctx.Err()
	}
	task, err := e.Get(taskID)
	if err != nil {
		return record, err
	}
	if task.State != Succeeded || task.Revision != revision || atMS < 0 || atMS > 24*60*60*1000 {
		return record, problem("workflow_state", "请先完成文案审核并刷新任务，封面时间需有效")
	}
	reviewed, err := reviewedPublication(task)
	if err != nil {
		return record, err
	}
	id := deliveryIdentity(task, reviewed, atMS)
	dir, err := e.deliveryDirectory()
	if err != nil {
		return record, err
	}
	if _, err = os.Lstat(filepath.Join(dir, id+".json")); err == nil {
		archive, err := e.DeliveryArchive(ctx, taskID, id)
		if err != nil {
			return record, err
		}
		archive.Close()
		return e.deliveryRecord(ctx, taskID, id)
	} else if !errors.Is(err, os.ErrNotExist) {
		return record, err
	}
	if _, err = os.Lstat(filepath.Join(dir, id+".zip")); err == nil {
		return e.recoverDelivery(ctx, task, dir, id)
	} else if !errors.Is(err, os.ErrNotExist) {
		return record, err
	}
	if err = cleanDeliveryTemps(ctx, dir); err != nil {
		return record, err
	}
	p, err := e.checkInput(task.Input)
	if err != nil {
		return record, err
	}
	inputs, err := editor.PrepareDelivery(ctx, p, atMS)
	if err != nil {
		return record, err
	}
	if err = deliveryCapacity(dir, taskID, inputs.Size+(16<<20)); err != nil {
		return record, err
	}
	text := publicationText(reviewed)
	metadata := map[string]any{"copy": reviewed, "coverSource": "exported-video-frame", "coverAtMs": atMS, "taskId": task.ID, "projectId": task.ProjectID, "scope": "封面为真实成片截图，封面文字单独提供；未合成文字到图片，未发布到外部平台"}
	copyJSON, _ := json.MarshalIndent(metadata, "", "  ")
	qualityJSON, _ := json.MarshalIndent(inputs.Quality, "", "  ")
	entries := []struct {
		name string
		data []byte
	}{{"subtitles.srt", inputs.Subtitles}, {"cover.jpg", inputs.Cover}, {"publication.txt", []byte(text)}, {"publication.json", copyJSON}, {"quality-report.json", qualityJSON}}
	record = DeliveryRecord{ID: id, TaskID: task.ID, ProjectID: task.ProjectID, ProjectSHA256: task.Input.ProjectSHA256, OperatorID: task.OperatorID, CreatedAt: now(), CoverAtMS: atMS, Files: []DeliveryFile{}}
	temp, err := os.CreateTemp(dir, ".bundle-*.tmp")
	if err != nil {
		return DeliveryRecord{}, err
	}
	defer os.Remove(temp.Name())
	defer temp.Close()
	archiveHash := sha256.New()
	archive := zip.NewWriter(io.MultiWriter(temp, archiveHash))
	add := func(name string, source io.Reader) (DeliveryFile, error) {
		destination, err := archive.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store})
		if err != nil {
			return DeliveryFile{}, err
		}
		hash := sha256.New()
		size, err := io.Copy(io.MultiWriter(destination, hash), contextReader{ctx, source})
		return DeliveryFile{name, size, hex.EncodeToString(hash.Sum(nil))}, err
	}
	video, err := os.Open(inputs.Video)
	if err != nil {
		return DeliveryRecord{}, err
	}
	videoEntry, err := add("video.mp4", io.LimitReader(video, (1<<30)+1))
	video.Close()
	if err != nil || videoEntry.Size != inputs.Size || videoEntry.SHA256 != inputs.Quality.SHA256 {
		return DeliveryRecord{}, errors.New("打包期间成片发生变化或读取失败，未保存资料包")
	}
	record.Files = append(record.Files, videoEntry)
	for _, entry := range entries {
		item, err := add(entry.name, strings.NewReader(string(entry.data)))
		if err != nil {
			return DeliveryRecord{}, err
		}
		record.Files = append(record.Files, item)
	}
	manifest, _ := json.MarshalIndent(map[string]any{"id": record.ID, "taskId": record.TaskID, "projectId": record.ProjectID, "projectSha256": record.ProjectSHA256, "operatorId": record.OperatorID, "createdAt": record.CreatedAt, "coverAtMs": record.CoverAtMS, "files": record.Files}, "", "  ")
	if _, err = add("manifest.json", strings.NewReader(string(manifest))); err != nil {
		return DeliveryRecord{}, err
	}
	if err = archive.Close(); err != nil {
		return DeliveryRecord{}, err
	}
	if _, err = e.checkInput(task.Input); err != nil {
		return DeliveryRecord{}, err
	}
	if err = ctx.Err(); err != nil {
		return DeliveryRecord{}, err
	}
	if _, err = e.Get(taskID); err != nil {
		return DeliveryRecord{}, err
	}
	if err = temp.Sync(); err != nil {
		return DeliveryRecord{}, err
	}
	info, err := temp.Stat()
	if err != nil {
		return DeliveryRecord{}, err
	}
	if err = temp.Close(); err != nil {
		return DeliveryRecord{}, err
	}
	record.Size, record.SHA256 = info.Size(), hex.EncodeToString(archiveHash.Sum(nil))
	if _, err = os.Lstat(filepath.Join(dir, id+".zip")); !errors.Is(err, os.ErrNotExist) {
		return DeliveryRecord{}, errors.New("资料包文件已存在但记录缺失，不覆盖已有结果")
	}
	if err = os.Rename(temp.Name(), filepath.Join(dir, id+".zip")); err != nil {
		return DeliveryRecord{}, err
	}
	data, _ := json.Marshal(record)
	if err = atomicWrite(filepath.Join(dir, id+".json"), data); err != nil {
		return DeliveryRecord{}, err
	}
	return record, nil
}

func deliveryCapacity(dir, taskID string, incoming int64) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var total int64
	count, taskCount := 0, 0
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), ".zip") && deliveryID.MatchString(strings.TrimSuffix(entry.Name(), ".zip")) {
			info, err := entry.Info()
			if err != nil || !info.Mode().IsRegular() {
				return errors.New("现有资料包目录含不可用文件")
			}
			total += info.Size()
			count++
		}
		if strings.HasSuffix(entry.Name(), ".json") && deliveryID.MatchString(strings.TrimSuffix(entry.Name(), ".json")) {
			info, err := entry.Info()
			if err != nil || !info.Mode().IsRegular() || info.Size() > 64<<10 {
				return errors.New("现有资料包记录不可用")
			}
			data, err := os.ReadFile(filepath.Join(dir, entry.Name()))
			var record DeliveryRecord
			if err != nil || json.Unmarshal(data, &record) != nil {
				return errors.New("现有资料包记录不可用")
			}
			if record.TaskID == taskID {
				taskCount++
			}
		}
	}
	if count >= 128 || taskCount >= 8 || total+incoming > 4<<30 {
		return problem("workflow_limit", "资料包达到保留上限（每任务8份、工作区128份/4GB）；不会自动删除已交付文件，请先备份并整理production/deliveries")
	}
	return nil
}

func (e *Engine) deliveryRecord(ctx context.Context, taskID, id string) (DeliveryRecord, error) {
	var record DeliveryRecord
	if !deliveryID.MatchString(id) {
		return record, problem("workflow_input", "无效资料包ID")
	}
	task, err := e.Get(taskID)
	if err != nil {
		return record, err
	}
	if task.State != Succeeded {
		return record, problem("workflow_state", "任务尚未完成审核")
	}
	dir, err := e.deliveryDirectory()
	if err != nil {
		return record, err
	}
	file := filepath.Join(dir, id+".json")
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 64<<10 {
		return record, problem("workflow_missing", "资料包记录缺失或不可读")
	}
	data, err := os.ReadFile(file)
	if err != nil || json.Unmarshal(data, &record) != nil || record.ID != id || record.TaskID != taskID || record.ProjectID != task.ProjectID || record.ProjectSHA256 != task.Input.ProjectSHA256 || record.Size <= 0 || record.Size > (1<<30)+(16<<20) {
		return DeliveryRecord{}, problem("workflow_missing", "资料包记录无效")
	}
	return record, ctx.Err()
}

func reviewedPublication(task Task) (*PublishCopy, error) {
	var reviewed *PublishCopy
	for i, node := range task.Workflow.Nodes {
		if node.Kind != "approval" || task.Steps[i].State != Succeeded {
			continue
		}
		var output struct {
			Approved    bool         `json:"approved"`
			PublishCopy *PublishCopy `json:"publishCopy"`
		}
		if json.Unmarshal(task.Steps[i].Output, &output) == nil && output.Approved && output.PublishCopy != nil {
			if reviewed != nil {
				return nil, problem("workflow_input", "资料包只能使用一份明确的已审核文案")
			}
			reviewed = output.PublishCopy
		}
	}
	if reviewed == nil {
		return nil, problem("workflow_state", "该任务没有已审核发布文案")
	}
	return reviewed, nil
}
func deliveryIdentity(task Task, reviewed *PublishCopy, atMS int64) string {
	encoded, _ := json.Marshal(reviewed)
	digest := digestBytes([]byte(task.ID + "|" + task.Input.ProjectSHA256 + "|" + string(encoded) + fmt.Sprintf("|%d", atMS)))
	return "bundle_" + digest[:32]
}
func publicationText(copy *PublishCopy) string {
	return copy.Title + "\n\n" + copy.Description + "\n\n#" + strings.Join(copy.Hashtags, " #") + "\n\n封面文字：" + copy.CoverText + "\n"
}

// Deliveries lists persisted artifacts for this task, including after restart.
// Download still verifies the complete archive digest before serving any bytes.
func (e *Engine) Deliveries(ctx context.Context, taskID string) ([]DeliveryRecord, error) {
	select {
	case e.bundling <- struct{}{}:
		defer func() { <-e.bundling }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	task, err := e.Get(taskID)
	if err != nil {
		return nil, err
	}
	if task.State != Succeeded {
		return nil, problem("workflow_state", "任务尚未完成审核")
	}
	dir, err := e.deliveryDirectory()
	if err != nil {
		return nil, err
	}
	if err := cleanDeliveryTemps(ctx, dir); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".zip")
		if !strings.HasSuffix(entry.Name(), ".zip") || !deliveryID.MatchString(id) {
			continue
		}
		if _, err = os.Lstat(filepath.Join(dir, id+".json")); errors.Is(err, os.ErrNotExist) {
			if _, err = e.recoverDelivery(ctx, task, dir, id); err != nil && !errors.Is(err, errOtherDeliveryTask) {
				return nil, err
			}
		} else if err != nil {
			return nil, err
		}
	}
	entries, err = os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	records := []DeliveryRecord{}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !strings.HasSuffix(entry.Name(), ".json") || !deliveryID.MatchString(id) {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() || info.Size() > 64<<10 {
			return nil, problem("workflow_missing", "资料包记录不可读")
		}
		data, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		var candidate DeliveryRecord
		if err != nil || json.Unmarshal(data, &candidate) != nil {
			return nil, problem("workflow_missing", "资料包记录无效")
		}
		if candidate.TaskID != taskID {
			continue
		}
		record, err := e.deliveryRecord(ctx, taskID, id)
		if err != nil {
			return nil, err
		}
		archive, err := os.Lstat(filepath.Join(dir, id+".zip"))
		if err != nil || !archive.Mode().IsRegular() || archive.Size() != record.Size {
			return nil, problem("workflow_missing", "已保存资料包缺失或大小不符")
		}
		records = append(records, record)
	}
	sort.SliceStable(records, func(i, j int) bool { return records[i].CreatedAt > records[j].CreatedAt })
	return records, ctx.Err()
}

func (e *Engine) DeliveryArchive(ctx context.Context, taskID, id string) (*os.File, error) {
	record, err := e.deliveryRecord(ctx, taskID, id)
	if err != nil {
		return nil, err
	}
	dir, err := e.deliveryDirectory()
	if err != nil {
		return nil, err
	}
	file := filepath.Join(dir, id+".zip")
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() != record.Size {
		return nil, problem("workflow_missing", "资料包缺失或大小不符")
	}
	archive, err := os.Open(file)
	if err != nil {
		return nil, err
	}
	hash := sha256.New()
	if _, err = io.Copy(hash, contextReader{ctx, archive}); err != nil || hex.EncodeToString(hash.Sum(nil)) != record.SHA256 {
		archive.Close()
		return nil, problem("workflow_missing", "资料包摘要不符或读取已取消")
	}
	if _, err = archive.Seek(0, 0); err != nil {
		archive.Close()
		return nil, err
	}
	return archive, nil
}

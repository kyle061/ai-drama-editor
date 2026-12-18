package workflow

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

// Publication records are operator declarations, never supplier verification or
// permission to access an external account. They do not modify the delivered ZIP.
type PublicationUpdate struct {
	RequestID string `json:"requestId"`
	Revision  int    `json:"revision"`
	Platform  string `json:"platform"`
	Status    string `json:"status"`
	URL       string `json:"url"`
	Note      string `json:"note"`
}
type PublicationEvent struct {
	PublicationUpdate
	RecordedAt string `json:"recordedAt"`
	OperatorID string `json:"operatorId"`
}
type PublicationRecord struct {
	FormatVersion int                `json:"formatVersion"`
	TaskID        string             `json:"taskId"`
	ProjectID     string             `json:"projectId"`
	BundleID      string             `json:"bundleId"`
	BundleSHA256  string             `json:"bundleSha256"`
	Revision      int                `json:"revision"`
	Events        []PublicationEvent `json:"events"`
}

func validPublication(update PublicationUpdate) bool {
	if !identifier.MatchString(update.RequestID) || update.Revision < 0 || update.Revision > 64 || utf8.RuneCountInString(update.Note) > 1000 || len(update.URL) > 2000 {
		return false
	}
	switch update.Platform {
	case "douyin", "kuaishou", "bilibili", "xiaohongshu", "wechat", "youtube", "tiktok", "other":
	default:
		return false
	}
	switch update.Status {
	case "prepared", "published", "failed", "withdrawn":
	default:
		return false
	}
	if update.URL != "" {
		parsed, err := url.Parse(update.URL)
		if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil || strings.ContainsAny(update.URL, "\r\n\t ") {
			return false
		}
	}
	return true
}
func (e *Engine) publicationFile(bundle string) (string, error) {
	if !deliveryID.MatchString(bundle) {
		return "", problem("workflow_input", "无效资料包ID")
	}
	dir := filepath.Join(e.directory, "production", "publications")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil || real != dir {
		return "", errors.New("发布记录目录不能是符号链接")
	}
	return filepath.Join(dir, bundle+".json"), nil
}
func (e *Engine) readPublications(ctx context.Context, taskID, bundle string) (PublicationRecord, string, error) {
	delivery, err := e.deliveryRecord(ctx, taskID, bundle)
	if err != nil {
		return PublicationRecord{}, "", err
	}
	archive, err := e.DeliveryArchive(ctx, taskID, bundle)
	if err != nil {
		return PublicationRecord{}, "", err
	}
	archive.Close()
	file, err := e.publicationFile(bundle)
	if err != nil {
		return PublicationRecord{}, "", err
	}
	value := PublicationRecord{FormatVersion: 1, TaskID: taskID, ProjectID: delivery.ProjectID, BundleID: bundle, BundleSHA256: delivery.SHA256, Events: []PublicationEvent{}}
	info, err := os.Lstat(file)
	if errors.Is(err, os.ErrNotExist) {
		return value, file, ctx.Err()
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
		return PublicationRecord{}, "", problem("workflow_storage", "发布记录不可读或过大")
	}
	data, err := os.ReadFile(file)
	var saved PublicationRecord
	if err != nil || json.Unmarshal(data, &saved) != nil || saved.FormatVersion != 1 || saved.TaskID != value.TaskID || saved.ProjectID != value.ProjectID || saved.BundleID != bundle || saved.BundleSHA256 != value.BundleSHA256 || saved.Revision != len(saved.Events) || saved.Revision > 64 || saved.Events == nil {
		return PublicationRecord{}, "", problem("workflow_storage", "发布记录身份或版本无效，不覆盖已有记录")
	}
	seen := map[string]bool{}
	for i, event := range saved.Events {
		_, timeErr := time.Parse(time.RFC3339Nano, event.RecordedAt)
		if !validPublication(event.PublicationUpdate) || event.Revision != i || event.OperatorID != "local-operator" || timeErr != nil || seen[event.RequestID] {
			return PublicationRecord{}, "", problem("workflow_storage", "发布审计记录无效，不覆盖已有记录")
		}
		seen[event.RequestID] = true
	}
	return saved, file, ctx.Err()
}
func (e *Engine) Publications(ctx context.Context, taskID, bundle string) (PublicationRecord, error) {
	select {
	case e.bundling <- struct{}{}:
		defer func() { <-e.bundling }()
	case <-ctx.Done():
		return PublicationRecord{}, ctx.Err()
	}
	value, _, err := e.readPublications(ctx, taskID, bundle)
	return value, err
}
func (e *Engine) RecordPublication(ctx context.Context, taskID, bundle string, update PublicationUpdate) (PublicationRecord, error) {
	if !validPublication(update) {
		return PublicationRecord{}, problem("workflow_input", "请选择平台和状态，链接仅支持不含凭据的HTTPS，备注最多1000字")
	}
	select {
	case e.bundling <- struct{}{}:
		defer func() { <-e.bundling }()
	case <-ctx.Done():
		return PublicationRecord{}, ctx.Err()
	}
	value, file, err := e.readPublications(ctx, taskID, bundle)
	if err != nil {
		return PublicationRecord{}, err
	}
	for _, event := range value.Events {
		if event.RequestID == update.RequestID {
			if event.PublicationUpdate != update {
				return PublicationRecord{}, problem("workflow_conflict", "相同请求ID不能记录不同发布状态")
			}
			return value, nil
		}
	}
	if update.Revision != value.Revision {
		return PublicationRecord{}, problem("workflow_conflict", "发布记录已更新，请刷新后保存")
	}
	if value.Revision >= 64 {
		return PublicationRecord{}, problem("workflow_state", "该资料包已达64条发布审计上限；已有记录保留，可下载存档")
	}
	value.Events = append(value.Events, PublicationEvent{PublicationUpdate: update, RecordedAt: now(), OperatorID: "local-operator"})
	value.Revision++
	data, err := json.MarshalIndent(value, "", "  ")
	if err == nil {
		err = ctx.Err()
	}
	if err == nil {
		err = e.write(file, data)
	}
	if err != nil {
		return PublicationRecord{}, problem("workflow_storage", "发布记录未能确认保存；请重新读取状态，不要自动重放请求")
	}
	return value, nil
}

package trends

import (
	"auto-studio/backend/internal/settings"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string           { return e.Message }
func problem(code, message string) error { return &Error{code, message} }

type Store struct {
	mu         sync.Mutex
	file       string
	config     *settings.Store
	data       Library
	client     *http.Client
	collecting map[string]bool
	write      func(string, []byte) error
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func Open(directory string, config *settings.Store) (*Store, error) {
	s := &Store{file: filepath.Join(directory, "trends.json"), config: config, client: publicClient(), collecting: map[string]bool{}, write: atomicWrite, data: Library{Sources: []SourceState{}, Items: []Record{}, Audit: []Audit{}}}
	info, err := os.Lstat(s.file)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > 16<<20 {
		return nil, errors.New("热点资料文件不可用")
	}
	raw, err := os.ReadFile(s.file)
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &s.data); err != nil {
		return nil, errors.New("热点资料文件格式损坏")
	}
	if s.data.Items == nil {
		s.data.Items = []Record{}
	}
	if s.data.Sources == nil {
		s.data.Sources = []SourceState{}
	}
	return s, nil
}
func copyLibrary(value Library) Library {
	data, _ := json.Marshal(value)
	var result Library
	_ = json.Unmarshal(data, &result)
	return result
}
func (s *Store) save(next Library, action, target string, count int) error {
	next.Revision++
	next.Audit = append(next.Audit, Audit{now(), action, target, count})
	if len(next.Audit) > 200 {
		next.Audit = next.Audit[len(next.Audit)-200:]
	}
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	if len(data) > 16<<20 {
		return problem("trends_limit", "热点资料超过16MB限制，原资料保持")
	}
	if err = s.write(s.file, data); err != nil {
		return problem("trends_storage", "热点资料保存失败，原资料保持")
	}
	s.data = next
	return nil
}
func (s *Store) snapshot(admin bool) (Library, error) {
	result := copyLibrary(s.data)
	cfg, err := s.config.TrendConfig()
	if err != nil {
		return result, err
	}
	result.Sources = []SourceState{}
	for _, source := range cfg.Sources {
		state := SourceState{TrendSource: source, Status: "never"}
		for _, previous := range s.data.Sources {
			if previous.ID == source.ID && previous.URL == source.URL {
				state = previous
				state.TrendSource = source
				break
			}
		}
		state.Collecting = s.collecting[source.ID]
		result.Sources = append(result.Sources, state)
	}
	if !admin {
		result.Audit = nil
		items := []Record{}
		for _, item := range result.Items {
			if !item.Archived && !item.Excluded {
				items = append(items, item)
			}
		}
		result.Items = items
	}
	return result, nil
}
func (s *Store) Snapshot(admin bool) (Library, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snapshot(admin)
}
func (s *Store) Config() (settings.TrendConfig, error) { return s.config.TrendConfig() }
func (s *Store) SaveConfig(revision int64, sources []settings.TrendSource) (settings.TrendConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	value, err := s.config.UpdateTrendSources(revision, sources)
	if err != nil {
		code := "trends_config"
		if strings.Contains(err.Error(), "已变化") {
			code = "trends_stale"
		}
		return value, problem(code, err.Error())
	}
	return value, nil
}
func (s *Store) Record(input RecordInput) (Library, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if input.Revision != nil && *input.Revision != s.data.Revision {
		return Library{}, problem("trends_stale", "热点资料已变化，请刷新后再保存")
	}
	title, summary, link := strings.TrimSpace(input.Title), strings.TrimSpace(input.Summary), strings.TrimSpace(input.URL)
	if title == "" || utf8.RuneCountInString(title) > 300 || utf8.RuneCountInString(summary) > 3000 || !settings.PublicReferenceURL(link) {
		return Library{}, problem("trends_input", "请填写标题、摘要及无凭据的HTTP(S)来源链接")
	}
	next := copyLibrary(s.data)
	index := -1
	if input.ID != "" {
		for i, item := range next.Items {
			if item.ID == input.ID {
				index = i
				break
			}
		}
		if index < 0 {
			return Library{}, problem("trends_missing", "记录不存在")
		}
	}
	if index >= 0 {
		next.Items[index].Title = title
		next.Items[index].Summary = summary
		next.Items[index].URL = link
		next.Items[index].SummaryOrigin = "manual"
	} else {
		sourceID, sourceName, license := "manual", "人工记录", ""
		if input.SourceID != "" && input.SourceID != "manual" {
			cfg, err := s.config.TrendConfig()
			if err != nil {
				return Library{}, err
			}
			found := false
			for _, source := range cfg.Sources {
				if source.ID == input.SourceID && source.Type == "manual" && source.Enabled {
					sourceID, sourceName, license = source.ID, source.Name, source.License
					found = true
					break
				}
			}
			if !found {
				return Library{}, problem("trends_input", "请选择已启用的人工资料来源")
			}
		}
		id := "trend_" + stableID(sourceID+"|"+title+"|"+link)
		for _, item := range next.Items {
			if item.ID == id {
				if item.Summary == summary {
					return s.snapshot(true)
				}
				return Library{}, problem("trends_stale", "相同记录已存在，请刷新后编辑原记录")
			}
		}
		if len(next.Items) >= 5000 {
			return Library{}, problem("trends_limit", "资料库达到5000条限制，未写入新资料")
		}
		item := Record{ID: id, SourceID: sourceID, SourceItemID: id, Title: title, Summary: summary, URL: link, SummaryOrigin: "manual", SourceName: sourceName, CollectedAt: now(), Keywords: []string{}, Tags: []string{}, Heat: Heat{Metric: "未提供"}, HeatHistory: []HeatPoint{}, License: license}
		next.Items = append([]Record{item}, next.Items...)
	}
	if err := s.save(next, "save_record", input.ID, 1); err != nil {
		return Library{}, err
	}
	return s.snapshot(true)
}
func (s *Store) Flags(id string, input FlagsInput) (Library, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if input.Revision != s.data.Revision {
		return Library{}, problem("trends_stale", "热点资料已变化，请刷新后再操作")
	}
	if input.Favorite == nil && input.Archived == nil && input.Excluded == nil {
		return Library{}, problem("trends_input", "没有需要修改的标记")
	}
	next := copyLibrary(s.data)
	found := false
	for i := range next.Items {
		if next.Items[i].ID == id {
			found = true
			if input.Favorite != nil {
				next.Items[i].Favorite = *input.Favorite
			}
			if input.Archived != nil {
				next.Items[i].Archived = *input.Archived
			}
			if input.Excluded != nil {
				next.Items[i].Excluded = *input.Excluded
			}
			break
		}
	}
	if !found {
		return Library{}, problem("trends_missing", "记录不存在")
	}
	if err := s.save(next, "record_flags", id, 1); err != nil {
		return Library{}, err
	}
	return s.snapshot(true)
}
func (s *Store) Collect(ctx context.Context, id string) (Library, error) {
	s.mu.Lock()
	cfg, err := s.config.TrendConfig()
	if err != nil {
		s.mu.Unlock()
		return Library{}, err
	}
	var source settings.TrendSource
	for _, candidate := range cfg.Sources {
		if candidate.ID == id {
			source = candidate
			break
		}
	}
	if source.ID == "" || !source.Enabled || source.Type != "rss" {
		s.mu.Unlock()
		return Library{}, problem("trends_input", "请选择已启用的RSS/Atom来源；平台专用采集尚未接入")
	}
	if s.collecting[id] {
		s.mu.Unlock()
		return Library{}, problem("trends_busy", "该来源正在采集，请等待当前请求完成")
	}
	if len(s.collecting) >= 2 {
		s.mu.Unlock()
		return Library{}, problem("trends_busy", "最多同时采集两个来源，请等待当前请求完成")
	}
	next := copyLibrary(s.data)
	stateIndex := -1
	for i, p := range next.Sources {
		if p.ID == id {
			stateIndex = i
			break
		}
	}
	if stateIndex < 0 {
		next.Sources = append(next.Sources, SourceState{TrendSource: source, Status: "never"})
		stateIndex = len(next.Sources) - 1
	}
	at := now()
	interrupted := "上次采集未完成，请手动重试"
	if next.Sources[stateIndex].URL != source.URL {
		next.Sources[stateIndex].LastSuccessAt = nil
	}
	next.Sources[stateIndex] = SourceState{TrendSource: source, LastAttemptAt: &at, LastSuccessAt: next.Sources[stateIndex].LastSuccessAt, LastError: &interrupted, Status: "failed"}
	if err = s.save(next, "collect_started", id, 0); err != nil {
		s.mu.Unlock()
		return Library{}, err
	}
	s.collecting[id] = true
	s.mu.Unlock()
	records, fetchError := s.fetch(ctx, source)
	s.mu.Lock()
	defer s.mu.Unlock()
	defer delete(s.collecting, id)
	current, configErr := s.config.TrendConfig()
	unchanged := false
	if configErr == nil {
		for _, candidate := range current.Sources {
			if reflect.DeepEqual(candidate, source) {
				unchanged = true
			}
		}
	}
	if !unchanged {
		fetchError = problem("trends_stale", "来源配置已变化，已丢弃本次采集结果，请刷新")
	}
	next = copyLibrary(s.data)
	if fetchError == nil {
		existing := map[string]Record{}
		for _, item := range next.Items {
			existing[item.ID] = item
		}
		merged := []Record{}
		seen := map[string]bool{}
		for _, item := range records {
			if old, ok := existing[item.ID]; ok {
				item.Favorite = old.Favorite
				item.Archived = old.Archived
				item.Excluded = old.Excluded
				if old.SummaryOrigin == "manual" {
					item.Title = old.Title
					item.Summary = old.Summary
					item.SummaryOrigin = "manual"
					item.URL = old.URL
				}
			}
			merged = append(merged, item)
			seen[item.ID] = true
		}
		for _, item := range next.Items {
			if !seen[item.ID] {
				merged = append(merged, item)
			}
		}
		if len(merged) > 5000 {
			fetchError = problem("trends_limit", "采集结果超过5000条限制，原资料保持")
		} else {
			next.Items = merged
		}
	}
	for i := range next.Sources {
		if next.Sources[i].ID == id {
			if fetchError != nil {
				message := fetchError.Error()
				next.Sources[i].Status = "failed"
				next.Sources[i].LastError = &message
			} else {
				at := now()
				next.Sources[i].LastSuccessAt = &at
				next.Sources[i].LastError = nil
				next.Sources[i].Status = "ok"
			}
		}
	}
	action := "collect_succeeded"
	if fetchError != nil {
		action = "collect_failed"
	}
	count := len(records)
	if fetchError != nil {
		count = 0
	}
	if err = s.save(next, action, id, count); err != nil {
		return Library{}, err
	}
	if fetchError != nil {
		return Library{}, problem("trends_collect", fetchError.Error())
	}
	delete(s.collecting, id)
	return s.snapshot(true)
}
func atomicWrite(file string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(file), ".trends-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if err = temp.Chmod(0600); err == nil {
		_, err = temp.Write(data)
	}
	if err == nil {
		err = temp.Sync()
	}
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temp.Name(), file)
}

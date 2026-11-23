package editor

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

type Store struct {
	mu        sync.Mutex
	directory string
	projects  map[string]Project
	pending   map[string]*pending
	running   map[string]func()
	write     func(string, []byte) error
}
type pending struct {
	Preview    Preview
	BeforeHash string
	After      Project
	Copies     []string
}
type View struct {
	Schema     string      `json:"schema"`
	ProjectID  string      `json:"projectId"`
	Revision   int64       `json:"revision"`
	Aspect     string      `json:"aspect"`
	FPS        float64     `json:"fps"`
	DurationMS float64     `json:"durationMs"`
	Assets     []AssetView `json:"assets"`
	Clips      []Clip      `json:"clips"`
	Cues       []Cue       `json:"cues"`
}
type AssetView struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Kind       string  `json:"kind"`
	DurationMS float64 `json:"durationMs"`
	Status     string  `json:"status"`
}
type Preview struct {
	Kind            string         `json:"kind"`
	Version         int            `json:"protocolVersion"`
	ID              string         `json:"id"`
	ProjectID       string         `json:"projectId"`
	Action          string         `json:"action"`
	Label           string         `json:"label"`
	BaseRevision    string         `json:"baseRevision"`
	CreatedAt       string         `json:"createdAt"`
	ExpiresAt       string         `json:"expiresAt"`
	Before          View           `json:"before"`
	After           View           `json:"after"`
	ProjectRevision int64          `json:"projectRevision"`
	Status          string         `json:"status"`
	Operations      []AtomicRecord `json:"operations"`
}

func Open(directory string) (*Store, error) {
	absolute, err := filepath.Abs(directory)
	if err != nil {
		return nil, err
	}
	s := &Store{directory: absolute, projects: map[string]Project{}, pending: map[string]*pending{}, running: map[string]func(){}, write: writeAtomic}
	if err = os.MkdirAll(filepath.Join(absolute, "projects"), 0700); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(filepath.Join(absolute, "projects"))
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(absolute, "projects", entry.Name(), "project.json"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var p Project
		if err = json.Unmarshal(data, &p); err != nil {
			return nil, fmt.Errorf("读取工程 %s 失败: %w", entry.Name(), err)
		}
		if p.FormatVersion != 1 || p.ID != entry.Name() {
			return nil, fmt.Errorf("不支持的工程格式 %s", entry.Name())
		}
		p.Directory = filepath.Join(absolute, "projects", p.ID)
		for i := range p.Assets {
			if _, err = os.Stat(p.Assets[i].Path); err != nil {
				p.Assets[i].Status = "missing"
			}
		}
		s.projects[p.ID] = p
	}
	return s, nil
}
func writeAtomic(file string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(file), ".native-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), file)
}
func (s *Store) save(p Project) error {
	p.UpdatedAt = now()
	p.SaveState = "saved"
	data, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	if err = s.write(filepath.Join(p.Directory, "project.json"), data); err != nil {
		return fmt.Errorf("工程保存失败: %w", err)
	}
	s.projects[p.ID] = p
	return nil
}
func (s *Store) List() ([]Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := []Project{}
	for _, p := range s.projects {
		copy, err := clone(p)
		if err != nil {
			return nil, err
		}
		result = append(result, copy)
	}
	sort.Slice(result, func(i, j int) bool { return result[i].UpdatedAt > result[j].UpdatedAt })
	return result, nil
}
func (s *Store) Get(projectID string) (Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Project{}, errors.New("找不到这个工程")
	}
	return clone(p)
}
func (s *Store) Create(name, aspect string) (Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := checkProfile(name, aspect); err != nil {
		return Project{}, err
	}
	p := Project{FormatVersion: 1, ID: id("prj"), Name: name, Mode: "edit", Aspect: aspect, FPS: 30, CreatedAt: now(), UpdatedAt: now(), SourceLanguage: "zh", TargetLanguages: []string{"en"}, Assets: []Asset{}, Clips: []Clip{}, Cues: []Cue{}, Jobs: []Job{}, History: []History{}, Undo: []json.RawMessage{}, Redo: []json.RawMessage{}, Extra: map[string]json.RawMessage{}}
	p.Directory = filepath.Join(s.directory, "projects", p.ID)
	for _, key := range []string{"characters", "scenes", "shots", "plans", "generationTasks", "glossary", "trendSnapshots", "checkpoints", "deliverables", "warnings"} {
		p.Extra[key] = json.RawMessage("[]")
	}
	p.Extra["execution"] = json.RawMessage(`{"phase":"idle","mode":"continuous","pauseRequested":false,"allowRemainingAfterTakeover":true,"previewStepIds":[]}`)
	if err := s.save(p); err != nil {
		return Project{}, err
	}
	return clone(s.projects[p.ID])
}
func fingerprint(p Project) (string, error) {
	data, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), nil
}
func view(p Project) View {
	assets := []AssetView{}
	for _, a := range p.Assets {
		assets = append(assets, AssetView{a.ID, a.Name, a.Kind, a.DurationMS, a.Status})
	}
	return View{"ai-auto-studio/edl@1", p.ID, p.Revision, p.Aspect, p.FPS, duration(p), assets, p.Clips, p.Cues}
}
func (s *Store) prepare(before, after Project, action, label string, records []AtomicRecord, copies []string) (Preview, error) {
	hash, err := fingerprint(before)
	if err != nil {
		return Preview{}, err
	}
	if _, err = protocol(after); err != nil {
		return Preview{}, err
	}
	preview := Preview{Kind: "operation-preview", Version: 1, ID: id("preview"), ProjectID: before.ID, Action: action, Label: label, BaseRevision: hash, CreatedAt: now(), ExpiresAt: time.Now().Add(10 * time.Minute).UTC().Format(time.RFC3339Nano), Before: view(before), After: view(after), ProjectRevision: before.Revision, Status: "pending", Operations: records}
	s.pending[preview.ID] = &pending{preview, hash, after, copies}
	return preview, nil
}
func (s *Store) Confirm(projectID, previewID string) (Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Project{}, errors.New("找不到工程")
	}
	for _, entry := range p.History {
		if entry.ID == previewID {
			return clone(p)
		}
	}
	preview, ok := s.pending[previewID]
	if !ok || preview.Preview.ProjectID != projectID {
		return Project{}, errors.New("操作预览不存在或不属于当前工程")
	}
	expires, err := time.Parse(time.RFC3339Nano, preview.Preview.ExpiresAt)
	if err != nil || time.Now().After(expires) {
		s.discard(previewID)
		return Project{}, errors.New("操作预览已过期")
	}
	hash, err := fingerprint(p)
	if err != nil {
		return Project{}, err
	}
	if hash != preview.BeforeHash {
		return Project{}, errors.New("工程已发生变化，请重新准备操作")
	}
	next, err := clone(preview.After)
	if err != nil {
		return Project{}, err
	}
	if preview.Preview.Action != "undo" && preview.Preview.Action != "redo" {
		snapshot, err := snapshot(p)
		if err != nil {
			return Project{}, err
		}
		next.Undo = append(p.Undo, snapshot)
		if len(next.Undo) > 30 {
			next.Undo = next.Undo[len(next.Undo)-30:]
		}
		next.Redo = []json.RawMessage{}
	}
	next.Revision = p.Revision + 1
	next.History = append(p.History, History{ID: previewID, At: now(), Label: preview.Preview.Label, Impact: "原子提交", Operations: preview.Preview.Operations})
	if err = s.save(next); err != nil {
		return Project{}, err
	}
	delete(s.pending, previewID)
	return clone(s.projects[projectID])
}
func (s *Store) discard(previewID string) {
	if p, ok := s.pending[previewID]; ok {
		for _, file := range p.Copies {
			_ = os.Remove(file)
		}
		delete(s.pending, previewID)
	}
}
func (s *Store) Discard(projectID, previewID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p, ok := s.pending[previewID]; ok && p.Preview.ProjectID != projectID {
		return errors.New("预览不属于当前工程")
	}
	s.discard(previewID)
	return nil
}
func (s *Store) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for previewID := range s.pending {
		s.discard(previewID)
	}
	for _, cancel := range s.running {
		cancel()
	}
}

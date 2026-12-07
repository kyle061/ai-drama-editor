package motion

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type ProjectMeta struct {
	ID          string  `json:"id"`
	Title       string  `json:"title"`
	Width       int     `json:"width"`
	Height      int     `json:"height"`
	FPS         int     `json:"fps"`
	DurationSec float64 `json:"durationSec"`
	Aspect      string  `json:"aspect"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
}

type ProjectsIndex struct {
	ActiveProjectID string        `json:"activeProjectId"`
	Projects        []ProjectMeta `json:"projects"`
}

type AssetRecord struct {
	ID         string          `json:"id"`
	Name       string          `json:"name"`
	StoredName string          `json:"storedName"`
	SHA256     string          `json:"sha256"`
	Mode       string          `json:"mode"`
	Kind       string          `json:"kind"`
	LocalPath  string          `json:"localPath"`
	URL        string          `json:"url"`
	Probe      json.RawMessage `json:"probe,omitempty"`
	AddedAt    string          `json:"addedAt"`
	Missing    bool            `json:"missing,omitempty"`
}

type MepOpCheck struct {
	Op    string `json:"op"`
	Track string `json:"track,omitempty"`
}

type MepValidateRequest struct {
	BaseRevision    int             `json:"baseRevision"`
	CurrentRevision int             `json:"currentRevision"`
	LockedTracks    map[string]bool `json:"lockedTracks,omitempty"`
	Ops             []MepOpCheck    `json:"ops"`
}

type MepValidateResult struct {
	OK       bool   `json:"ok"`
	Code     string `json:"code,omitempty"`
	Conflict bool   `json:"conflict,omitempty"`
	Error    string `json:"error,omitempty"`
}

type ProvenanceEntry struct {
	ID         string         `json:"id"`
	Timestamp  string         `json:"timestamp"`
	ProjectID  string         `json:"projectId"`
	Stage      string         `json:"stage"`
	Summary    string         `json:"summary"`
	DurationMS int64          `json:"durationMs,omitempty"`
	Meta       map[string]any `json:"meta,omitempty"`
}

// Store owns authoritative atomic persistence, asset metadata, MEP lock/version validation,
// and provenance logs for the Motion Studio workspace per PRD Section 4.
type Store struct {
	mu            sync.RWMutex
	baseDir       string
	projectsDir   string
	indexPath     string
	timelinePath  string
	assetsPath    string
	provPath      string
	voiceScans    map[voiceScanKey]voiceScan
	exportQueueMu sync.Mutex
	runningExport string
}

func Open(dataDir string) (*Store, error) {
	base := filepath.Join(dataDir, "motion-workspace")
	projDir := filepath.Join(base, "projects")
	if err := os.MkdirAll(projDir, 0o755); err != nil {
		return nil, err
	}
	store := &Store{
		baseDir:      base,
		projectsDir:  projDir,
		indexPath:    filepath.Join(projDir, "index.json"),
		timelinePath: filepath.Join(base, "timeline.json"),
		assetsPath:   filepath.Join(base, "assets.json"),
		provPath:     filepath.Join(base, "provenance.json"),
		voiceScans:   make(map[voiceScanKey]voiceScan),
	}
	if err := store.recoverPackageImports(); err != nil {
		return nil, err
	}
	return store, nil
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeFileAtomic(dest string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.%d.%s.tmp", dest, os.Getpid(), randomHex(6))
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (s *Store) readIndexLocked() ProjectsIndex {
	var idx ProjectsIndex
	raw, err := os.ReadFile(s.indexPath)
	if err == nil {
		if json.Unmarshal(raw, &idx) == nil && len(idx.Projects) > 0 {
			return idx
		}
	}
	return ProjectsIndex{ActiveProjectID: "proj_default", Projects: []ProjectMeta{}}
}

func (s *Store) ListProjects() ProjectsIndex {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.readIndexLocked()
}

func (s *Store) SaveProjectTimeline(projectID string, rawTimeline json.RawMessage) (ProjectMeta, error) {
	if projectID == "" {
		projectID = "proj_default"
	}
	var header struct {
		Title       string  `json:"title"`
		Width       int     `json:"width"`
		Height      int     `json:"height"`
		FPS         int     `json:"fps"`
		DurationSec float64 `json:"durationSec"`
	}
	if err := json.Unmarshal(rawTimeline, &header); err != nil {
		return ProjectMeta{}, fmt.Errorf("无效的时间线 JSON: %w", err)
	}
	if header.Title == "" {
		return ProjectMeta{}, errors.New("时间线缺少 title 字段")
	}
	if header.Width <= 0 {
		header.Width = 1080
	}
	if header.Height <= 0 {
		header.Height = 1920
	}
	if header.FPS <= 0 {
		header.FPS = 30
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	// Timeline tags hash the persisted bytes, including strings in frame(t) code.
	var formatted bytes.Buffer
	if err := json.Indent(&formatted, bytes.TrimSpace(rawTimeline), "", "  "); err != nil {
		return ProjectMeta{}, err
	}
	formatted.WriteByte('\n')
	pretty := formatted.Bytes()

	projFile := filepath.Join(s.projectsDir, filepath.Base(projectID), "timeline.json")
	if err := writeFileAtomic(projFile, pretty); err != nil {
		return ProjectMeta{}, err
	}

	idx := s.readIndexLocked()
	now := time.Now().UTC().Format(time.RFC3339)
	meta := ProjectMeta{
		ID:          projectID,
		Title:       header.Title,
		Width:       header.Width,
		Height:      header.Height,
		FPS:         header.FPS,
		DurationSec: header.DurationSec,
		Aspect:      fmt.Sprintf("%dx%d", header.Width, header.Height),
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	found := false
	for i := range idx.Projects {
		if idx.Projects[i].ID == projectID {
			meta.CreatedAt = idx.Projects[i].CreatedAt
			idx.Projects[i] = meta
			found = true
			break
		}
	}
	if !found {
		idx.Projects = append([]ProjectMeta{meta}, idx.Projects...)
	}
	if idx.ActiveProjectID == "" || idx.ActiveProjectID == projectID {
		idx.ActiveProjectID = projectID
		if err := writeFileAtomic(s.timelinePath, pretty); err != nil {
			return ProjectMeta{}, err
		}
	}
	idxBytes, err := json.MarshalIndent(idx, "", "  ")
	if err != nil {
		return ProjectMeta{}, err
	}
	if err := writeFileAtomic(s.indexPath, append(idxBytes, '\n')); err != nil {
		return ProjectMeta{}, err
	}
	return meta, nil
}

func (s *Store) SwitchProject(projectID string) (ProjectsIndex, json.RawMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	idx := s.readIndexLocked()
	projFile := filepath.Join(s.projectsDir, filepath.Base(projectID), "timeline.json")
	raw, err := os.ReadFile(projFile)
	if err != nil {
		return idx, nil, fmt.Errorf("未找到目标工程 %s: %w", projectID, err)
	}
	if err := writeFileAtomic(s.timelinePath, raw); err != nil {
		return idx, nil, err
	}
	idx.ActiveProjectID = projectID
	idxBytes, _ := json.MarshalIndent(idx, "", "  ")
	_ = writeFileAtomic(s.indexPath, append(idxBytes, '\n'))
	return idx, json.RawMessage(raw), nil
}

func (s *Store) ListAssets() []AssetRecord {
	s.mu.RLock()
	defer s.mu.RUnlock()
	raw, err := os.ReadFile(s.assetsPath)
	if err != nil {
		return []AssetRecord{}
	}
	var records []AssetRecord
	if json.Unmarshal(raw, &records) != nil {
		return []AssetRecord{}
	}
	for i := range records {
		if records[i].LocalPath != "" {
			info, err := os.Stat(records[i].LocalPath)
			records[i].Missing = err != nil || !info.Mode().IsRegular()
		}
	}
	return records
}

func (s *Store) UpsertAsset(rec AssetRecord) (AssetRecord, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var records []AssetRecord
	if raw, err := os.ReadFile(s.assetsPath); err == nil {
		_ = json.Unmarshal(raw, &records)
	}
	// SHA-256 deduplication for copy assets
	if rec.Mode == "copy" && rec.SHA256 != "" {
		for _, existing := range records {
			if existing.Mode == "copy" && existing.SHA256 == rec.SHA256 {
				if _, err := os.Stat(existing.LocalPath); err == nil {
					return existing, true, nil
				}
			}
		}
	}
	if rec.ID == "" {
		rec.ID = "ast_" + randomHex(4)
	}
	if rec.AddedAt == "" {
		rec.AddedAt = time.Now().UTC().Format(time.RFC3339)
	}
	replaced := false
	for i := range records {
		if records[i].ID == rec.ID {
			records[i] = rec
			replaced = true
			break
		}
	}
	if !replaced {
		records = append([]AssetRecord{rec}, records...)
	}
	data, err := json.MarshalIndent(records, "", "  ")
	if err != nil {
		return rec, false, err
	}
	if err := writeFileAtomic(s.assetsPath, append(data, '\n')); err != nil {
		return rec, false, err
	}
	return rec, false, nil
}

// ValidateMepBatch enforces optimistic revision concurrency and track lock safety in Go.
func ValidateMepBatch(req MepValidateRequest) MepValidateResult {
	if req.BaseRevision != req.CurrentRevision {
		return MepValidateResult{
			OK:       false,
			Code:     "mep_conflict",
			Conflict: true,
			Error:    fmt.Sprintf("版本冲突：批次基于 revision %d，但当前工程已是 revision %d，Go 引擎已拒绝覆盖", req.BaseRevision, req.CurrentRevision),
		}
	}
	if len(req.Ops) == 0 {
		return MepValidateResult{OK: false, Code: "mep_empty", Error: "MEP 批次不包含任何操作"}
	}
	locks := req.LockedTracks
	checkLock := func(track, label string) *MepValidateResult {
		if locks != nil && locks[track] {
			return &MepValidateResult{
				OK:    false,
				Code:  "mep_locked",
				Error: fmt.Sprintf("轨道锁定冲突：%s轨道已锁定，Go 引擎已拒绝「%s」", track, label),
			}
		}
		return nil
	}
	for _, op := range req.Ops {
		switch op.Op {
		case "addClip", "patchClip":
			if r := checkLock("motion", op.Op); r != nil {
				return *r
			}
		case "moveClip", "trimClip", "splitClip", "removeClip":
			tr := op.Track
			if tr == "" {
				tr = "motion"
			}
			if r := checkLock(tr, op.Op); r != nil {
				return *r
			}
		case "addSubtitle", "patchSubtitle", "removeSubtitle":
			if r := checkLock("subtitle", op.Op); r != nil {
				return *r
			}
		case "patchOverlay":
			if r := checkLock("overlay", op.Op); r != nil {
				return *r
			}
		case "cutMeasuredPauses":
			if r := checkLock("media", op.Op); r != nil {
				return *r
			}
		case "setBgm", "addOpeningMusic", "setAudioVolume", "setAudioDucking", "setMixGain":
			if r := checkLock("audio", op.Op); r != nil {
				return *r
			}
		case "roughCut":
			if r := checkLock("motion", "roughCut"); r != nil {
				return *r
			}
			if r := checkLock("subtitle", "roughCut"); r != nil {
				return *r
			}
		case "packTracks":
			if r := checkLock("motion", "packTracks"); r != nil {
				return *r
			}
		}
	}
	return MepValidateResult{OK: true}
}

func (s *Store) AppendProvenance(entry ProvenanceEntry) (ProvenanceEntry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if entry.ID == "" {
		entry.ID = "log_" + randomHex(5)
	}
	if entry.Timestamp == "" {
		entry.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	if entry.ProjectID == "" {
		entry.ProjectID = s.readIndexLocked().ActiveProjectID
	}
	var logs []ProvenanceEntry
	if raw, err := os.ReadFile(s.provPath); err == nil {
		_ = json.Unmarshal(raw, &logs)
	}
	logs = append([]ProvenanceEntry{entry}, logs...)
	if len(logs) > 120 {
		logs = logs[:120]
	}
	data, err := json.MarshalIndent(logs, "", "  ")
	if err != nil {
		return entry, err
	}
	if err := writeFileAtomic(s.provPath, append(data, '\n')); err != nil {
		return entry, err
	}
	return entry, nil
}

func (s *Store) ListProvenance() []ProvenanceEntry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var logs []ProvenanceEntry
	if raw, err := os.ReadFile(s.provPath); err == nil {
		_ = json.Unmarshal(raw, &logs)
	}
	if logs == nil {
		return []ProvenanceEntry{}
	}
	return logs
}

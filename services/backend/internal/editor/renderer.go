package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// RenderRequest is an immutable EDL plus the editor's local asset registry.
// Output directories are derived by Go, never supplied by the caller.
type RenderRequest struct {
	ID      string               `json:"id"`
	EDL     json.RawMessage      `json:"edl"`
	Assets  []Asset              `json:"assets"`
	Article *ArticleExportSource `json:"article,omitempty"`
}

type RenderJob struct {
	ID           string         `json:"id"`
	ProjectID    string         `json:"projectId"`
	State        string         `json:"state"`
	Progress     float64        `json:"progress"`
	Phase        string         `json:"phase"`
	OutputPath   string         `json:"outputPath,omitempty"`
	Error        string         `json:"error,omitempty"`
	Quality      *QualityReport `json:"quality,omitempty"`
	QualityError string         `json:"qualityError,omitempty"`
}

type renderEntry struct {
	job    RenderJob
	digest [32]byte
	cancel context.CancelFunc
	done   chan struct{}
}

// Renderer owns only media jobs, not editable projects. It must not open a
// Store while the desktop still owns project.json and its atomic operations.
type Renderer struct {
	mu        sync.Mutex
	directory string
	jobs      map[string]*renderEntry
	order     []string
	active    map[string]string
	closed    bool
	wg        sync.WaitGroup
	photos    photoSegmentCache
}

var renderIdentifier = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

func NewRenderer(directory string) (*Renderer, error) {
	root, err := filepath.Abs(directory)
	if err != nil {
		return nil, err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return nil, err
	}
	return &Renderer{directory: root, jobs: map[string]*renderEntry{}, active: map[string]string{}}, nil
}

func within(root, file string) bool {
	relative, err := filepath.Rel(root, file)
	return err == nil && relative != "." && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) && !filepath.IsAbs(relative)
}

func (s *Renderer) snapshot(request RenderRequest) (Project, edl.Edl, error) {
	return s.resolveSnapshot(request, true)
}

func (s *Renderer) resolveSnapshot(request RenderRequest, requireVideo bool) (Project, edl.Edl, error) {
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		return Project{}, doc, err
	}
	if !renderIdentifier.MatchString(doc.Project.Id) {
		return Project{}, doc, errors.New("无效的工程标识")
	}
	directory := filepath.Join(s.directory, "projects", doc.Project.Id)
	realDirectory, err := filepath.EvalSymlinks(directory)
	if err != nil || !within(s.directory, realDirectory) || realDirectory != directory {
		return Project{}, doc, errors.New("工程目录缺失或指向外部路径")
	}
	p := Project{ID: doc.Project.Id, Directory: directory, Assets: request.Assets}
	p, err = projectFromEDL(p, doc)
	if err != nil {
		return Project{}, doc, err
	}
	for _, registered := range p.Assets {
		for _, reference := range doc.Assets {
			if registered.ID == reference.Id && (registered.HasAudio != reference.HasAudio || registered.Status != reference.Status) {
				return Project{}, doc, errors.New("素材登记与 EDL 音频或可用状态不一致")
			}
		}
	}
	hasVideo := false
	required := map[string]bool{}
	for _, clip := range p.Clips {
		hasVideo = hasVideo || clip.Track == "video"
		required[clip.AssetID] = true
		if clip.ImportedAudioAssetID != "" {
			required[clip.ImportedAudioAssetID] = true
		}
	}
	if requireVideo && !hasVideo {
		return Project{}, doc, errors.New("时间线上没有视频或图片")
	}
	seen := map[string]bool{}
	for i := range p.Assets {
		a := &p.Assets[i]
		if seen[a.ID] {
			return Project{}, doc, errors.New("素材登记标识重复")
		}
		seen[a.ID] = true
		if !required[a.ID] {
			continue
		}
		file, err := filepath.Abs(a.Path)
		if err != nil {
			return Project{}, doc, errors.New("素材路径无效")
		}
		file, err = filepath.EvalSymlinks(file)
		if err != nil || !within(directory, file) || a.Status != "ready" {
			return Project{}, doc, errors.New("素材缺失或不属于当前工程")
		}
		info, err := os.Stat(file)
		if err != nil || !info.Mode().IsRegular() {
			return Project{}, doc, errors.New("素材不是有效本地文件")
		}
		a.Path = file
	}
	if doc.Render.SubtitleMode != nil && *doc.Render.SubtitleMode == "burn-in" {
		if _, err := subtitleASS(doc); err != nil {
			return Project{}, doc, err
		}
	}
	return p, doc, nil
}

func (s *Renderer) remember(id string, entry *renderEntry) {
	s.jobs[id] = entry
	if entry.cancel == nil {
		s.receipt(id)
	}
}

func (s *Renderer) receipt(id string) {
	// Order by terminal time, so a long-running job finishing now cannot be
	// evicted before the desktop has a chance to observe its result.
	s.order = append(s.order, id)
	if len(s.order) > 128 {
		delete(s.jobs, s.order[0])
		s.order = s.order[1:]
	}
}

func (s *Renderer) Start(request RenderRequest) (RenderJob, error) {
	if !renderIdentifier.MatchString(request.ID) {
		return RenderJob{}, errors.New("无效的导出任务标识")
	}
	// Own every byte before starting a goroutine or validating local paths.
	data, err := json.Marshal(request)
	if err != nil {
		return RenderJob{}, err
	}
	var owned RenderRequest
	if err = json.Unmarshal(data, &owned); err != nil {
		return RenderJob{}, err
	}
	digest := sha256.Sum256(data)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return RenderJob{}, errors.New("导出服务正在关闭")
	}
	if entry := s.jobs[request.ID]; entry != nil {
		// A cancellation may arrive before a delayed submission. Its receipt
		// prevents that submission from ever starting FFmpeg.
		if entry.digest != digest && entry.digest != [32]byte{} {
			return RenderJob{}, errors.New("导出任务标识已用于不同快照")
		}
		return entry.job, nil
	}
	var p Project
	var doc edl.Edl
	if owned.Article != nil {
		p, doc, err = s.articleSnapshot(owned)
	} else {
		p, doc, err = s.snapshot(owned)
	}
	if err != nil {
		return RenderJob{}, err
	}
	if s.active[p.ID] != "" {
		return RenderJob{}, errors.New("当前工程已有导出任务")
	}
	ctx, cancel := context.WithCancel(context.Background())
	entry := &renderEntry{job: RenderJob{ID: request.ID, ProjectID: p.ID, State: "running", Phase: "校验 EDL 与素材"}, digest: digest, cancel: cancel, done: make(chan struct{})}
	s.remember(request.ID, entry)
	s.active[p.ID] = request.ID
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		progress := func(progress float64, phase string) {
			s.mu.Lock()
			defer s.mu.Unlock()
			entry.job.Progress, entry.job.Phase = progress, phase
		}
		var err error
		var output, qualityError string
		var quality *QualityReport
		encoded := false
		photos := photoRenderSession{cache: &s.photos, checkedArticle: owned.Article != nil}
		if owned.Article == nil {
			output, err = renderDocument(ctx, p, doc, progress, &photos)
		} else {
			output, err = renderArticle(ctx, p, doc, progress, &photos)
			if err == nil && ctx.Err() == nil {
				encoded = true
				progress(94, "检查已编码成片")
				check, stop := context.WithTimeout(ctx, 120*time.Second)
				report, inspectErr := InspectRenderedMP4(check, output, ExportQualitySpec{
					DurationMS: duration(p), Width: int(doc.Project.Resolution.Width),
					Height: int(doc.Project.Resolution.Height),
					FPS:    float64(doc.Project.FrameRate.Numerator) / float64(doc.Project.FrameRate.Denominator),
				})
				stop()
				if inspectErr == nil {
					report.JobID = owned.ID
					quality = &report
				} else if ctx.Err() != nil {
					qualityError = "成片已保存，检查已取消"
				} else {
					qualityError = "成片已保存，检查未完成：" + inspectErr.Error()
				}
			}
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		defer cancel()
		if ctx.Err() != nil && !encoded {
			if output != "" {
				os.Remove(output)
				os.Remove(strings.TrimSuffix(output, ".mp4") + ".srt")
			}
			entry.job.State, entry.job.Phase, entry.job.Error = "cancelled", "导出已取消", "已取消媒体任务"
		} else if err != nil {
			entry.job.State, entry.job.Phase, entry.job.Error = "failed", "导出失败", err.Error()
		} else {
			phase := "导出完成"
			if photos.reused+photos.drawn > 0 {
				phase += " · " + photos.summary()
			}
			entry.job.State, entry.job.Phase, entry.job.Progress, entry.job.OutputPath = "completed", phase, 100, output
			entry.job.Quality, entry.job.QualityError = quality, qualityError
		}
		entry.cancel = nil
		s.receipt(entry.job.ID)
		delete(s.active, p.ID)
		close(entry.done)
	}()
	return entry.job, nil
}

func (s *Renderer) Get(id string) (RenderJob, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if entry := s.jobs[id]; entry != nil {
		return entry.job, nil
	}
	return RenderJob{}, errors.New("导出任务不存在")
}

// Cancel waits until FFmpeg exits and all incomplete output is removed. If
// completion won the race, its completed receipt and deliverable are retained.
func (s *Renderer) Cancel(ctx context.Context, id string) (RenderJob, error) {
	if !renderIdentifier.MatchString(id) {
		return RenderJob{}, errors.New("无效的导出任务标识")
	}
	s.mu.Lock()
	entry := s.jobs[id]
	if entry == nil {
		entry = &renderEntry{job: RenderJob{ID: id, State: "cancelled", Phase: "导出已取消"}, done: make(chan struct{})}
		close(entry.done)
		s.remember(id, entry)
	}
	if entry.cancel != nil {
		entry.cancel()
	}
	s.mu.Unlock()
	select {
	case <-entry.done:
		s.mu.Lock()
		defer s.mu.Unlock()
		return entry.job, nil
	case <-ctx.Done():
		return RenderJob{}, ctx.Err()
	}
}

func (s *Renderer) Close() {
	s.mu.Lock()
	s.closed = true
	for _, entry := range s.jobs {
		if entry.cancel != nil {
			entry.cancel()
		}
	}
	s.mu.Unlock()
	s.wg.Wait()
}

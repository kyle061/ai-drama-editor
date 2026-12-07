package motion

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

var exportProjectID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
var exportTimelineTag = regexp.MustCompile(`^"[a-f0-9]{64}"$`)
var exportDigest = regexp.MustCompile(`^[a-f0-9]{64}$`)

type ExportTarget struct {
	ProjectID   string `json:"projectId"`
	TimelineTag string `json:"timelineTag"`
}

type ExportQueueJob struct {
	ID         string       `json:"id"`
	Title      string       `json:"title"`
	Target     ExportTarget `json:"target"`
	Resolution string       `json:"resolution"`
	FPS        int          `json:"fps"`
	LufsTarget float64      `json:"lufsTarget"`
	QueuedAt   int64        `json:"queuedAt"`
	Status     string       `json:"status"`
	Error      string       `json:"error,omitempty"`
	File       string       `json:"file,omitempty"`
	SHA256     string       `json:"sha256,omitempty"`
}

type ExportQueueRequest struct {
	Action     string       `json:"action"`
	ID         string       `json:"id,omitempty"`
	Title      string       `json:"title,omitempty"`
	Target     ExportTarget `json:"target,omitempty"`
	Resolution string       `json:"resolution,omitempty"`
	FPS        int          `json:"fps,omitempty"`
	LufsTarget float64      `json:"lufsTarget,omitempty"`
	Status     string       `json:"status,omitempty"`
	Error      string       `json:"error,omitempty"`
	File       string       `json:"file,omitempty"`
	SHA256     string       `json:"sha256,omitempty"`
}

type ExportQueueResult struct {
	Jobs []ExportQueueJob `json:"jobs"`
	Job  *ExportQueueJob  `json:"job,omitempty"`
}

func validExportFile(name string) bool {
	return filepath.IsLocal(name) && filepath.Base(name) == name &&
		!strings.ContainsAny(name, "\\/:") && strings.HasPrefix(name, "ClipForge-") && strings.HasSuffix(name, ".mp4")
}

func (s *Store) readExportQueueLocked() ([]ExportQueueJob, error) {
	file := filepath.Join(s.baseDir, "export-queue.json")
	data, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return []ExportQueueJob{}, nil
	}
	if err != nil {
		return nil, err
	}
	var jobs []ExportQueueJob
	if err := json.Unmarshal(data, &jobs); err != nil {
		return nil, err
	}
	recovered := false
	for i := range jobs {
		job := &jobs[i]
		if job.Status != "running" || job.ID == s.runningExport {
			continue
		}
		recovered = true
		if s.publishedExportMatches(*job) {
			job.Status = "done"
		} else {
			job.Status = "failed"
			job.Error = "应用关闭时导出中断，可重试此版本。"
			job.File, job.SHA256 = "", ""
		}
	}
	if recovered {
		if err := saveExportQueue(file, jobs); err != nil {
			return nil, err
		}
	}
	return jobs, nil
}

func (s *Store) publishedExportMatches(job ExportQueueJob) bool {
	if !exportProjectID.MatchString(job.Target.ProjectID) || !validExportFile(job.File) || !exportDigest.MatchString(job.SHA256) {
		return false
	}
	name := filepath.Join(s.projectsDir, job.Target.ProjectID, "exports", job.File)
	if info, err := os.Lstat(name); err != nil || !info.Mode().IsRegular() {
		return false
	}
	file, err := os.Open(name)
	if err != nil {
		return false
	}
	defer file.Close()
	hash := sha256.New()
	_, err = io.Copy(hash, file)
	return err == nil && hex.EncodeToString(hash.Sum(nil)) == job.SHA256
}

func saveExportQueue(path string, jobs []ExportQueueJob) error {
	data, err := json.MarshalIndent(jobs, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, append(data, '\n'))
}

func (s *Store) ChangeExportQueue(input ExportQueueRequest) (ExportQueueResult, error) {
	s.exportQueueMu.Lock()
	defer s.exportQueueMu.Unlock()
	jobs, err := s.readExportQueueLocked()
	if err != nil {
		return ExportQueueResult{}, err
	}
	result := ExportQueueResult{Jobs: jobs}
	if input.Action == "list" {
		return result, nil
	}
	if input.Action == "add" {
		if !exportProjectID.MatchString(input.Target.ProjectID) || !exportTimelineTag.MatchString(input.Target.TimelineTag) ||
			strings.TrimSpace(input.Title) == "" || len(input.Title) > 2048 ||
			(input.Resolution != "720p" && input.Resolution != "1080p" && input.Resolution != "4k") ||
			(input.FPS != 24 && input.FPS != 30 && input.FPS != 60) || input.LufsTarget < -30 || input.LufsTarget > -6 {
			return ExportQueueResult{}, errors.New("批量导出设置无效")
		}
		if len(jobs) >= 100 {
			oldest := slices.IndexFunc(jobs, func(job ExportQueueJob) bool {
				return job.Status != "queued" && job.Status != "running"
			})
			if oldest < 0 {
				return ExportQueueResult{}, errors.New("导出队列已满")
			}
			jobs = slices.Delete(jobs, oldest, oldest+1)
		}
		jobs = append(jobs, ExportQueueJob{
			ID: "job_" + randomHex(16), Title: input.Title, Target: input.Target, Status: "queued",
			Resolution: input.Resolution, FPS: input.FPS, LufsTarget: input.LufsTarget, QueuedAt: time.Now().UnixMilli(),
		})
		result.Jobs = jobs
		result.Job = &jobs[len(jobs)-1]
	} else {
		index := slices.IndexFunc(jobs, func(job ExportQueueJob) bool { return job.ID == input.ID })
		if index < 0 {
			return ExportQueueResult{}, errors.New("找不到导出任务")
		}
		job := &jobs[index]
		switch input.Action {
		case "start":
			if job.Status != "queued" || s.runningExport != "" {
				return ExportQueueResult{}, errors.New("导出任务不可启动，请刷新队列")
			}
			job.Status = "running"
		case "publish":
			if s.runningExport != job.ID || !validExportFile(input.File) || !exportDigest.MatchString(input.SHA256) {
				return ExportQueueResult{}, errors.New("成片发布记录无效")
			}
			job.File, job.SHA256 = input.File, input.SHA256
		case "finish":
			if s.runningExport != job.ID ||
				(input.Status != "done" && input.Status != "failed" && input.Status != "canceled") ||
				(input.Status == "done" && job.File == "") {
				return ExportQueueResult{}, errors.New("成片结束状态无效")
			}
			job.Status, job.Error = input.Status, input.Error
			if job.Status != "done" {
				job.File, job.SHA256 = "", ""
			}
			// Release on a write failure as well. The next read will recover
			// the running entry against its published file, if any.
			s.runningExport = ""
		case "cancel":
			if job.Status != "queued" {
				return ExportQueueResult{}, errors.New("任务已离开队列")
			}
			job.Status = "canceled"
		case "retry":
			if job.Status != "failed" && job.Status != "canceled" {
				return ExportQueueResult{}, errors.New("当前状态无法重试")
			}
			job.Status, job.Error = "queued", ""
		default:
			return ExportQueueResult{}, errors.New("无效的导出队列操作")
		}
		result.Job = job
	}
	if err := saveExportQueue(filepath.Join(s.baseDir, "export-queue.json"), result.Jobs); err != nil {
		return ExportQueueResult{}, err
	}
	if input.Action == "start" {
		s.runningExport = input.ID
	}
	return result, nil
}

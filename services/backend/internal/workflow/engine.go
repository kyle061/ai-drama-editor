package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type execution struct {
	cancel context.CancelFunc
	done   chan struct{}
}
type Engine struct {
	mu        sync.Mutex
	directory string
	templates map[string]Definition
	tasks     map[string]Task
	active    map[string]*execution
	closed    bool
	fault     error
	runner    Runner
	write     func(string, []byte) error
	tools     map[string]Tool
	bridge    *bridge
	bundling  chan struct{}
}

func atomicWrite(file string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(file), ".workflow-*.tmp")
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
func templateKey(id string, version int) string { return fmt.Sprintf("%s-v%d", id, version) }
func Open(directory string) (*Engine, error) {
	absolute, err := filepath.Abs(directory)
	if err != nil {
		return nil, err
	}
	// Resolve the workspace root once, matching the existing detached renderer.
	if err = os.MkdirAll(absolute, 0700); err != nil {
		return nil, err
	}
	absolute, err = filepath.EvalSymlinks(absolute)
	if err != nil {
		return nil, err
	}
	e := &Engine{directory: absolute, templates: map[string]Definition{}, tasks: map[string]Task{}, active: map[string]*execution{}, write: atomicWrite, bundling: make(chan struct{}, 1)}
	e.tools, err = toolRegistry()
	if err != nil {
		return nil, err
	}
	e.runner = e.local
	for _, kind := range []string{"templates", "tasks"} {
		dir := filepath.Join(absolute, "production", kind)
		if err = os.MkdirAll(dir, 0700); err != nil {
			return nil, err
		}
		real, err := filepath.EvalSymlinks(dir)
		if err != nil || real != dir {
			return nil, errors.New("工作流目录不能是符号链接")
		}
		files, err := filepath.Glob(filepath.Join(dir, "*.json"))
		if err != nil {
			return nil, err
		}
		for _, file := range files {
			info, err := os.Lstat(file)
			if err != nil || !info.Mode().IsRegular() || info.Size() > 16<<20 {
				return nil, errors.New("工作流记录不可读或过大")
			}
			data, err := os.ReadFile(file)
			if err != nil {
				return nil, err
			}
			if kind == "templates" {
				var d Definition
				if err = json.Unmarshal(data, &d); err != nil {
					return nil, err
				}
				if err = validate(d); err != nil {
					return nil, err
				}
				key := templateKey(d.ID, d.Version)
				if filepath.Base(file) != key+".json" {
					return nil, errors.New("工作流模板身份不一致")
				}
				e.templates[key] = d
			} else {
				var t Task
				if err = json.Unmarshal(data, &t); err != nil {
					return nil, err
				}
				if t.FormatVersion != 1 || !identifier.MatchString(t.ID) || !identifier.MatchString(t.ProjectID) || !identifier.MatchString(t.RequestID) || t.Revision < 1 || !validState(t.State) || t.RetryCount < 0 || t.RetryCount > 3 || filepath.Base(file) != t.ID+".json" || t.ProjectID != t.Input.ProjectID || t.OperatorID != "local-operator" || len(t.Steps) != len(t.Workflow.Nodes) || len(t.Input.ProjectSHA256) != 64 {
					return nil, errors.New("工作流任务格式无效")
				}
				if err = validate(t.Workflow); err != nil {
					return nil, err
				}
				article := validArticleProduction(t.Workflow, t.Input.Agent)
				if (t.Workflow.ID == articleProductionID || t.Input.Agent != nil && t.Input.Agent.Production != nil) && (!article || t.Input.Editor != nil) {
					return nil, errors.New("文章生产会话格式无效")
				}
				if s := t.Input.Agent; s != nil {
					if !validScriptSource(s) {
						return nil, errors.New("脚本来源记录与配音正文不一致")
					}
					if s.VoiceSource != nil && !validVoiceSource(s) {
						return nil, errors.New("配音转写来源无效")
					}
					if !identifier.MatchString(s.ID) || !identifier.MatchString(s.ProviderID) || (s.Mode != "assistant" && s.Mode != "copilot" && s.Mode != "auto") || len(s.Article) == 0 || utf8.RuneCountInString(s.Article) > 50000 || utf8.RuneCountInString(s.Goal) > 2000 || s.TargetSeconds < 10 || s.TargetSeconds > 300 {
						return nil, errors.New("Agent 会话格式无效")
					}
				}
				if t.Input.Editor != nil && !validEditorSession(t.Input.Editor) {
					return nil, errors.New("已保存的剪辑任务输入无效")
				}
				for i, s := range t.Steps {
					if t.Workflow.Nodes[i].ToolID == "transcribe_audio" && !article && !validVoiceSource(t.Input.Agent) && !validEditorTranscription(t.Input.Editor) {
						return nil, errors.New("转写会话缺少配音来源")
					}
					if t.Workflow.Nodes[i].ToolID == "generate_voice" && !article && (t.Input.Agent == nil || !validVoiceSession(t.Input.Agent)) {
						return nil, errors.New("配音会话格式无效")
					}
					if t.Workflow.Nodes[i].ToolID == "generate_image" && !validImageSession(t.Input.Agent) {
						return nil, errors.New("图像生成会话格式无效")
					}
					if t.Workflow.Nodes[i].Kind == "tool" && t.Input.Agent == nil && t.Input.Editor == nil {
						return nil, errors.New("工具任务缺少 Agent 会话")
					}
					if s.NodeID != t.Workflow.Nodes[i].ID || !validState(s.State) || s.State == Queued || s.State == Succeeded && !json.Valid(s.Output) || s.State == Waiting && t.Workflow.Nodes[i].Kind != "approval" {
						return nil, errors.New("工作流步骤身份不一致")
					}
				}
				e.tasks[t.ID] = t
				if t.State == Running || t.State == Queued {
					t.State = Paused
					t.Error = "应用曾中断，已保留完成节点；请检查后恢复"
					for i := range t.Steps {
						if t.Steps[i].State == Running {
							t.Steps[i].RequiresRetry = t.Workflow.Nodes[i].Kind == "tool"
							interrupt(&t.Steps[i], Paused, t.Error)
						}
					}
					logEvent(&t, "", t.Error)
					if err = e.save(t); err != nil {
						return nil, err
					}
				}
			}
		}
	}
	// New capabilities ship in a compatible production release before defaults
	// are enabled. transcribe_audio first shipped in 9bbc94a.
	for _, d := range []Definition{defaultDefinition(), articleDefinition(), qualityDefinition(), voiceDefinition(), scenesDefinition(), publicationDefinition(), imageDefinition(), transcriptionDefinition()} {
		if _, exists := e.templates[templateKey(d.ID, d.Version)]; !exists {
			if _, err = e.SaveTemplate(d); err != nil {
				return nil, err
			}
		}
	}
	return e, nil
}
func logEvent(t *Task, node, message string) {
	sequence := 1
	if len(t.Logs) > 0 {
		sequence = t.Logs[len(t.Logs)-1].Sequence + 1
	}
	t.Logs = append(t.Logs, Event{sequence, now(), node, message})
	if len(t.Logs) > 1000 {
		t.Logs = t.Logs[len(t.Logs)-1000:]
	}
}
func interrupt(s *Step, state State, message string) {
	s.State = state
	s.Error = message
	if len(s.Attempts) > 0 {
		a := &s.Attempts[len(s.Attempts)-1]
		a.FinishedAt = now()
		a.Error = message
	}
}

// save publishes only after durable replacement; a write failure stops new
// execution, and cannot leave an unrecorded side effect running in the queue.
func (e *Engine) save(t Task) error {
	t.Revision++
	t.UpdatedAt = now()
	data, err := json.Marshal(t)
	if err != nil {
		return err
	}
	if err = e.write(filepath.Join(e.directory, "production", "tasks", t.ID+".json"), data); err != nil {
		e.fault = problem("workflow_storage", "工作流保存失败，执行已停止；请检查磁盘后重启应用")
		return e.fault
	}
	e.tasks[t.ID] = copyValue(t)
	return nil
}
func (e *Engine) available() error {
	if e.closed {
		return problem("workflow_closed", "工作流服务已关闭")
	}
	return e.fault
}
func (e *Engine) SaveTemplate(d Definition) (Definition, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.available(); err != nil {
		return Definition{}, err
	}
	if d.ID == articleProductionID {
		return Definition{}, problem("workflow_input", "内置文章生产流程不支持修改")
	}
	if d.ID == "" {
		d.ID = newID("wf_")
		d.Version = 1
	}
	if err := validate(d); err != nil {
		return Definition{}, err
	}
	key := templateKey(d.ID, d.Version)
	if existing, ok := e.templates[key]; ok {
		a, _ := json.Marshal(existing)
		b, _ := json.Marshal(d)
		if string(a) == string(b) {
			return copyValue(existing), nil
		}
		return Definition{}, problem("workflow_conflict", "模板版本已存在；请保存为新版本")
	}
	latest := 0
	for _, v := range e.templates {
		if v.ID == d.ID && v.Version > latest {
			latest = v.Version
		}
	}
	if d.Version != latest+1 {
		return Definition{}, problem("workflow_conflict", "模板版本必须连续递增")
	}
	data, err := json.MarshalIndent(d, "", "  ")
	if err != nil {
		return Definition{}, err
	}
	if err = e.write(filepath.Join(e.directory, "production", "templates", key+".json"), data); err != nil {
		return Definition{}, problem("workflow_storage", "模板保存失败")
	}
	e.templates[key] = copyValue(d)
	return copyValue(d), nil
}
func (e *Engine) Snapshot(projectID string) (Overview, error) {
	e.mu.Lock()
	if err := e.available(); err != nil {
		e.mu.Unlock()
		return Overview{}, err
	}
	result := Overview{Templates: []Definition{}, Tasks: []Task{}}
	if articleProductionEnabled() {
		result.Templates = append(result.Templates, articleMatchingDefinition(), articleDeliveryDefinition(), articleProductionDefinition())
	}
	for _, d := range e.templates {
		result.Templates = append(result.Templates, copyValue(d))
	}
	hasArticle := false
	for _, t := range e.tasks {
		if projectID == "" || t.ProjectID == projectID {
			result.Tasks = append(result.Tasks, copyValue(t))
			hasArticle = hasArticle || t.Workflow.ID == articleProductionID
		}
	}
	e.mu.Unlock()
	if projectID != "" && hasArticle {
		if p, _, err := readProject(e.directory, projectID); err == nil {
			if source, history := editor.CurrentArticleAssembly(p); history != nil {
				result.CurrentArticle = &CurrentArticle{ArticleExportSource: source, ProjectRevision: p.Revision}
			}
		}
	}
	sort.Slice(result.Templates, func(i, j int) bool {
		a, b := result.Templates[i], result.Templates[j]
		if a.ID == b.ID {
			return a.Version > b.Version
		}
		return a.Name < b.Name
	})
	sort.Slice(result.Tasks, func(i, j int) bool { return result.Tasks[i].CreatedAt > result.Tasks[j].CreatedAt })
	if len(result.Tasks) > 200 {
		result.Tasks = result.Tasks[:200]
	}
	return result, nil
}
func (e *Engine) Get(id string) (Task, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.available(); err != nil {
		return Task{}, err
	}
	t, ok := e.tasks[id]
	if !ok {
		return Task{}, problem("workflow_missing", "任务不存在")
	}
	return copyValue(t), nil
}
func (e *Engine) Create(req CreateRequest) (Task, error) {
	return e.create(req, nil)
}
func (e *Engine) create(req CreateRequest, session *AgentSession) (Task, error) {
	return e.createAtBaseline(req, session, "")
}
func (e *Engine) createAtBaseline(req CreateRequest, session *AgentSession, expectedSHA string) (Task, error) {
	return e.createConfigured(req, session, expectedSHA, nil, nil)
}
func (e *Engine) createConfigured(req CreateRequest, session *AgentSession, expectedSHA string, editSession *EditorSession, definition *Definition) (Task, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err := e.available(); err != nil {
		return Task{}, err
	}
	if !identifier.MatchString(req.RequestID) {
		return Task{}, problem("workflow_input", "请求 ID 无效")
	}
	hash := sha256.Sum256([]byte(req.RequestID))
	id := "task_" + hex.EncodeToString(hash[:16])
	if t, ok := e.tasks[id]; ok {
		if session != nil && t.Input.Agent != nil {
			session.ID = t.Input.Agent.ID
		}
		a, _ := json.Marshal(session)
		previous := t.Input.Agent
		if previous != nil && previous.Production != nil {
			previous = copyValue(previous)
			previous.Production.Overrides = nil
		}
		b, _ := json.Marshal(previous)
		if string(a) != string(b) || t.RequestID != req.RequestID || t.ProjectID != req.ProjectID || t.Workflow.ID != req.WorkflowID || t.Workflow.Version != req.Version {
			return Task{}, problem("workflow_conflict", "同一请求 ID 不能用于不同任务")
		}
		a, _ = json.Marshal(editSession)
		b, _ = json.Marshal(t.Input.Editor)
		if string(a) != string(b) {
			return Task{}, problem("workflow_conflict", "同一请求ID不能用于不同剪辑目标")
		}
		return copyValue(t), nil
	}
	if len(e.tasks) >= 1000 {
		return Task{}, problem("workflow_limit", "工作流任务已达 1000 条，请先归档工作区")
	}
	d, ok := e.templates[templateKey(req.WorkflowID, req.Version)]
	if definition != nil {
		d, ok = *definition, true
		if err := validate(d); err != nil {
			return Task{}, err
		}
	}
	if !ok {
		return Task{}, problem("workflow_input", "模板版本不存在")
	}
	_, input, err := readProject(e.directory, req.ProjectID)
	if err != nil {
		return Task{}, err
	}
	if expectedSHA != "" && input.ProjectSHA256 != expectedSHA {
		return Task{}, problem("workflow_stale", "工程已变化，请重新审核脚本后生成配音")
	}
	input.Editor = editSession
	article := validArticleProduction(d, session)
	if (d.ID == articleProductionID || session != nil && session.Production != nil) && (!article || editSession != nil) {
		return Task{}, problem("workflow_input", "文章生产会话格式无效")
	}
	autoDeliver := article && session.Production.AutoDeliver
	if autoDeliver && e.articleProjectBusy(req.ProjectID, id) {
		return Task{}, problem("workflow_conflict", "当前工程已有文章成片任务在运行")
	}
	toolCount := 0
	for _, n := range d.Nodes {
		if n.ToolID == "transcribe_audio" && !article && !validVoiceSource(session) && !validEditorTranscription(editSession) {
			return Task{}, problem("workflow_input", "请从已审核并导入的配音创建转写任务")
		}
		if n.ToolID == "generate_voice" && !article && (session == nil || !validVoiceSession(session)) {
			return Task{}, problem("workflow_input", "配音需提供不超过3000字正文、有效音色ID和0.25～4倍语速")
		}
		if n.ToolID == "generate_image" && !validImageSession(session) {
			return Task{}, problem("workflow_input", "图像生成需Copilot/Auto模式及描述与要求合计不超过8000字")
		}
		if n.Kind == "inspect_export" {
			input.InspectExport = true
		}
		if n.Kind == "detect_scenes" {
			input.DetectScenes = true
		}
		if n.Kind == "tool" {
			toolCount++
		}
		if n.Kind == "tool" && session == nil && editSession == nil {
			return Task{}, problem("workflow_input", "Agent 模板需要文章、目标与模型授权")
		}
	}
	if session != nil && toolCount == 0 {
		return Task{}, problem("workflow_input", "请选择包含 Agent 工具的工作流模板")
	}
	if session != nil {
		session.ID = newID("agent_")
		input.Agent = session
	}
	t := Task{FormatVersion: 1, ID: id, OperatorID: "local-operator", RequestID: req.RequestID, ProjectID: req.ProjectID, Workflow: copyValue(d), Input: input, State: Pending, CreatedAt: now(), Steps: []Step{}, Logs: []Event{}, Approvals: []Approval{}}
	for _, n := range d.Nodes {
		t.Steps = append(t.Steps, Step{NodeID: n.ID, State: Pending, Input: map[string]json.RawMessage{}, Attempts: []Attempt{}})
	}
	if autoDeliver {
		t.State = Queued
		logEvent(&t, "", "文章成片任务已保存并排队")
	} else if session == nil {
		logEvent(&t, "", "任务已保存，等待开始；本地检查不调用模型")
	} else {
		logEvent(&t, "", "Agent 会话已保存，等待开始；模型请求只通过已授权 Gateway")
	}
	if err = e.save(t); err != nil {
		return Task{}, err
	}
	if autoDeliver {
		if err = e.kick(); err != nil {
			return Task{}, err
		}
	}
	return copyValue(e.tasks[id]), nil
}
func (e *Engine) Control(id string, control Control) (Task, error) {
	e.mu.Lock()
	if err := e.available(); err != nil {
		e.mu.Unlock()
		return Task{}, err
	}
	t, ok := e.tasks[id]
	if !ok {
		e.mu.Unlock()
		return Task{}, problem("workflow_missing", "任务不存在")
	}
	if t.Revision != control.Revision {
		e.mu.Unlock()
		return Task{}, problem("workflow_conflict", "任务状态已变化，请刷新后再操作")
	}
	t = copyValue(t)
	if control.PublishCopy != nil && control.Action != "approve" {
		e.mu.Unlock()
		return Task{}, problem("workflow_input", "校对文案只能随审核批准保存")
	}
	if control.ProviderModel != "" && (control.Action != "retry" || control.ProviderID == "" || t.Input.Editor == nil || strings.TrimSpace(control.ProviderModel) == "" || len(control.ProviderModel) > 200) {
		e.mu.Unlock()
		return Task{}, problem("workflow_input", "模型快照只能随剪辑任务人工重试更新")
	}
	invalid := func() (Task, error) {
		e.mu.Unlock()
		return Task{}, problem("workflow_state", "当前状态不允许此操作")
	}
	if t.Input.Agent != nil && t.Input.Agent.Production != nil && t.Input.Agent.Production.AutoDeliver &&
		(control.Action == "start" || control.Action == "resume" || control.Action == "retry") &&
		e.articleProjectBusy(t.ProjectID, id) {
		e.mu.Unlock()
		return Task{}, problem("workflow_conflict", "当前工程已有文章成片任务在运行")
	}
	active := e.active[id]
	switch control.Action {
	case "start":
		if t.State != Pending {
			return invalid()
		}
		t.State = Queued
	case "resume":
		if t.State != Paused || active != nil {
			return invalid()
		}
		for _, s := range t.Steps {
			if s.RequiresRetry {
				e.mu.Unlock()
				return Task{}, problem("workflow_state", "模型调用曾中断，请检查回执并明确选择重试或取消")
			}
		}
		t.State = Queued
		t.Error = ""
		for i := range t.Steps {
			if t.Steps[i].State == Paused {
				t.Steps[i].State = Pending
				t.Steps[i].Error = ""
			}
		}
	case "retry":
		retryable := t.State == Failed
		for _, s := range t.Steps {
			retryable = retryable || t.State == Paused && s.RequiresRetry
		}
		if !retryable || active != nil || t.RetryCount >= 3 {
			return invalid()
		}
		if control.ProviderID != "" {
			if (t.Input.Agent == nil && t.Input.Editor == nil) || !identifier.MatchString(control.ProviderID) {
				return invalid()
			}
			if t.Input.Editor != nil {
				asrFailed := false
				for i, step := range t.Steps {
					if t.Workflow.Nodes[i].ToolID == "transcribe_audio" && step.State != Succeeded && (step.State == Paused || step.State == Failed) {
						asrFailed = true
					}
				}
				if asrFailed && validEditorTranscription(t.Input.Editor) {
					if control.ProviderModel == "" {
						return invalid()
					}
					if t.Input.Editor.Transcription.Overrides == nil {
						t.Input.Editor.Transcription.Overrides = map[string]EditorModel{}
					}
					for i, step := range t.Steps {
						n := t.Workflow.Nodes[i]
						if n.ToolID == "transcribe_audio" && step.State != Succeeded {
							t.Input.Editor.Transcription.Overrides[n.ID] = EditorModel{control.ProviderID, control.ProviderModel}
						}
					}
				} else {
					t.Input.Editor.ProviderID = control.ProviderID
					if control.ProviderModel != "" {
						t.Input.Editor.ProviderModel = control.ProviderModel
					}
				}
			} else if t.Input.Agent.Production != nil {
				updated := false
				for i, step := range t.Steps {
					node := t.Workflow.Nodes[i]
					if node.Kind == "tool" && (step.State == Failed || step.RequiresRetry) {
						if t.Input.Agent.Production.Overrides == nil {
							t.Input.Agent.Production.Overrides = map[string]string{}
						}
						t.Input.Agent.Production.Overrides[node.ID] = control.ProviderID
						updated = true
					}
				}
				if !updated {
					return invalid()
				}
			} else {
				t.Input.Agent.ProviderID = control.ProviderID
			}
			logEvent(&t, "", "操作者选择模型服务："+control.ProviderID+"；已完成节点保留")
		}
		t.RetryCount++
		t.State = Queued
		t.Error = ""
		for i := range t.Steps {
			if t.Steps[i].State == Failed || t.Steps[i].State == Paused {
				t.Steps[i].State = Pending
				t.Steps[i].Error = ""
				t.Steps[i].RequiresRetry = false
			}
		}
	case "pause":
		if t.State != Running && t.State != Queued && t.State != Waiting {
			return invalid()
		}
		t.State = Paused
	case "cancel":
		if t.State == Succeeded || t.State == Cancelled {
			return invalid()
		}
		t.State = Cancelled
		for i := range t.Steps {
			if t.Steps[i].State == Pending || t.Steps[i].State == Waiting || t.Steps[i].State == Paused {
				t.Steps[i].State = Cancelled
			}
		}
	case "approve", "reject":
		if t.State != Waiting {
			return invalid()
		}
		if _, err := e.checkInput(t.Input); err != nil {
			e.mu.Unlock()
			return Task{}, err
		}
		found := false
		for i, n := range t.Workflow.Nodes {
			if n.ID == control.NodeID && n.Kind == "approval" && t.Steps[i].State == Waiting {
				found = true
				if control.Action == "approve" {
					if err := e.acceptValidatedStep(&t, i, t.OperatorID, control.PublishCopy); err != nil {
						e.mu.Unlock()
						return Task{}, err
					}
					t.State = Queued
				} else {
					t.Approvals = append(t.Approvals, Approval{n.ID, "reject", now(), t.OperatorID})
					t.Steps[i].State = Cancelled
					t.State = Cancelled
					for j := range t.Steps {
						if t.Steps[j].State == Pending || t.Steps[j].State == Waiting {
							t.Steps[j].State = Cancelled
						}
					}
				}
				break
			}
		}
		if !found {
			return invalid()
		}
	default:
		return invalid()
	}
	labels := map[string]string{"start": "已加入执行队列", "resume": "操作者恢复任务", "retry": "操作者重试失败节点，已完成结果保留", "pause": "操作者暂停任务", "cancel": "操作者取消任务", "approve": "操作者批准检查结果", "reject": "操作者拒绝检查结果"}
	logEvent(&t, control.NodeID, labels[control.Action])
	if err := e.save(t); err != nil {
		e.mu.Unlock()
		return Task{}, err
	}
	if (control.Action == "pause" || control.Action == "cancel") && active != nil {
		active.cancel()
		e.mu.Unlock()
		<-active.done
		return e.Get(id)
	}
	err := e.kick()
	result := copyValue(e.tasks[id])
	e.mu.Unlock()
	return result, err
}

// kick runs only with mu held. Queue admission is saved before any execution.
func (e *Engine) kick() error {
	if e.closed || e.fault != nil {
		return e.fault
	}
	queued := []Task{}
	for _, t := range e.tasks {
		if t.State == Queued && e.active[t.ID] == nil {
			queued = append(queued, t)
		}
	}
	sort.Slice(queued, func(i, j int) bool { return queued[i].CreatedAt < queued[j].CreatedAt })
	for _, t := range queued {
		if len(e.active) >= 2 {
			break
		}
		t.State = Running
		logEvent(&t, "", "开始执行工作流")
		if err := e.save(t); err != nil {
			return err
		}
		ctx, cancel := context.WithCancel(context.Background())
		x := &execution{cancel, make(chan struct{})}
		e.active[t.ID] = x
		go e.run(ctx, t.ID, x)
	}
	return nil
}

const automaticWorkflowOperator = "auto-workflow"

func (e *Engine) acceptValidatedStep(t *Task, index int, operator string, copy *PublishCopy) error {
	review, err := e.reviewedPublication(*t, index, copy)
	if err != nil {
		return err
	}
	step := &t.Steps[index]
	output := map[string]any{"approved": true, "projectSha256": t.Input.ProjectSHA256, "checks": step.Input}
	for key, value := range review {
		output[key] = value
	}
	step.Output, _ = json.Marshal(output)
	step.State = Succeeded
	t.Approvals = append(t.Approvals, Approval{step.NodeID, "approve", now(), operator})
	return nil
}

type nodeResult struct {
	index  int
	output json.RawMessage
	err    error
}

func (e *Engine) run(ctx context.Context, id string, x *execution) {
	finishLocked := func() {
		if e.active[id] == x {
			delete(e.active, id)
			close(x.done)
			_ = e.kick()
		}
	}
	defer func() {
		e.mu.Lock()
		finishLocked()
		e.mu.Unlock()
		x.cancel()
	}()
	for {
		e.mu.Lock()
		t := copyValue(e.tasks[id])
		if t.State != Running || e.closed || e.fault != nil {
			e.mu.Unlock()
			return
		}
		ready := []int{}
		automaticallySettled := false
		states := map[string]State{}
		outputs := map[string]json.RawMessage{}
		for _, s := range t.Steps {
			states[s.NodeID] = s.State
			outputs[s.NodeID] = s.Output
		}
		for i, n := range t.Workflow.Nodes {
			if t.Steps[i].State != Pending {
				continue
			}
			ok := true
			for _, dep := range n.Needs {
				if states[dep] != Succeeded {
					ok = false
				}
			}
			if !ok {
				continue
			}
			step := &t.Steps[i]
			step.Input = map[string]json.RawMessage{}
			for _, dep := range n.Needs {
				step.Input[dep] = outputs[dep]
			}
			inputBytes, _ := json.Marshal(step.Input)
			inputLimit := 128 << 10
			if t.Input.Editor != nil {
				inputLimit = 1 << 20
			}
			if len(inputBytes) > inputLimit {
				step.State = Failed
				step.Error = fmt.Sprintf("依赖结果超过 %dKB，请拆分工作流", inputLimit>>10)
				t.State = Failed
				t.Error = step.Error
				logEvent(&t, n.ID, step.Error)
				_ = e.save(t)
				e.mu.Unlock()
				return
			}
			if n.Kind == "approval" {
				if t.Input.Agent == nil || t.Input.Agent.Mode != "auto" {
					step.State = Waiting
					logEvent(&t, n.ID, "检查结果已保存，等待人工审核")
					continue
				}
				_, err := e.checkInput(t.Input)
				if err == nil {
					err = e.acceptValidatedStep(&t, i, automaticWorkflowOperator, nil)
				}
				if err != nil {
					step.State = Failed
					step.Error = err.Error()
					t.State, t.Error = Failed, step.Error
					logEvent(&t, n.ID, step.Error)
					_ = e.save(t)
					e.mu.Unlock()
					return
				}
				automaticallySettled = true
				states[n.ID], outputs[n.ID] = step.State, step.Output
				logEvent(&t, n.ID, "工作流自动校验通过，已保存结果")
				continue
			}
			if len(ready) < 2 {
				ready = append(ready, i)
			}
		}
		for _, i := range ready {
			step := &t.Steps[i]
			step.State = Running
			step.Attempts = append(step.Attempts, Attempt{Number: len(step.Attempts) + 1, StartedAt: now()})
			if n := t.Workflow.Nodes[i]; n.Kind == "tool" {
				step.Attempts[len(step.Attempts)-1].Tool = &ToolInvocation{newID("call_"), n.ToolID, e.tools[n.ToolID].Permission}
			}
			step.Error = ""
			logEvent(&t, step.NodeID, "开始："+t.Workflow.Nodes[i].Label)
		}
		if len(ready) == 0 && automaticallySettled {
			err := e.save(t)
			e.mu.Unlock()
			if err != nil {
				return
			}
			continue
		}
		if len(ready) == 0 {
			t.State = Succeeded
			for _, s := range t.Steps {
				if s.State == Waiting {
					t.State = Waiting
					break
				}
				if s.State != Succeeded {
					t.State = Failed
				}
			}
			if t.State == Succeeded {
				logEvent(&t, "", "工作流完成，报告已保存")
			}
			_ = e.save(t)
			e.mu.Unlock()
			return
		}
		if err := e.save(t); err != nil {
			e.mu.Unlock()
			return
		}
		e.mu.Unlock()
		wave, cancel := context.WithCancel(ctx)
		results := make(chan nodeResult, len(ready))
		for _, i := range ready {
			node := t.Workflow.Nodes[i]
			deps := copyValue(t.Steps[i].Input)
			go func(i int) {
				deadline, stop := context.WithTimeout(wave, time.Duration(node.TimeoutMS)*time.Millisecond)
				if node.Kind == articleAssemblyKind || node.Kind == articleExportKind {
					deadline = context.WithValue(deadline, articleTaskKey{}, id)
				}
				defer stop()
				if tool := t.Steps[i].Attempts[len(t.Steps[i].Attempts)-1].Tool; tool != nil {
					deadline = context.WithValue(deadline, mediaCallKey{}, tool.ID)
				}
				out, err := e.runner(deadline, node, t.Input, deps)
				if err == nil && deadline.Err() != nil {
					err = deadline.Err()
				}
				if err == nil && (!json.Valid(out) || len(out) > 64<<10) {
					err = errors.New("节点返回无效或过大的结果")
				}
				results <- nodeResult{i, out, err}
			}(i)
		}
		failed := false
		for completed := range ready {
			result := <-results
			e.mu.Lock()
			current := copyValue(e.tasks[id])
			step := &current.Steps[result.index]
			node := current.Workflow.Nodes[result.index]
			if current.State == Paused || current.State == Cancelled || e.closed {
				state := current.State
				if e.closed {
					state = Paused
				}
				interrupt(step, state, "执行中止，未发布此节点结果")
				if node.ToolID == "generate_voice" {
					e.discardVoice(result.output)
				}
				if node.ToolID == "generate_image" {
					e.discardImage(result.output)
				}
				step.RequiresRetry = node.Kind == "tool"
			} else if result.err != nil {
				if errors.Is(result.err, context.Canceled) && failed {
					interrupt(step, Paused, "同批节点失败，已停止并保留已完成结果")
				} else {
					interrupt(step, Failed, result.err.Error())
					current.State = Failed
					if node.Kind == "tool" {
						current.State = Paused
						step.State = Paused
						step.RequiresRetry = true
					}
					current.Error = result.err.Error()
					failed = true
					cancel()
				}
				logEvent(&current, node.ID, step.Error)
			} else {
				step.State = Succeeded
				step.Output = result.output
				step.Attempts[len(step.Attempts)-1].FinishedAt = now()
				logEvent(&current, node.ID, "完成："+node.Label)
			}
			if node.Kind == "tool" && json.Valid(result.output) {
				step.Attempts[len(step.Attempts)-1].Receipt = result.output
			}
			if err := e.save(current); err != nil {
				cancel()
				failed = true
			}
			if failed && completed == len(ready)-1 {
				// Make a completed failure retryable before readers see its final state.
				cancel()
				finishLocked()
				e.mu.Unlock()
				return
			}
			e.mu.Unlock()
		}
		cancel()
	}
}
func (e *Engine) Close() {
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return
	}
	e.closed = true
	wait := []chan struct{}{}
	for id, x := range e.active {
		t := copyValue(e.tasks[id])
		if t.State == Running {
			t.State = Paused
			t.Error = "服务已关闭，请检查后恢复"
			logEvent(&t, "", t.Error)
			_ = e.save(t)
		}
		x.cancel()
		wait = append(wait, x.done)
	}
	e.mu.Unlock()
	for _, done := range wait {
		<-done
	}
}

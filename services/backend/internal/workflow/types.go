// Package workflow owns production orchestration records, never project content.
package workflow

import (
	"auto-studio/backend/internal/editor"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"time"
)

type State string

const (
	Pending   State = "pending"
	Queued    State = "queued"
	Running   State = "running"
	Waiting   State = "waiting_approval"
	Succeeded State = "succeeded"
	Failed    State = "failed"
	Cancelled State = "cancelled"
	Paused    State = "paused"
)

type Node struct {
	ID        string   `json:"id"`
	Label     string   `json:"label"`
	Kind      string   `json:"kind"`
	Needs     []string `json:"needs"`
	TimeoutMS int      `json:"timeoutMs"`
	ToolID    string   `json:"toolId,omitempty"`
}
type Definition struct {
	ID          string `json:"id"`
	Version     int    `json:"version"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Nodes       []Node `json:"nodes"`
}
type Input struct {
	ProjectID       string         `json:"projectId"`
	ProjectSHA256   string         `json:"projectSha256"`
	ProjectRevision int64          `json:"projectRevision"`
	Agent           *AgentSession  `json:"agent,omitempty"`
	Editor          *EditorSession `json:"editor,omitempty"`
	InspectExport   bool           `json:"inspectExport,omitempty"`
	DetectScenes    bool           `json:"detectScenes,omitempty"`
}
type Attempt struct {
	Number     int             `json:"number"`
	StartedAt  string          `json:"startedAt"`
	FinishedAt string          `json:"finishedAt,omitempty"`
	Error      string          `json:"error,omitempty"`
	Tool       *ToolInvocation `json:"tool,omitempty"`
	Receipt    json.RawMessage `json:"receipt,omitempty"`
}
type Step struct {
	NodeID        string                     `json:"nodeId"`
	State         State                      `json:"state"`
	Input         map[string]json.RawMessage `json:"input"`
	Output        json.RawMessage            `json:"output,omitempty"`
	Attempts      []Attempt                  `json:"attempts"`
	Error         string                     `json:"error,omitempty"`
	RequiresRetry bool                       `json:"requiresRetry,omitempty"`
}
type Event struct {
	Sequence int    `json:"sequence"`
	At       string `json:"at"`
	NodeID   string `json:"nodeId,omitempty"`
	Message  string `json:"message"`
}
type Approval struct {
	NodeID     string `json:"nodeId"`
	Decision   string `json:"decision"`
	At         string `json:"at"`
	OperatorID string `json:"operatorId"`
}
type Task struct {
	FormatVersion int        `json:"formatVersion"`
	ID            string     `json:"id"`
	OperatorID    string     `json:"operatorId"`
	RequestID     string     `json:"requestId"`
	ProjectID     string     `json:"projectId"`
	Workflow      Definition `json:"workflow"`
	Input         Input      `json:"input"`
	State         State      `json:"state"`
	Revision      int        `json:"revision"`
	CreatedAt     string     `json:"createdAt"`
	UpdatedAt     string     `json:"updatedAt"`
	Steps         []Step     `json:"steps"`
	Logs          []Event    `json:"logs"`
	Approvals     []Approval `json:"approvals"`
	RetryCount    int        `json:"retryCount"`
	Error         string     `json:"error,omitempty"`
}
type CreateRequest struct {
	ProjectID  string `json:"projectId"`
	WorkflowID string `json:"workflowId"`
	Version    int    `json:"version"`
	RequestID  string `json:"requestId"`
}
type Control struct {
	Action        string       `json:"action"`
	Revision      int          `json:"revision"`
	NodeID        string       `json:"nodeId,omitempty"`
	ProviderID    string       `json:"providerId,omitempty"`
	ProviderModel string       `json:"providerModel,omitempty"`
	PublishCopy   *PublishCopy `json:"publishCopy,omitempty"`
}
type Overview struct {
	Templates      []Definition    `json:"templates"`
	Tasks          []Task          `json:"tasks"`
	CurrentArticle *CurrentArticle `json:"currentArticle,omitempty"`
}

type CurrentArticle struct {
	editor.ArticleExportSource
	ProjectRevision int64 `json:"projectRevision"`
}
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string           { return e.Message }
func problem(code, message string) error { return &Error{code, message} }

var identifier = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`)
var kinds = map[string]bool{"project_summary": true, "validate_edl": true, "check_assets": true, "inspect_export": true, "detect_scenes": true, "approval": true, "report": true}

func validState(state State) bool {
	switch state {
	case Pending, Queued, Running, Waiting, Succeeded, Failed, Cancelled, Paused:
		return true
	}
	return false
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func newID(prefix string) string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return prefix + hex.EncodeToString(b[:])
}
func copyValue[T any](value T) T {
	data, _ := json.Marshal(value)
	var result T
	_ = json.Unmarshal(data, &result)
	return result
}
func validate(d Definition) error {
	if !identifier.MatchString(d.ID) || d.Version < 1 || len(d.Name) < 1 || len(d.Name) > 120 || len(d.Description) > 2000 || len(d.Nodes) < 1 || len(d.Nodes) > 32 {
		return problem("workflow_input", "工作流名称、版本或节点数量无效")
	}
	index := map[string]Node{}
	for _, n := range d.Nodes {
		supported := kinds[n.Kind] || n.Kind == "tool"
		timeoutLimit := 120000
		if d.ID == articleProductionID && (d.Version == 2 || d.Version == 3 || d.Version == articleParagraphVersion) {
			supported = supported || n.Kind == articleAssemblyKind || n.Kind == articleExportKind
			if n.Kind == articleExportKind {
				timeoutLimit = articleExportTimeout
			}
		}
		if !identifier.MatchString(n.ID) || n.Label == "" || len(n.Label) > 120 || !supported || n.TimeoutMS < 100 || n.TimeoutMS > timeoutLimit {
			return problem("workflow_input", "无效节点或未开放的执行能力")
		}
		if (n.Kind == "tool" && schemas[n.ToolID] == "" && n.ToolID != "generate_voice" && n.ToolID != "generate_image" && n.ToolID != "transcribe_audio" && n.ToolID != "plan_editor_edit" && !(d.ID == articleProductionID && d.Version == 3 && n.ToolID == articleMatchTool)) || (n.Kind != "tool" && n.ToolID != "") {
			return problem("workflow_input", "工具未登记或节点配置无效")
		}
		if _, ok := index[n.ID]; ok {
			return problem("workflow_input", "节点 ID 重复")
		}
		index[n.ID] = n
	}
	visiting, done := map[string]bool{}, map[string]bool{}
	var visit func(string) error
	visit = func(id string) error {
		if visiting[id] {
			return problem("workflow_cycle", "工作流存在循环依赖")
		}
		if done[id] {
			return nil
		}
		n, ok := index[id]
		if !ok {
			return problem("workflow_input", "依赖节点不存在")
		}
		visiting[id] = true
		seen := map[string]bool{}
		for _, dep := range n.Needs {
			if seen[dep] {
				return errors.New("重复的依赖节点")
			}
			seen[dep] = true
			if err := visit(dep); err != nil {
				return err
			}
		}
		visiting[id] = false
		done[id] = true
		return nil
	}
	for id := range index {
		if err := visit(id); err != nil {
			return err
		}
	}
	return nil
}
func defaultDefinition() Definition {
	return Definition{ID: "project-readiness", Version: 1, Name: "工程就绪检查", Description: "检查当前工程、EDL 与素材，人工审核后保存报告。不调用模型，不修改时间线。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "edl", Label: "校验 EDL", Kind: "validate_edl", Needs: []string{"project"}, TimeoutMS: 10000},
		{ID: "assets", Label: "检查素材", Kind: "check_assets", Needs: []string{"project"}, TimeoutMS: 30000},
		{ID: "review", Label: "人工审核", Kind: "approval", Needs: []string{"edl", "assets"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存检查报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}

func qualityDefinition() Definition {
	return Definition{ID: "export-quality", Version: 1, Name: "本地成片检查", Description: "检查最近一份已完成 MP4 的完整解码、当前工程时长/画幅与黑场/冻结候选，人工复核后保存报告。不调用模型，不修改视频。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "inspect", Label: "解码与检查成片", Kind: "inspect_export", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "review", Label: "复核检查结果", Kind: "approval", Needs: []string{"inspect"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存成片检查报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}

func scenesDefinition() Definition {
	return Definition{ID: "source-scenes", Version: 1, Name: "源视频场景切换检测", Description: "本地逐帧检测视频画面切换候选，保存源时间和素材哈希，经人工审核后形成报告。不调用模型，不修改时间线，不等同剧情理解。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "scenes", Label: "检测源视频切换", Kind: "detect_scenes", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "review", Label: "复核场景候选", Kind: "approval", Needs: []string{"scenes"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存场景报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}

package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"time"
)

// Compatibility shipped first; enable only after both installers and deploy pass.
const editorTasksDefault = true

func EditorTasksEnabled() bool {
	return editorTasksDefault || os.Getenv("AUTO_STUDIO_EDITOR_TASKS") == "1"
}

// A saved proposal is immutable task output, never another editable project.
type EditorModel struct {
	ProviderID    string `json:"providerId"`
	ProviderModel string `json:"providerModel"`
}
type EditorTranscription struct {
	Overrides     map[string]EditorModel `json:"overrides,omitempty"`
	ProviderID    string                 `json:"providerId"`
	ProviderModel string                 `json:"providerModel"`
}

// Roll out readers before enabling new persistent DAGs in the default UI.
const editorTranscriptionDefault = false

func EditorTranscriptionEnabled() bool {
	return editorTranscriptionDefault || os.Getenv("AUTO_STUDIO_EDITOR_TRANSCRIPTION") == "1"
}
func editorASRModel(s *EditorSession, node string) EditorModel {
	if v, ok := s.Transcription.Overrides[node]; ok {
		return v
	}
	return EditorModel{s.Transcription.ProviderID, s.Transcription.ProviderModel}
}
func validEditorTranscription(s *EditorSession) bool {
	if s != nil && s.Transcription != nil {
		if len(s.Transcription.Overrides) > 16 {
			return false
		}
		for node, v := range s.Transcription.Overrides {
			if !strings.HasPrefix(node, "asr_") || !identifier.MatchString(node) || !identifier.MatchString(v.ProviderID) || strings.TrimSpace(v.ProviderModel) == "" || len(v.ProviderModel) > 200 {
				return false
			}
		}
	}
	return s != nil && s.Conversation && s.Input.Subtitles && s.Transcription != nil && identifier.MatchString(s.Transcription.ProviderID) && strings.TrimSpace(s.Transcription.ProviderModel) != "" && len(s.Transcription.ProviderModel) <= 200
}

type EditorSession struct {
	Transcription *EditorTranscription  `json:"transcription,omitempty"`
	Conversation  bool                  `json:"conversation,omitempty"`
	InspectFrames bool                  `json:"inspectFrames,omitempty"`
	ParentTaskID  string                `json:"parentTaskId,omitempty"`
	ProviderID    string                `json:"providerId"`
	ProviderModel string                `json:"providerModel"`
	SourceHashes  map[string]string     `json:"sourceHashes,omitempty"`
	Input         editor.AssistantInput `json:"input"`
}
type EditorRequest struct {
	ProjectID string `json:"projectId"`
	RequestID string `json:"requestId"`
	EditorSession
}
type editorReceipt struct {
	Message  string          `json:"message,omitempty"`
	Evidence *EditorEvidence `json:"evidence,omitempty"`
	Result   struct {
		Reply string `json:"reply"`
	} `json:"result"`
	ProviderID string                  `json:"providerId"`
	Model      string                  `json:"model"`
	Usage      json.RawMessage         `json:"usage"`
	CostUSD    json.RawMessage         `json:"costUSD"`
	Report     *editor.AssistantReport `json:"report,omitempty"`
}

func validEditorSession(s *EditorSession) bool {
	return s != nil && (!s.InspectFrames || s.Conversation) && (s.ParentTaskID == "" || s.Conversation && identifier.MatchString(s.ParentTaskID)) && identifier.MatchString(s.ProviderID) && strings.TrimSpace(s.ProviderModel) != "" && len(s.ProviderModel) <= 200 && s.Input.AutoCut && (!s.Input.Subtitles && s.Transcription == nil || validEditorTranscription(s)) && strings.TrimSpace(s.Input.Goal) != "" && len(s.Input.Goal) <= 30000 && !math.IsNaN(s.Input.DurationMS) && !math.IsInf(s.Input.DurationMS, 0) && s.Input.DurationMS >= 1000 && s.Input.DurationMS <= 3600000 && transcriptLanguage.MatchString(s.Input.Language)
}
func editorPlanningTool() (Tool, error) {
	in := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["system","context","expectedModel"],"properties":{"system":{"type":"string","minLength":1,"maxLength":100000},"context":{"type":"string","minLength":1,"maxLength":1000000},"expectedModel":{"type":"string","minLength":1,"maxLength":200},"conversation":{"type":"boolean"},"projectId":{"type":"string","minLength":1},"frames":{"type":"array","maxItems":8,"items":{"type":"object","additionalProperties":false,"required":["assetId","mediaPath","sourceHash","sourceMs"],"properties":{"assetId":{"type":"string"},"mediaPath":{"type":"string","maxLength":10000},"sourceHash":{"type":"string","pattern":"^[a-f0-9]{64}$"},"sourceMs":{"type":"number","minimum":0}}}}}}`)
	out := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","providerId","model","usage","costUSD"],"properties":{"result":{"type":"object","additionalProperties":false,"required":["reply"],"properties":{"reply":{"type":"string","minLength":1,"maxLength":60000}}},"providerId":{"type":"string","minLength":1},"model":{"type":"string","minLength":1},"usage":{"type":["object","null"]},"costUSD":{"type":"null"},"report":{"type":"object"},"message":{"type":"string","maxLength":20000},"evidence":{"type":"object","additionalProperties":false,"required":["frames","sampled","audioAnalyzed"],"properties":{"sampled":{"type":"boolean"},"audioAnalyzed":{"const":false},"frames":{"type":"array","maxItems":8,"items":{"type":"object","additionalProperties":false,"required":["assetId","sourceMs","sha256"],"properties":{"assetId":{"type":"string"},"sourceMs":{"type":"number","minimum":0},"sha256":{"type":"string","pattern":"^[a-f0-9]{64}$"}}}}}}}}`)
	i, err := compileSchema("editor-planning-input.json", in)
	if err != nil {
		return Tool{}, err
	}
	o, err := compileSchema("editor-planning-output.json", out)
	if err != nil {
		return Tool{}, err
	}
	return Tool{"plan_editor_edit", "根据当前字幕和素材信息生成可恢复剪辑方案；不修改工程", "model_text", in, out, 120000, "manual-only; maximum 3 task retries; no automatic fallback", i, o}, nil
}
func (e *Engine) CreateEditorPlanning(req EditorRequest) (Task, error) {
	if req.Conversation || req.InspectFrames || req.ParentTaskID != "" {
		return Task{}, problem("workflow_input", "对话请使用对话入口")
	}
	return e.createEditorPlanning(req)
}
func (e *Engine) createEditorPlanning(req EditorRequest) (Task, error) {
	if !EditorTasksEnabled() {
		return Task{}, problem("workflow_unavailable", "剪辑持久任务尚未启用；原剪辑与字幕仍可使用")
	}
	if req.Input.Subtitles && !EditorTranscriptionEnabled() {
		return Task{}, problem("workflow_unavailable", "对话字幕组合尚未启用，原字幕识别仍可使用")
	}
	if req.Transcription != nil && len(req.Transcription.Overrides) > 0 {
		return Task{}, problem("workflow_input", "转写节点服务只能由操作者重试更新")
	}
	if !validEditorSession(&req.EditorSession) {
		return Task{}, problem("workflow_input", "请填写有效的剪辑目标；对话字幕需选择已绑定的ASR服务与模型")
	}
	p, baseline, err := readProject(e.directory, req.ProjectID)
	if err != nil {
		return Task{}, err
	}
	if _, err = e.editorContext(p, &req.EditorSession); err != nil {
		return Task{}, problem("workflow_input", err.Error())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req.SourceHashes, err = editorSources(ctx, p)
	if err != nil {
		return Task{}, err
	}
	d := Definition{ID: "editor-planning", Version: 1, Name: "剪辑方案", Description: "读取当前字幕和素材信息，保存真实模型方案；应用仍需整体预览确认", Nodes: []Node{
		{ID: "project", Label: "读取当前工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "plan", Label: "生成并校验完整剪辑方案", Kind: "tool", ToolID: "plan_editor_edit", Needs: []string{"project"}, TimeoutMS: 120000},
	}}
	if req.Conversation {
		d.ID = "editor-conversation"
		d.Name = "AI剪辑对话"
		d.Nodes[1].Label = "理解问题并准备编辑建议"
		if req.InspectFrames {
			d.Nodes[1].Label = "提取实际关键帧并分析视频"
		}
	}
	if req.Input.Subtitles {
		c, err := editor.AssistantContextFor(p, req.Input, nil)
		if err != nil {
			return Task{}, problem("workflow_input", err.Error())
		}
		prior := "project"
		needs := []string{"project"}
		nodes := []Node{d.Nodes[0]}
		for i, asset := range c.Assets {
			name := fmt.Sprintf("asr_%d", i)
			nodes = append(nodes, Node{ID: name, Label: "识别原声 · " + asset.Name, Kind: "tool", ToolID: "transcribe_audio", Needs: []string{prior}, TimeoutMS: 120000})
			prior = name
			needs = append(needs, name)
		}
		plan := d.Nodes[1]
		plan.Needs = needs
		d.Nodes = append(nodes, plan)
	}
	return e.createConfigured(CreateRequest{req.ProjectID, d.ID, d.Version, req.RequestID}, nil, baseline.ProjectSHA256, &req.EditorSession, &d)
}
func (e *Engine) executeEditorPlanning(ctx context.Context, node Node, input Input, deps map[string]json.RawMessage) (json.RawMessage, error) {
	if node.ToolID != "plan_editor_edit" || !validEditorSession(input.Editor) || input.Agent != nil {
		return nil, errors.New("剪辑工具与会话不匹配")
	}
	p, err := e.checkInput(input)
	if err != nil {
		return nil, err
	}
	transcripts, err := e.editorTranscripts(p, input.Editor, deps)
	if err != nil {
		return nil, err
	}
	contextValue, err := e.editorContextTranscripts(p, input.Editor, transcripts)
	if err != nil {
		return nil, err
	}
	if err = verifyEditorSources(ctx, p, input.Editor); err != nil {
		return nil, err
	}
	params := map[string]any{"system": contextValue.System, "context": contextValue.Input, "expectedModel": input.Editor.ProviderModel}
	frames, err := editorFrameSamples(p, input.Editor)
	if err != nil {
		return nil, err
	}
	if input.Editor.Conversation {
		params["conversation"] = true
		params["projectId"] = p.ID
		params["frames"] = frames
		encoded, marshalErr := json.Marshal(params)
		if marshalErr != nil || json.Unmarshal(encoded, &params) != nil {
			return nil, errors.New("关键帧输入无法编码")
		}
	}
	tool := e.tools[node.ToolID]
	if err = tool.input.Validate(params); err != nil {
		return nil, errors.New("剪辑上下文不符合工具Schema")
	}
	response, err := e.requestTool(ctx, node.ToolID, input.Editor.ProviderID, params)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	// 60,000 Unicode characters plus JSON escaping and usage metadata.
	data, err := io.ReadAll(io.LimitReader(response.Body, (512<<10)+1))
	if err != nil || len(data) > 512<<10 {
		return nil, errors.New("剪辑工具响应不可读或超过512KB")
	}
	if response.StatusCode != 200 {
		var failure struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(data, &failure) != nil || failure.Error == "" {
			return data, errors.New("剪辑模型未能完成，请检查后手动重试")
		}
		return data, errors.New(failure.Error)
	}
	var value any
	var receipt editorReceipt
	if json.Unmarshal(data, &value) != nil || tool.output.Validate(value) != nil || json.Unmarshal(data, &receipt) != nil || receipt.ProviderID != input.Editor.ProviderID {
		return data, errors.New("剪辑回执不符合Schema或模型服务不匹配")
	}
	if _, err = e.checkInput(input); err != nil {
		return data, err
	}
	if receipt.Model != input.Editor.ProviderModel {
		return data, errors.New("模型配置已变化，请核对后手动重试")
	}
	if err = verifyEditorSources(ctx, p, input.Editor); err != nil {
		return data, err
	}
	if input.Editor.Conversation {
		if !validateFrameEvidence(frames, receipt.Evidence) {
			return data, errors.New("关键帧回执与实际输入不一致")
		}
		reply, proposal, err := editor.PrepareConversationTranscripts(p, input.Editor.Input, transcripts, receipt.Result.Reply)
		if err != nil {
			return data, err
		}
		receipt.Message = reply.Message
		if proposal != nil {
			receipt.Report = &proposal.Report
		}
		if err = ctx.Err(); err != nil {
			return data, err
		}
		return json.Marshal(receipt)
	}
	prepared, err := editor.PrepareAssistant(p, input.Editor.Input, nil, receipt.Result.Reply)
	if err != nil {
		return data, err
	}
	if err = ctx.Err(); err != nil {
		return data, err
	}
	receipt.Report = &prepared.Report
	return json.Marshal(receipt)
}

// Revalidate the current baseline and reconstruct a detached preview without a
// model request. The original OperationService remains the commit authority.
func (e *Engine) PrepareEditorPlanning(ctx context.Context, id, projectID string) (editor.AssistantResult, error) {
	t, err := e.Get(id)
	if err != nil {
		return editor.AssistantResult{}, err
	}
	if t.ProjectID != projectID || t.State != Succeeded || !validEditorSession(t.Input.Editor) || t.Input.Agent != nil {
		return editor.AssistantResult{}, problem("workflow_state", "请选择本工程已完成的剪辑方案")
	}
	p, err := e.checkInput(t.Input)
	if err != nil {
		return editor.AssistantResult{}, err
	}
	if err = verifyEditorSources(ctx, p, t.Input.Editor); err != nil {
		return editor.AssistantResult{}, err
	}
	for i, n := range t.Workflow.Nodes {
		if n.ToolID != "plan_editor_edit" || t.Steps[i].State != Succeeded {
			continue
		}
		var receipt editorReceipt
		var value any
		tool := e.tools[n.ToolID]
		if err = json.Unmarshal(t.Steps[i].Output, &value); err != nil || tool.output.Validate(value) != nil || json.Unmarshal(t.Steps[i].Output, &receipt) != nil || receipt.ProviderID != t.Input.Editor.ProviderID || receipt.Model != t.Input.Editor.ProviderModel {
			return editor.AssistantResult{}, problem("workflow_input", "已保存剪辑回执不可用")
		}
		deps := map[string]json.RawMessage{}
		for _, step := range t.Steps {
			if step.State == Succeeded {
				deps[step.NodeID] = step.Output
			}
		}
		transcripts, transcriptErr := e.editorTranscripts(p, t.Input.Editor, deps)
		if transcriptErr != nil {
			return editor.AssistantResult{}, transcriptErr
		}
		var result editor.AssistantResult
		if t.Input.Editor.Conversation {
			_, proposal, prepareErr := editor.PrepareConversationTranscripts(p, t.Input.Editor.Input, transcripts, receipt.Result.Reply)
			if prepareErr != nil {
				return result, prepareErr
			}
			if proposal == nil {
				return result, problem("workflow_state", "这条只读回复没有待执行的剪辑方案")
			}
			result = *proposal
		} else {
			result, err = editor.PrepareAssistant(p, t.Input.Editor.Input, nil, receipt.Result.Reply)
		}
		if err != nil {
			return result, err
		}
		if receipt.Report == nil || !reflect.DeepEqual(result.Report, *receipt.Report) {
			return result, problem("workflow_input", "剪辑回执与验证结果不一致")
		}
		return result, nil
	}
	return editor.AssistantResult{}, problem("workflow_state", "剪辑方案尚未完成")
}

func editorSources(ctx context.Context, p editor.Project) (map[string]string, error) {
	out := map[string]string{}
	for _, clip := range p.Clips {
		if clip.Track != "video" || out[clip.AssetID] != "" {
			continue
		}
		var asset *editor.Asset
		for i := range p.Assets {
			if p.Assets[i].ID == clip.AssetID {
				asset = &p.Assets[i]
				break
			}
		}
		if asset == nil {
			return nil, problem("workflow_project", "剪辑素材不存在")
		}
		real, err := filepath.EvalSymlinks(asset.Path)
		rel, relErr := filepath.Rel(p.Directory, real)
		if err != nil || relErr != nil || real != asset.Path || rel == ".." || filepath.IsAbs(rel) || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return nil, problem("workflow_project", "剪辑素材缺失或不属于当前工程")
		}
		file, err := os.Open(real)
		if err != nil {
			return nil, problem("workflow_project", "无法读取剪辑素材")
		}
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() {
			file.Close()
			return nil, problem("workflow_project", "剪辑素材不是常规文件")
		}
		h := sha256.New()
		_, err = io.Copy(h, contextReader{ctx, file})
		closeErr := file.Close()
		if err != nil {
			return nil, err
		}
		if closeErr != nil {
			return nil, closeErr
		}
		digest := hex.EncodeToString(h.Sum(nil))
		if asset.ContentSHA256 != "" && asset.ContentSHA256 != digest {
			return nil, problem("workflow_stale", "源素材摘要已变化，请重新导入或核对素材")
		}
		out[asset.ID] = digest
	}
	return out, nil
}
func verifyEditorSources(ctx context.Context, p editor.Project, s *EditorSession) error {
	current, err := editorSources(ctx, p)
	if err != nil {
		return err
	}
	if !reflect.DeepEqual(current, s.SourceHashes) {
		return problem("workflow_stale", "任务源素材已变化，原方案未应用")
	}
	return nil
}

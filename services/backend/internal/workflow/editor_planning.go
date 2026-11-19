package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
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
type EditorSession struct {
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
	Result struct {
		Reply string `json:"reply"`
	} `json:"result"`
	ProviderID string                  `json:"providerId"`
	Model      string                  `json:"model"`
	Usage      json.RawMessage         `json:"usage"`
	CostUSD    json.RawMessage         `json:"costUSD"`
	Report     *editor.AssistantReport `json:"report,omitempty"`
}

func validEditorSession(s *EditorSession) bool {
	return s != nil && identifier.MatchString(s.ProviderID) && strings.TrimSpace(s.ProviderModel) != "" && len(s.ProviderModel) <= 200 && s.Input.AutoCut && !s.Input.Subtitles && strings.TrimSpace(s.Input.Goal) != "" && len(s.Input.Goal) <= 30000 && !math.IsNaN(s.Input.DurationMS) && !math.IsInf(s.Input.DurationMS, 0) && s.Input.DurationMS >= 1000 && s.Input.DurationMS <= 3600000 && transcriptLanguage.MatchString(s.Input.Language)
}
func editorPlanningTool() (Tool, error) {
	in := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["system","context","expectedModel"],"properties":{"system":{"type":"string","minLength":1,"maxLength":100000},"context":{"type":"string","minLength":1,"maxLength":1000000},"expectedModel":{"type":"string","minLength":1,"maxLength":200}}}`)
	out := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","providerId","model","usage","costUSD"],"properties":{"result":{"type":"object","additionalProperties":false,"required":["reply"],"properties":{"reply":{"type":"string","minLength":1,"maxLength":60000}}},"providerId":{"type":"string","minLength":1},"model":{"type":"string","minLength":1},"usage":{"type":["object","null"]},"costUSD":{"type":"null"},"report":{"type":"object"}}}`)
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
	if !EditorTasksEnabled() {
		return Task{}, problem("workflow_unavailable", "剪辑持久任务尚未启用；原剪辑与字幕仍可使用")
	}
	if !validEditorSession(&req.EditorSession) {
		return Task{}, problem("workflow_input", "持久方案目前支持AI自动剪辑；自动字幕组合请使用原整体预览入口")
	}
	p, baseline, err := readProject(e.directory, req.ProjectID)
	if err != nil {
		return Task{}, err
	}
	if _, err = editor.AssistantContextFor(p, req.Input, nil); err != nil {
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
	return e.createConfigured(CreateRequest{req.ProjectID, d.ID, d.Version, req.RequestID}, nil, baseline.ProjectSHA256, &req.EditorSession, &d)
}
func (e *Engine) executeEditorPlanning(ctx context.Context, node Node, input Input) (json.RawMessage, error) {
	if node.ToolID != "plan_editor_edit" || !validEditorSession(input.Editor) || input.Agent != nil {
		return nil, errors.New("剪辑工具与会话不匹配")
	}
	p, err := e.checkInput(input)
	if err != nil {
		return nil, err
	}
	contextValue, err := editor.AssistantContextFor(p, input.Editor.Input, nil)
	if err != nil {
		return nil, err
	}
	if err = verifyEditorSources(ctx, p, input.Editor); err != nil {
		return nil, err
	}
	params := map[string]any{"system": contextValue.System, "context": contextValue.Input, "expectedModel": input.Editor.ProviderModel}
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
		if err = json.Unmarshal(t.Steps[i].Output, &value); err != nil || tool.output.Validate(value) != nil || json.Unmarshal(t.Steps[i].Output, &receipt) != nil || receipt.Report == nil || receipt.ProviderID != t.Input.Editor.ProviderID || receipt.Model != t.Input.Editor.ProviderModel {
			return editor.AssistantResult{}, problem("workflow_input", "已保存剪辑回执不可用")
		}
		result, err := editor.PrepareAssistant(p, t.Input.Editor.Input, nil, receipt.Result.Reply)
		if err != nil {
			return result, err
		}
		if !reflect.DeepEqual(result.Report, *receipt.Report) {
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

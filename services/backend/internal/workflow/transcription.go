package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// VoiceSource binds an imported project copy to its immutable, reviewed WAV.
// It is task provenance, never another editable project or a supplied file path.
type VoiceSource struct {
	TaskID        string `json:"taskId"`
	Revision      int    `json:"revision"`
	NodeID        string `json:"nodeId"`
	ReceiptSHA256 string `json:"receiptSha256"`
	AudioSHA256   string `json:"audioSha256"`
	AssetID       string `json:"assetId"`
	Language      string `json:"language"`
}
type TranscriptionRequest struct {
	Revision   int    `json:"revision"`
	NodeID     string `json:"nodeId"`
	RequestID  string `json:"requestId"`
	ProviderID string `json:"providerId"`
	AssetID    string `json:"assetId"`
	Language   string `json:"language"`
}

var transcriptLanguage = regexp.MustCompile(`^(?:[a-z]{2,3}(?:-[a-z]{2,8})?)?$`)

func validVoiceSource(s *AgentSession) bool {
	if s == nil || s.VoiceSource == nil {
		return false
	}
	v := s.VoiceSource
	return s.Mode != "assistant" && identifier.MatchString(v.TaskID) && identifier.MatchString(v.NodeID) && v.Revision > 0 && isHexSHA(v.ReceiptSHA256) && isHexSHA(v.AudioSHA256) && identifier.MatchString(v.AssetID) && len(v.Language) <= 12 && transcriptLanguage.MatchString(v.Language)
}

// reviewedReceipt requires the exact successful tool output in a direct approval.
func (e *Engine) reviewedReceipt(task Task, nodeID, toolID string) (json.RawMessage, error) {
	if task.State != Succeeded {
		return nil, problem("workflow_state", "请先完成来源任务的人工审核与报告")
	}
	return e.validatedReceipt(task, nodeID, toolID)
}

func (e *Engine) validatedReceipt(task Task, nodeID, toolID string) (json.RawMessage, error) {
	var raw json.RawMessage
	for i, node := range task.Workflow.Nodes {
		if node.ID == nodeID && node.ToolID == toolID && task.Steps[i].State == Succeeded {
			raw = task.Steps[i].Output
		}
	}
	var value any
	tool, ok := e.tools[toolID]
	if !ok || len(raw) == 0 || json.Unmarshal(raw, &value) != nil || tool.output.Validate(value) != nil {
		return nil, problem("workflow_input", "未找到有效的来源工具回执")
	}
	for i, node := range task.Workflow.Nodes {
		if node.Kind != "approval" || task.Steps[i].State != Succeeded {
			continue
		}
		direct := false
		for _, dependency := range node.Needs {
			direct = direct || dependency == nodeID
		}
		if !direct {
			continue
		}
		var review struct {
			Approved      bool                       `json:"approved"`
			ProjectSHA256 string                     `json:"projectSha256"`
			Checks        map[string]json.RawMessage `json:"checks"`
		}
		if json.Unmarshal(task.Steps[i].Output, &review) != nil || !review.Approved || review.ProjectSHA256 != task.Input.ProjectSHA256 || !sameReceipt(review.Checks[nodeID], raw) {
			continue
		}
		for _, record := range task.Approvals {
			fromAuto := task.Input.Agent != nil && task.Input.Agent.Mode == "auto" && record.OperatorID == automaticWorkflowOperator
			if record.NodeID == node.ID && record.Decision == "approve" && (record.OperatorID == task.OperatorID || fromAuto) {
				return raw, nil
			}
		}
	}
	return nil, problem("workflow_state", "来源结果缺少与原回执匹配的校验记录")
}

func transcriptionDefinition() Definition {
	return Definition{ID: "voice-transcription", Version: 1, Name: "配音时间戳字幕", Description: "从已审核配音的工程副本识别真实时间戳，审核后预览加入字幕轨，不重新合成配音。", Nodes: []Node{
		{ID: "project", Label: "读取当前工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "transcript", Label: "识别配音与时间戳", Kind: "tool", ToolID: "transcribe_audio", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "review", Label: "核对转写字幕", Kind: "approval", Needs: []string{"transcript"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存字幕报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}

type transcriptReceipt struct {
	Result struct {
		AssetID    string                     `json:"assetId"`
		SourceHash string                     `json:"sourceHash"`
		Segments   []editor.TranscriptSegment `json:"segments"`
	} `json:"result"`
}

func transcriptionTool() (Tool, error) {
	input := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["projectId","assetId","mediaPath","sourceHash","language"],"properties":{"projectId":{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,100}$"},"assetId":{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,100}$"},"mediaPath":{"type":"string","minLength":1,"maxLength":10000},"sourceHash":{"type":"string","pattern":"^[a-f0-9]{64}$"},"language":{"type":"string","maxLength":12,"pattern":"^(?:[a-z]{2,3}(?:-[a-z]{2,8})?)?$"},"editor":{"type":"boolean"},"expectedModel":{"type":"string","minLength":1,"maxLength":200},"wordTimings":{"type":"boolean"}}}`)
	output := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","providerId","model","usage","costUSD"],"properties":{"result":{"type":"object","additionalProperties":false,"required":["assetId","sourceHash","segments","languages","chunks","cachedChunks","model"],"properties":{"assetId":{"type":"string"},"sourceHash":{"type":"string","pattern":"^[a-f0-9]{64}$"},"model":{"type":"string","minLength":1},"chunks":{"type":"integer","minimum":1,"maximum":60},"cachedChunks":{"type":"integer","minimum":0,"maximum":60},"languages":{"type":"array","minItems":1,"maxItems":60,"items":{"type":"string","minLength":2,"maxLength":12}},"segments":{"type":"array","minItems":1,"maxItems":5000,"items":{"type":"object","additionalProperties":false,"required":["startMs","endMs","text","language"],"properties":{"startMs":{"type":"integer","minimum":0,"maximum":18000000},"endMs":{"type":"integer","minimum":1,"maximum":18000000},"text":{"type":"string","minLength":1,"maxLength":2000},"language":{"type":"string","minLength":2,"maxLength":12},"words":{"type":"array","minItems":1,"maxItems":200,"items":{"type":"object","additionalProperties":false,"required":["startMs","endMs","text"],"properties":{"startMs":{"type":"integer","minimum":0,"maximum":18000000},"endMs":{"type":"integer","minimum":1,"maximum":18000000},"text":{"type":"string","minLength":1,"maxLength":100}}}}}}}}},"providerId":{"type":"string"},"model":{"type":"string","minLength":1},"usage":{"type":"null"},"costUSD":{"type":"null"}}}`)
	in, err := compileSchema("transcribe-input.json", input)
	if err != nil {
		return Tool{}, err
	}
	out, err := compileSchema("transcribe-output.json", output)
	if err != nil {
		return Tool{}, err
	}
	return Tool{"transcribe_audio", "从当前工程原声或已审核配音副本生成真实时间戳字幕", "model_audio", input, output, 120000, "manual-only; maximum 3 task retries; no automatic fallback", in, out}, nil
}

func (e *Engine) transcriptionAsset(ctx context.Context, p editor.Project, source *VoiceSource) (editor.Asset, error) {
	if source == nil {
		return editor.Asset{}, problem("workflow_input", "缺少配音来源")
	}
	for _, asset := range p.Assets {
		if asset.ID != source.AssetID {
			continue
		}
		if asset.Status != "ready" || asset.Kind != "audio" || !asset.HasAudio || asset.ContentSHA256 != source.AudioSHA256 || asset.DurationMS < 100 || asset.DurationMS > 300000 {
			break
		}
		clean := filepath.Clean(asset.Path)
		real, err := filepath.EvalSymlinks(clean)
		rel, relErr := filepath.Rel(p.Directory, clean)
		if err != nil || real != clean || relErr != nil || filepath.IsAbs(rel) || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			break
		}
		file, err := os.Open(clean)
		if err != nil {
			break
		}
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() < 44 || info.Size() > maxVoiceBytes {
			file.Close()
			break
		}
		data, err := io.ReadAll(io.LimitReader(file, maxVoiceBytes+1))
		file.Close()
		if err != nil || digest(data) != source.AudioSHA256 {
			break
		}
		if err = ctx.Err(); err != nil {
			return editor.Asset{}, err
		}
		return asset, nil
	}
	return editor.Asset{}, problem("workflow_input", "请先将已审核配音预览确认加入当前工程；素材必须与原配音摘要一致且不超过300秒")
}

func (e *Engine) CreateTranscription(ctx context.Context, sourceID string, req TranscriptionRequest) (Task, error) {
	source, err := e.Get(sourceID)
	if err != nil {
		return Task{}, err
	}
	if source.Revision != req.Revision {
		return Task{}, problem("workflow_conflict", "配音任务已变化，请刷新后再操作")
	}
	raw, err := e.reviewedReceipt(source, req.NodeID, "generate_voice")
	if err != nil {
		return Task{}, err
	}
	var voice voiceReceipt
	if json.Unmarshal(raw, &voice) != nil {
		return Task{}, problem("workflow_input", "无效配音回执")
	}
	file, err := e.VoiceAudio(sourceID, req.NodeID)
	if err != nil {
		return Task{}, err
	}
	file.Close()
	v := &VoiceSource{source.ID, source.Revision, req.NodeID, digest(raw), voice.Result.SHA256, req.AssetID, req.Language}
	mode := "copilot"
	if source.Input.Agent != nil && source.Input.Agent.Mode == "auto" {
		mode = "auto"
	}
	session := &AgentSession{Mode: mode, Goal: "识别配音的真实时间戳字幕", Article: "转写配音", ProviderID: req.ProviderID, TargetSeconds: 10, VoiceSource: v}
	if !validVoiceSource(session) || !identifier.MatchString(req.ProviderID) {
		return Task{}, problem("workflow_input", "无效的转写来源、语言或服务")
	}
	p, baseline, err := readProject(e.directory, source.ProjectID)
	if err != nil {
		return Task{}, err
	}
	if _, err = e.transcriptionAsset(ctx, p, v); err != nil {
		return Task{}, err
	}
	return e.createAtBaseline(CreateRequest{source.ProjectID, "voice-transcription", 1, req.RequestID}, session, baseline.ProjectSHA256)
}

// PrepareTranscript returns a detached Go command result. Only the existing App
// OperationPreview/confirm boundary can save it to the original Project Store.
func (e *Engine) PrepareTranscript(ctx context.Context, taskID, nodeID, projectID string) (editor.CommandResult, error) {
	task, err := e.Get(taskID)
	if err != nil {
		return editor.CommandResult{}, err
	}
	if task.ProjectID != projectID || !validVoiceSource(task.Input.Agent) {
		return editor.CommandResult{}, problem("workflow_input", "字幕任务不属于当前工程")
	}
	raw, err := e.reviewedReceipt(task, nodeID, "transcribe_audio")
	if err != nil {
		return editor.CommandResult{}, err
	}
	p, err := e.checkInput(task.Input)
	if err != nil {
		return editor.CommandResult{}, err
	}
	asset, err := e.transcriptionAsset(ctx, p, task.Input.Agent.VoiceSource)
	if err != nil {
		return editor.CommandResult{}, err
	}
	var receipt transcriptReceipt
	if json.Unmarshal(raw, &receipt) != nil || receipt.Result.AssetID != asset.ID || receipt.Result.SourceHash != asset.ContentSHA256 {
		return editor.CommandResult{}, errors.New("字幕回执与配音来源不一致")
	}
	return editor.TranscriptCommands(p, asset.ID, receipt.Result.Segments)
}

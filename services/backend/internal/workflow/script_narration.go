package workflow

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"
	"unicode/utf8"
)

// ScriptSource is immutable provenance for a derived voice task, not project state.
type ScriptSource struct {
	TaskID        string `json:"taskId"`
	Revision      int    `json:"revision"`
	NodeID        string `json:"nodeId"`
	ReceiptSHA256 string `json:"receiptSha256"`
	TextSHA256    string `json:"textSha256"`
}
type NarrationRequest struct {
	Revision   int     `json:"revision"`
	NodeID     string  `json:"nodeId"`
	RequestID  string  `json:"requestId"`
	ProviderID string  `json:"providerId"`
	Voice      string  `json:"voice"`
	Speed      float64 `json:"speed"`
}

func digest(data []byte) string {
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}
func sameReceipt(a, b json.RawMessage) bool {
	var left, right any
	if json.Unmarshal(a, &left) != nil || json.Unmarshal(b, &right) != nil {
		return false
	}
	x, _ := json.Marshal(left)
	y, _ := json.Marshal(right)
	return string(x) == string(y)
}

func validScriptSource(s *AgentSession) bool {
	if s.ScriptSource == nil {
		return true
	}
	p := s.ScriptSource
	return identifier.MatchString(p.TaskID) && identifier.MatchString(p.NodeID) && p.Revision > 0 &&
		isHexSHA(p.ReceiptSHA256) && p.TextSHA256 == digest([]byte(s.Article))
}
func isHexSHA(value string) bool {
	decoded, err := hex.DecodeString(value)
	return err == nil && len(decoded) == 32 && value == strings.ToLower(value)
}

// CreateNarration consumes only a successfully completed and directly reviewed
// generate_script receipt. It never calls a supplier or edits the timeline.
func (e *Engine) CreateNarration(sourceID string, req NarrationRequest) (Task, error) {
	source, err := e.Get(sourceID)
	if err != nil {
		return Task{}, err
	}
	if source.Revision != req.Revision {
		return Task{}, problem("workflow_conflict", "策划任务已变化，请刷新后再操作")
	}
	if source.State != Succeeded {
		return Task{}, problem("workflow_state", "请先完成脚本审核和策划报告")
	}
	var raw json.RawMessage
	for i, node := range source.Workflow.Nodes {
		if node.ID == req.NodeID && node.ToolID == "generate_script" && source.Steps[i].State == Succeeded {
			raw = source.Steps[i].Output
		}
	}
	var receipt struct {
		Result struct {
			Narration string `json:"narration"`
		} `json:"result"`
	}
	var normalized any
	if len(raw) == 0 || json.Unmarshal(raw, &normalized) != nil || e.tools["generate_script"].output.Validate(normalized) != nil || json.Unmarshal(raw, &receipt) != nil {
		return Task{}, problem("workflow_input", "未找到有效的视频脚本回执")
	}
	reviewed := false
	for i, node := range source.Workflow.Nodes {
		if node.Kind != "approval" || source.Steps[i].State != Succeeded {
			continue
		}
		var approval struct {
			Approved      bool                       `json:"approved"`
			ProjectSHA256 string                     `json:"projectSha256"`
			Checks        map[string]json.RawMessage `json:"checks"`
		}
		if json.Unmarshal(source.Steps[i].Output, &approval) != nil || !approval.Approved || approval.ProjectSHA256 != source.Input.ProjectSHA256 || !sameReceipt(approval.Checks[req.NodeID], raw) {
			continue
		}
		for _, record := range source.Approvals {
			if record.NodeID == node.ID && record.Decision == "approve" && record.OperatorID == source.OperatorID {
				reviewed = true
			}
		}
	}
	if !reviewed {
		return Task{}, problem("workflow_state", "该脚本没有与原回执匹配的人工审批")
	}
	text := receipt.Result.Narration
	if strings.TrimSpace(text) == "" || utf8.RuneCountInString(text) > 3000 {
		return Task{}, problem("workflow_input", "配音正文超过3000字或为空，请缩短脚本并重新审核；不会自动截断内容")
	}
	if !identifier.MatchString(req.ProviderID) {
		return Task{}, problem("workflow_input", "请选择已配置的语音服务")
	}
	session := &AgentSession{Mode: "copilot", Goal: "使用已审核脚本生成配音，试听审核后预览加入音轨", Article: text, ProviderID: req.ProviderID, TargetSeconds: 10, Voice: req.Voice, Speed: req.Speed,
		ScriptSource: &ScriptSource{source.ID, source.Revision, req.NodeID, digest(raw), digest([]byte(text))}}
	if !validVoiceSession(session) {
		return Task{}, problem("workflow_input", "请提供有效音色ID和0.25～4倍语速")
	}
	return e.createAtBaseline(CreateRequest{source.ProjectID, "voice-narration", 1, req.RequestID}, session, source.Input.ProjectSHA256)
}

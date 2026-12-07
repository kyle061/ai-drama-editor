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
	raw, err := e.reviewedReceipt(source, req.NodeID, "generate_script")
	if err != nil {
		return Task{}, err
	}
	var receipt struct {
		Result struct {
			Narration string `json:"narration"`
		} `json:"result"`
	}
	if json.Unmarshal(raw, &receipt) != nil {
		return Task{}, problem("workflow_input", "无效脚本回执")
	}
	text := receipt.Result.Narration
	if strings.TrimSpace(text) == "" || utf8.RuneCountInString(text) > 3000 {
		return Task{}, problem("workflow_input", "配音正文超过3000字或为空，请缩短脚本并重新审核；不会自动截断内容")
	}
	if !identifier.MatchString(req.ProviderID) {
		return Task{}, problem("workflow_input", "请选择已配置的语音服务")
	}
	mode := "copilot"
	if source.Input.Agent != nil && source.Input.Agent.Mode == "auto" {
		mode = "auto"
	}
	session := &AgentSession{Mode: mode, Goal: "使用已校验脚本生成配音", Article: text, ProviderID: req.ProviderID, TargetSeconds: 10, Voice: req.Voice, Speed: req.Speed,
		ScriptSource: &ScriptSource{source.ID, source.Revision, req.NodeID, digest(raw), digest([]byte(text))}}
	if !validVoiceSession(session) {
		return Task{}, problem("workflow_input", "请提供有效音色ID和0.25～4倍语速")
	}
	return e.createAtBaseline(CreateRequest{source.ProjectID, "voice-narration", 1, req.RequestID}, session, source.Input.ProjectSHA256)
}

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
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

const maxVoiceBytes = 16 << 20

type mediaCallKey struct{}

var voiceID = regexp.MustCompile(`^[a-zA-Z0-9_.:-]{1,100}$`)
var artifactID = regexp.MustCompile(`^call_[a-f0-9]{32}$`)

func validVoiceSession(s *AgentSession) bool {
	return s.Mode != "assistant" && utf8.RuneCountInString(s.Article) <= 3000 && strings.TrimSpace(s.Article) != "" && voiceID.MatchString(s.Voice) && s.Speed >= .25 && s.Speed <= 4 && !math.IsNaN(s.Speed) && !math.IsInf(s.Speed, 0)
}

type VoiceArtifact struct {
	ArtifactID string  `json:"artifactId"`
	SHA256     string  `json:"sha256"`
	Size       int64   `json:"size"`
	DurationMS float64 `json:"durationMs"`
	Format     string  `json:"format"`
	Voice      string  `json:"voice"`
	Speed      float64 `json:"speed"`
}
type voiceReceipt struct {
	Result     VoiceArtifact `json:"result"`
	ProviderID string        `json:"providerId"`
	Model      string        `json:"model"`
	Usage      any           `json:"usage"`
	CostUSD    any           `json:"costUSD"`
}

func voiceTool() (Tool, error) {
	input := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["text","voice","speed"],"properties":{"text":{"type":"string","minLength":1,"maxLength":3000},"voice":{"type":"string","pattern":"^[a-zA-Z0-9_.:-]{1,100}$"},"speed":{"type":"number","minimum":0.25,"maximum":4}}}`)
	output := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","providerId","model","usage","costUSD"],"properties":{"result":{"type":"object","additionalProperties":false,"required":["artifactId","sha256","size","durationMs","format","voice","speed"],"properties":{"artifactId":{"type":"string","pattern":"^call_[a-f0-9]{32}$"},"sha256":{"type":"string","pattern":"^[a-f0-9]{64}$"},"size":{"type":"integer","minimum":44,"maximum":16777216},"durationMs":{"type":"number","minimum":100,"maximum":300000},"format":{"const":"wav"},"voice":{"type":"string"},"speed":{"type":"number"}}},"providerId":{"type":"string"},"model":{"type":"string","minLength":1},"usage":{"type":"null"},"costUSD":{"type":"null"}}}`)
	in, err := compileSchema("voice-input.json", input)
	if err != nil {
		return Tool{}, err
	}
	out, err := compileSchema("voice-output.json", output)
	if err != nil {
		return Tool{}, err
	}
	return Tool{"generate_voice", "将正文合成为真实WAV配音，完整解码后供试听", "model_text_speech", input, output, 120000, "manual-only; maximum 3 task retries; no automatic fallback", in, out}, nil
}
func voiceDefinition() Definition {
	return Definition{ID: "voice-narration", Version: 1, Name: "文字配音", Description: "使用已配置的语音合成服务，生成真实WAV并试听审核；可预览确认后加入音频轨，不自动修改工程。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "voice", Label: "合成与解码配音", Kind: "tool", ToolID: "generate_voice", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "review", Label: "试听与审核配音", Kind: "approval", Needs: []string{"voice"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存配音报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}
func (e *Engine) mediaDirectory() (string, error) {
	dir := filepath.Join(e.directory, "production", "media")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil || real != dir {
		return "", errors.New("生成素材目录不能是符号链接")
	}
	return dir, nil
}
func (e *Engine) receiveVoice(ctx context.Context, response *http.Response, provider, voice string, speed float64) (json.RawMessage, error) {
	call, _ := ctx.Value(mediaCallKey{}).(string)
	model, err := url.PathUnescape(response.Header.Get("X-Auto-Studio-Model"))
	if !artifactID.MatchString(call) || err != nil || model == "" || utf8.RuneCountInString(model) > 200 || response.Header.Get("X-Auto-Studio-Provider") != provider || !strings.HasPrefix(response.Header.Get("Content-Type"), "audio/wav") {
		return nil, errors.New("配音回执缺少有效模型身份或WAV格式")
	}
	dir, err := e.mediaDirectory()
	if err != nil {
		return nil, err
	}
	temp, err := os.CreateTemp(dir, ".voice-*.tmp")
	if err != nil {
		return nil, err
	}
	defer os.Remove(temp.Name())
	defer temp.Close()
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(temp, hash), io.LimitReader(response.Body, maxVoiceBytes+1))
	if err != nil || size < 44 || size > maxVoiceBytes {
		return nil, errors.New("配音不可读或超过16MB")
	}
	if err = temp.Sync(); err != nil {
		return nil, err
	}
	if err = temp.Close(); err != nil {
		return nil, err
	}
	duration, err := editor.InspectVoice(ctx, temp.Name())
	if err != nil {
		return nil, err
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	file := filepath.Join(dir, call+".wav")
	if _, err = os.Lstat(file); !errors.Is(err, os.ErrNotExist) {
		return nil, errors.New("配音调用文件已存在，不覆盖已有结果")
	}
	if err = os.Rename(temp.Name(), file); err != nil {
		return nil, err
	}
	receipt := voiceReceipt{VoiceArtifact{call, hex.EncodeToString(hash.Sum(nil)), size, duration, "wav", voice, speed}, provider, model, nil, nil}
	encoded, err := json.Marshal(receipt)
	var value any
	if err == nil {
		err = json.Unmarshal(encoded, &value)
	}
	if err == nil {
		err = e.tools["generate_voice"].output.Validate(value)
	}
	if err != nil {
		_ = os.Remove(file)
		return nil, errors.New("配音结果不符合工具输出Schema")
	}
	return encoded, nil
}
func (e *Engine) discardVoice(output json.RawMessage) {
	var receipt voiceReceipt
	if json.Unmarshal(output, &receipt) == nil && artifactID.MatchString(receipt.Result.ArtifactID) {
		if dir, err := e.mediaDirectory(); err == nil {
			_ = os.Remove(filepath.Join(dir, receipt.Result.ArtifactID+".wav"))
		}
	}
}

// VoiceAudio resolves only a persisted successful tool output; callers supply no path.
func (e *Engine) VoiceAudio(taskID, nodeID string) (*os.File, error) {
	task, err := e.Get(taskID)
	if err != nil {
		return nil, err
	}
	for i, node := range task.Workflow.Nodes {
		if node.ID != nodeID || node.ToolID != "generate_voice" || task.Steps[i].State != Succeeded {
			continue
		}
		var receipt voiceReceipt
		if json.Unmarshal(task.Steps[i].Output, &receipt) == nil {
			return e.openVoiceArtifact(receipt.Result)
		}
		break
	}
	return nil, problem("workflow_missing", "配音结果缺失、未完成或已损坏")
}

func (e *Engine) openVoiceArtifact(artifact VoiceArtifact) (*os.File, error) {
	missing := problem("workflow_missing", "配音结果缺失、未完成或已损坏")
	if !artifactID.MatchString(artifact.ArtifactID) {
		return nil, missing
	}
	dir, err := e.mediaDirectory()
	if err != nil {
		return nil, err
	}
	file := filepath.Join(dir, artifact.ArtifactID+".wav")
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() != artifact.Size || info.Size() > maxVoiceBytes {
		return nil, missing
	}
	audio, err := os.Open(file)
	if err != nil {
		return nil, err
	}
	hash := sha256.New()
	_, err = io.Copy(hash, io.LimitReader(audio, maxVoiceBytes+1))
	if err != nil || hex.EncodeToString(hash.Sum(nil)) != artifact.SHA256 {
		audio.Close()
		return nil, missing
	}
	if _, err = audio.Seek(0, 0); err != nil {
		audio.Close()
		return nil, err
	}
	return audio, nil
}

package workflow

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const maxImageBytes = 16 << 20

type ImageArtifact struct {
	ArtifactID string `json:"artifactId"`
	SHA256     string `json:"sha256"`
	Size       int64  `json:"size"`
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	Format     string `json:"format"`
}
type imageReceipt struct {
	Result     ImageArtifact `json:"result"`
	ProviderID string        `json:"providerId"`
	Model      string        `json:"model"`
	Usage      any           `json:"usage"`
	CostUSD    any           `json:"costUSD"`
}

func validImageSession(s *AgentSession) bool {
	return s != nil && s.Mode != "assistant" && strings.TrimSpace(s.Article) != "" && utf8.RuneCountInString(s.Article)+utf8.RuneCountInString(s.Goal)+1 <= 8000
}
func imageTool() (Tool, error) {
	input := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["prompt"],"properties":{"prompt":{"type":"string","minLength":1,"maxLength":8000}}}`)
	output := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","providerId","model","usage","costUSD"],"properties":{"result":{"type":"object","additionalProperties":false,"required":["artifactId","sha256","size","width","height","format"],"properties":{"artifactId":{"type":"string","pattern":"^call_[a-f0-9]{32}$"},"sha256":{"type":"string","pattern":"^[a-f0-9]{64}$"},"size":{"type":"integer","minimum":32,"maximum":16777216},"width":{"const":1024},"height":{"const":1024},"format":{"const":"png"}}},"providerId":{"type":"string"},"model":{"type":"string","minLength":1},"usage":{"type":["object","null"]},"costUSD":{"type":"null"}}}`)
	in, err := compileSchema("image-input.json", input)
	if err != nil {
		return Tool{}, err
	}
	out, err := compileSchema("image-output.json", output)
	if err != nil {
		return Tool{}, err
	}
	return Tool{"generate_image", "使用已授权GPT图像模型生成单张PNG，解码后审核", "model_text_image", input, output, 120000, "manual-only; maximum 3 task retries; no automatic fallback", in, out}, nil
}
func imageDefinition() Definition {
	return Definition{ID: "gpt-image", Version: 1, Name: "GPT图像素材", Description: "文字描述生成1024×1024 PNG，审核后可预览加入视频轨；不是自动成片或视频生成。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "image", Label: "生成与解码图像", Kind: "tool", ToolID: "generate_image", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "review", Label: "核对与审核图像", Kind: "approval", Needs: []string{"image"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存图像报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}
func (e *Engine) receiveImage(ctx context.Context, response *http.Response, session *AgentSession) (json.RawMessage, error) {
	call, _ := ctx.Value(mediaCallKey{}).(string)
	model, err := url.PathUnescape(response.Header.Get("X-Auto-Studio-Model"))
	if !artifactID.MatchString(call) || err != nil || !strings.HasPrefix(model, "gpt-image-") || utf8.RuneCountInString(model) > 200 || response.Header.Get("X-Auto-Studio-Provider") != session.ProviderID || !strings.HasPrefix(response.Header.Get("Content-Type"), "image/png") {
		return nil, errors.New("图像回执缺少有效模型身份或PNG格式")
	}
	usageText, err := url.PathUnescape(response.Header.Get("X-Auto-Studio-Usage"))
	var usage any
	if err != nil || len(usageText) > 4096 || json.Unmarshal([]byte(usageText), &usage) != nil {
		return nil, errors.New("图像用量回执无效")
	}
	dir, err := e.mediaDirectory()
	if err != nil {
		return nil, err
	}
	temp, err := os.CreateTemp(dir, ".image-*.tmp")
	if err != nil {
		return nil, err
	}
	defer os.Remove(temp.Name())
	defer temp.Close()
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(temp, hash), io.LimitReader(response.Body, maxImageBytes+1))
	if err != nil || size < 32 || size > maxImageBytes {
		return nil, errors.New("图像不可读或超过16MB")
	}
	if _, err = temp.Seek(0, 0); err != nil {
		return nil, err
	}
	config, err := png.DecodeConfig(temp)
	if err != nil || config.Width != 1024 || config.Height != 1024 {
		return nil, errors.New("服务未返回1024×1024 PNG图像")
	}
	if _, err = temp.Seek(0, 0); err != nil {
		return nil, err
	}
	if _, err = png.Decode(temp); err != nil {
		return nil, errors.New("PNG图像完整解码失败")
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	if err = temp.Sync(); err != nil {
		return nil, err
	}
	if err = temp.Close(); err != nil {
		return nil, err
	}
	file := filepath.Join(dir, call+".png")
	if _, err = os.Lstat(file); !errors.Is(err, os.ErrNotExist) {
		return nil, errors.New("图像调用文件已存在，不覆盖已有结果")
	}
	if err = os.Rename(temp.Name(), file); err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(imageReceipt{ImageArtifact{call, hex.EncodeToString(hash.Sum(nil)), size, config.Width, config.Height, "png"}, session.ProviderID, model, usage, nil})
	var value any
	if err == nil {
		err = json.Unmarshal(encoded, &value)
	}
	if err == nil {
		err = e.tools["generate_image"].output.Validate(value)
	}
	if err != nil {
		_ = os.Remove(file)
		return nil, errors.New("图像结果不符合工具Schema")
	}
	return encoded, nil
}
func (e *Engine) discardImage(output json.RawMessage) {
	var receipt imageReceipt
	if json.Unmarshal(output, &receipt) == nil && artifactID.MatchString(receipt.Result.ArtifactID) {
		if dir, err := e.mediaDirectory(); err == nil {
			_ = os.Remove(filepath.Join(dir, receipt.Result.ArtifactID+".png"))
		}
	}
}
func (e *Engine) ImageMedia(taskID, nodeID string) (*os.File, error) {
	task, err := e.Get(taskID)
	if err != nil {
		return nil, err
	}
	for i, node := range task.Workflow.Nodes {
		if node.ID != nodeID || node.ToolID != "generate_image" || task.Steps[i].State != Succeeded {
			continue
		}
		var receipt imageReceipt
		if json.Unmarshal(task.Steps[i].Output, &receipt) != nil || !artifactID.MatchString(receipt.Result.ArtifactID) {
			break
		}
		dir, err := e.mediaDirectory()
		if err != nil {
			return nil, err
		}
		file := filepath.Join(dir, receipt.Result.ArtifactID+".png")
		info, err := os.Lstat(file)
		if err != nil || !info.Mode().IsRegular() || info.Size() != receipt.Result.Size || info.Size() > maxImageBytes {
			break
		}
		image, err := os.Open(file)
		if err != nil {
			return nil, err
		}
		hash := sha256.New()
		_, err = io.Copy(hash, image)
		if err != nil || hex.EncodeToString(hash.Sum(nil)) != receipt.Result.SHA256 {
			image.Close()
			break
		}
		if _, err = image.Seek(0, 0); err != nil {
			image.Close()
			return nil, err
		}
		return image, nil
	}
	return nil, problem("workflow_missing", "图像结果缺失、未完成或已损坏")
}

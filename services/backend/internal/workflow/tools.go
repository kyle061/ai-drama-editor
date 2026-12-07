package workflow

import (
	"auto-studio/backend/internal/editor"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"
)

type Tool struct {
	ID            string          `json:"id"`
	Description   string          `json:"description"`
	Permission    string          `json:"permission"`
	InputSchema   json.RawMessage `json:"inputSchema"`
	OutputSchema  json.RawMessage `json:"outputSchema"`
	TimeoutMS     int             `json:"timeoutMs"`
	RetryPolicy   string          `json:"retryPolicy"`
	input, output *jsonschema.Schema
}
type AgentSession struct {
	ID            string             `json:"id"`
	Mode          string             `json:"mode"`
	Goal          string             `json:"goal"`
	Article       string             `json:"article"`
	ProviderID    string             `json:"providerId"`
	TargetSeconds int                `json:"targetSeconds"`
	Voice         string             `json:"voice,omitempty"`
	Speed         float64            `json:"speed,omitempty"`
	ScriptSource  *ScriptSource      `json:"scriptSource,omitempty"`
	VoiceSource   *VoiceSource       `json:"voiceSource,omitempty"`
	Production    *ArticleProduction `json:"articleProduction,omitempty"`
}
type AgentRequest struct {
	WorkflowID      string  `json:"workflowId,omitempty"`
	Version         int     `json:"version,omitempty"`
	ProjectID       string  `json:"projectId"`
	RequestID       string  `json:"requestId"`
	Mode            string  `json:"mode"`
	Goal            string  `json:"goal"`
	Article         string  `json:"article"`
	ProviderID      string  `json:"providerId"`
	TargetSeconds   int     `json:"targetSeconds"`
	Voice           string  `json:"voice,omitempty"`
	Speed           float64 `json:"speed,omitempty"`
	VoiceProviderID string  `json:"voiceProviderId,omitempty"`
	ASRProviderID   string  `json:"asrProviderId,omitempty"`
	Language        string  `json:"language,omitempty"`
	TechTitle       bool    `json:"techTitle,omitempty"`
	TechFlow        bool    `json:"techFlow,omitempty"`
	SourceNarration bool    `json:"sourceNarration,omitempty"`
	BackgroundMusic bool    `json:"backgroundMusic,omitempty"`
}
type ToolInvocation struct {
	ID         string `json:"id"`
	ToolID     string `json:"toolId"`
	Permission string `json:"permission"`
}
type bridge struct{ URL, Token string }

var agentInputSchema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["article","goal","targetSeconds","dependencies"],"properties":{"article":{"type":"string","minLength":1,"maxLength":50000},"goal":{"type":"string","maxLength":2000},"targetSeconds":{"type":"integer","minimum":10,"maximum":300},"dependencies":{"type":"object"}}}`)
var schemas = map[string]string{
	"generate_publish_copy": `{"type":"object","additionalProperties":false,"required":["title","description","hashtags","coverText"],"properties":{"title":{"type":"string","minLength":1,"maxLength":120},"description":{"type":"string","minLength":1,"maxLength":2000},"hashtags":{"type":"array","minItems":1,"maxItems":10,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":40,"pattern":"^[^\\s#]+$"}},"coverText":{"type":"string","minLength":1,"maxLength":40}}}`,
	"generate_script":       `{"type":"object","additionalProperties":false,"required":["title","summary","narration","segments"],"properties":{"title":{"type":"string","minLength":1,"maxLength":120},"summary":{"type":"string","minLength":1,"maxLength":2000},"narration":{"type":"string","minLength":1,"maxLength":15000},"segments":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["id","text","visual","durationMs"],"properties":{"id":{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,50}$"},"text":{"type":"string","minLength":1,"maxLength":2000},"visual":{"type":"string","minLength":1,"maxLength":2000},"durationMs":{"type":"integer","minimum":1000,"maximum":60000}}}}}}`,
	"generate_storyboard":   `{"type":"object","additionalProperties":false,"required":["summary","shots"],"properties":{"summary":{"type":"string","minLength":1,"maxLength":2000},"shots":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["segmentId","description","narration","durationMs"],"properties":{"segmentId":{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,50}$"},"description":{"type":"string","minLength":1,"maxLength":2000},"narration":{"type":"string","minLength":1,"maxLength":2000},"durationMs":{"type":"integer","minimum":1000,"maximum":60000}}}}}}`,
}

func compileSchema(name string, raw json.RawMessage) (*jsonschema.Schema, error) {
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, err
	}
	c := jsonschema.NewCompiler()
	if err := c.AddResource(name, value); err != nil {
		return nil, err
	}
	return c.Compile(name)
}
func toolRegistry() (map[string]Tool, error) {
	out := map[string]Tool{}
	for id, body := range schemas {
		output := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","providerId","model","usage","costUSD"],"properties":{"result":` + body + `,"providerId":{"type":"string"},"model":{"type":"string","minLength":1},"usage":{"type":["object","null"]},"costUSD":{"type":"null"}}}`)
		in, err := compileSchema(id+"-input.json", agentInputSchema)
		if err != nil {
			return nil, err
		}
		result, err := compileSchema(id+"-output.json", output)
		if err != nil {
			return nil, err
		}
		description := "生成可编辑视频脚本"
		if id == "generate_storyboard" {
			description = "读取已保存脚本并生成分镜"
		}
		if id == "generate_publish_copy" {
			description = "依据操作者提供的内容生成标题、简介、标签和封面文字，审核后导出，不对外发布"
		}
		out[id] = Tool{id, description, "model_text", agentInputSchema, output, 120000, "manual-only; maximum 3 task retries; no automatic fallback", in, result}
	}
	voice, err := voiceTool()
	if err != nil {
		return nil, err
	}
	out[voice.ID] = voice
	image, err := imageTool()
	if err != nil {
		return nil, err
	}
	out[image.ID] = image
	transcript, err := transcriptionTool()
	if err != nil {
		return nil, err
	}
	out[transcript.ID] = transcript
	edit, err := editorPlanningTool()
	if err != nil {
		return nil, err
	}
	out[edit.ID] = edit
	match, err := articleMatchingTool()
	if err != nil {
		return nil, err
	}
	out[match.ID] = match
	return out, nil
}
func (e *Engine) Tools() []Tool {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := []Tool{}
	for _, id := range []string{"generate_script", "generate_storyboard", "generate_voice", "generate_publish_copy", "generate_image", "transcribe_audio", "plan_editor_edit", articleMatchTool} {
		out = append(out, e.tools[id])
	}
	return out
}

// ConfigureBridge accepts only a private loopback transport; it is never saved in task records.
func (e *Engine) ConfigureBridge(address, token string) error {
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.Port() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "/internal/production-tool" || len(token) < 32 {
		return problem("workflow_input", "无效的本机 Agent 传输")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.bridge = &bridge{address, token}
	return nil
}
func (e *Engine) CreateAgent(req AgentRequest) (Task, error) {
	if req.Mode != "assistant" && req.Mode != "copilot" && req.Mode != "auto" {
		return Task{}, problem("workflow_input", "请选择有效自动化模式")
	}
	if len(strings.TrimSpace(req.Article)) == 0 || utf8.RuneCountInString(req.Article) > 50000 || utf8.RuneCountInString(req.Goal) > 2000 || !identifier.MatchString(req.ProviderID) || req.TargetSeconds < 10 || req.TargetSeconds > 300 {
		return Task{}, problem("workflow_input", "文章、目标、模型服务或时长无效")
	}
	session := &AgentSession{Mode: req.Mode, Goal: req.Goal, Article: req.Article, ProviderID: req.ProviderID, TargetSeconds: req.TargetSeconds, Voice: req.Voice, Speed: req.Speed}
	if req.WorkflowID == "" {
		req.WorkflowID = "article-planning"
	}
	if req.Version == 0 {
		req.Version = 1
	}
	create := CreateRequest{req.ProjectID, req.WorkflowID, req.Version, req.RequestID}
	if req.WorkflowID == articleProductionID {
		if req.SourceNarration {
			if _, err := articleSourceParagraphs(req.Article); err != nil {
				return Task{}, problem("workflow_input", err.Error())
			}
		}
		d := articleProductionDefinition()
		switch req.Version {
		case 2:
			d = articleDeliveryDefinition()
		case 3:
			d = articleMatchingDefinition()
		}
		session.Production = &ArticleProduction{VoiceProviderID: req.VoiceProviderID, ASRProviderID: req.ASRProviderID, Language: req.Language, AutoDeliver: req.Version >= 2, MatchImages: req.Version == 3, TechTitle: req.TechTitle, TechFlow: req.TechFlow, SourceNarration: req.SourceNarration, BackgroundMusic: req.BackgroundMusic}
		if req.Version != d.Version || !validArticleProduction(d, session) || !articleProductionEnabled() {
			return Task{}, problem("workflow_input", "文章生产未启用，或自动模式、动效、配音、转写服务与语言配置无效")
		}
		return e.createConfigured(create, session, "", nil, &d)
	}
	if req.VoiceProviderID != "" || req.ASRProviderID != "" || req.Language != "" || req.TechTitle || req.TechFlow || req.SourceNarration || req.BackgroundMusic {
		return Task{}, problem("workflow_input", "请选择文章生产流程以指定配音和转写服务")
	}
	return e.create(create, session)
}
func articleDefinition() Definition {
	return Definition{ID: "article-planning", Version: 1, Name: "文章策划与分镜", Description: "经已绑定模型生成脚本与分镜，审核后保存策划报告。尚不生成配音或视频。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "script", Label: "生成视频脚本", Kind: "tool", ToolID: "generate_script", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "storyboard", Label: "生成分镜", Kind: "tool", ToolID: "generate_storyboard", Needs: []string{"script"}, TimeoutMS: 120000},
		{ID: "review", Label: "审核脚本与分镜", Kind: "approval", Needs: []string{"script", "storyboard"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存策划报告", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}
func (e *Engine) executeTool(ctx context.Context, node Node, input Input, deps map[string]json.RawMessage) (json.RawMessage, error) {
	if input.Editor != nil {
		if node.ToolID == "transcribe_audio" {
			return e.executeEditorTranscription(ctx, node, input)
		}
		return e.executeEditorPlanning(ctx, node, input, deps)
	}
	tool, ok := e.tools[node.ToolID]
	if !ok || input.Agent == nil {
		return nil, errors.New("未授权 Agent 工具调用")
	}
	p, err := e.checkInput(input)
	if err != nil {
		return nil, err
	}
	session := input.Agent
	if session.Mode != "assistant" && session.Mode != "copilot" && session.Mode != "auto" {
		return nil, errors.New("Agent 会话模式无效")
	}
	if session.Production != nil && session.Production.SourceNarration && tool.ID == "generate_script" {
		return e.articleSourceScript(p.Name, session)
	}
	params := map[string]any{"article": session.Article, "goal": session.Goal, "targetSeconds": session.TargetSeconds, "dependencies": deps}
	provider := session.ProviderID
	if session.Production != nil {
		provider = session.productionProvider(node)
	}
	var reviewedPlan map[string]json.RawMessage
	if tool.ID == articleMatchTool || tool.ID == "generate_voice" && session.Production != nil && session.Production.Paragraph == nil {
		var review struct {
			Approved bool                       `json:"approved"`
			Checks   map[string]json.RawMessage `json:"checks"`
		}
		if json.Unmarshal(deps["review-plan"], &review) != nil || !review.Approved {
			return nil, errors.New("脚本与分镜尚未通过自动校验")
		}
		reviewedPlan = review.Checks
	}
	var matchShots []articleMatchShot
	var matchFrames []articleMatchFrame
	if tool.ID == articleMatchTool {
		if session.Production == nil || !session.Production.MatchImages {
			return nil, errors.New("文章选图任务未获授权")
		}
		matchShots, err = articleMatchShots(reviewedPlan["storyboard"])
		if err != nil {
			return nil, err
		}
		matchFrames, err = articleMatchFrames(ctx, p)
		if err != nil {
			return nil, err
		}
		params = map[string]any{"projectId": p.ID, "shots": matchShots, "frames": matchFrames}
	}
	var asset editor.Asset
	if tool.ID == "generate_voice" {
		text := session.Article
		if session.Production != nil && session.Production.Paragraph == nil {
			script, err := checkedArticleScript(reviewedPlan["script"])
			if err != nil {
				return nil, err
			}
			if !session.Production.SourceNarration {
				text = script.Result.Narration
			}
		}
		params = map[string]any{"text": text, "voice": session.Voice, "speed": session.Speed}
	}
	if tool.ID == "transcribe_audio" {
		var language string
		if session.Production != nil {
			var cleanup func()
			slotMS := int64(0)
			if paragraph := session.Production.Paragraph; paragraph != nil {
				slotMS = paragraph.EndMS - paragraph.StartMS
			}
			asset, cleanup, err = e.prepareArticleTranscription(ctx, p, deps["voice"], slotMS)
			if err != nil {
				return nil, err
			}
			defer cleanup()
			language = session.Production.Language
		} else {
			if !validVoiceSource(session) {
				return nil, errors.New("转写任务缺少有效配音来源")
			}
			asset, err = e.transcriptionAsset(ctx, p, session.VoiceSource)
			if err != nil {
				return nil, err
			}
			language = session.VoiceSource.Language
		}
		params = map[string]any{"projectId": p.ID, "assetId": asset.ID, "mediaPath": asset.Path, "sourceHash": asset.ContentSHA256, "language": language}
		if session.Production != nil && session.Production.SourceNarration {
			params["wordTimings"] = true
		}
	}
	if tool.ID == "generate_image" {
		if !validImageSession(session) {
			return nil, errors.New("图像生成需要Copilot/Auto模式及不超过8000字的描述与要求")
		}
		params = map[string]any{"prompt": strings.TrimSpace(session.Article + "\n" + session.Goal)}
	}
	encoded, _ := json.Marshal(params)
	var normalized any
	_ = json.Unmarshal(encoded, &normalized)
	if err := tool.input.Validate(normalized); err != nil {
		return nil, errors.New("Agent 工具输入不符合 Schema")
	}
	response, err := e.requestTool(ctx, tool.ID, provider, params)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if tool.ID == "generate_voice" && response.StatusCode == 200 {
		return e.receiveVoice(ctx, response, provider, session.Voice, session.Speed)
	}
	if tool.ID == "generate_image" && response.StatusCode == 200 {
		return e.receiveImage(ctx, response, session)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, (64<<10)+1))
	if err != nil || len(data) > 64<<10 {
		return nil, errors.New("工具响应不可读或超过 64KB")
	}
	if response.StatusCode != 200 {
		var failure struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(data, &failure)
		if failure.Error == "" {
			failure.Error = fmt.Sprintf("模型工具执行失败（%d）", response.StatusCode)
		}
		return data, errors.New(failure.Error)
	}
	var value any
	if json.Unmarshal(data, &value) != nil || tool.output.Validate(value) != nil {
		return data, errors.New("模型结果不符合工具输出 Schema；已保留回执，请人工检查后选择是否重试")
	}
	if tool.ID == articleMatchTool {
		if _, err := readArticleMatch(data, matchShots, matchFrames); err != nil {
			return data, err
		}
	}
	if session.Production != nil {
		if reply, ok := value.(map[string]any); !ok || reply["providerId"] != provider {
			return data, errors.New("工具回执与所选服务不一致")
		}
		if err := validateArticleTool(tool.ID, data, deps); err != nil {
			return data, err
		}
	}
	if tool.ID == "transcribe_audio" {
		var receipt transcriptReceipt
		_ = json.Unmarshal(data, &receipt)
		if receipt.Result.AssetID != asset.ID || receipt.Result.SourceHash != asset.ContentSHA256 {
			return data, errors.New("转写结果与已保存的配音来源不符")
		}
		p, err := e.checkInput(input)
		if err != nil {
			return data, err
		}
		if session.Production == nil {
			if _, err = e.transcriptionAsset(ctx, p, session.VoiceSource); err != nil {
				return data, err
			}
		}
		for _, segment := range receipt.Result.Segments {
			if segment.EndMS <= segment.StartMS || segment.EndMS > asset.DurationMS+1 || !transcriptLanguage.MatchString(segment.Language) || strings.TrimSpace(segment.Text) == "" {
				return data, errors.New("转写字幕时间戳、语言或正文无效")
			}
		}
		if session.Production != nil && session.Production.SourceNarration {
			if _, err := articleSourceCaptions(session.Article, receipt.Result.Segments); err != nil {
				return data, err
			}
		}
	}
	return data, nil
}

func (e *Engine) requestTool(ctx context.Context, toolID, providerID string, params any) (*http.Response, error) {
	e.mu.Lock()
	transport := e.bridge
	e.mu.Unlock()
	if transport == nil {
		return nil, errors.New("Agent模型传输未就绪，请重新打开应用")
	}
	body, err := json.Marshal(map[string]any{"toolId": toolID, "providerId": providerID, "input": params})
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, "POST", transport.URL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+transport.Token)
	request.Header.Set("Content-Type", "application/json")
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return nil, errors.New("模型连接中断或任务已停止；响应状态未知，不会自动重发")
	}
	return response, nil
}

package workflow

import (
	"encoding/json"
	"strings"
	"unicode"
)

// PublishCopy is publication text only, not proof of video analysis or a cover image.
type PublishCopy struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Hashtags    []string `json:"hashtags"`
	CoverText   string   `json:"coverText"`
}

func publicationDefinition() Definition {
	return Definition{ID: "publish-copy", Version: 1, Name: "发布文案", Description: "按提供的脚本或内容说明生成标题、简介、标签和封面文字；支持人工校对，批准后下载。不会读取视频内容或对外发布，不生成封面图片。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "copy", Label: "生成发布文案", Kind: "tool", ToolID: "generate_publish_copy", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "review", Label: "校对发布文案", Kind: "approval", Needs: []string{"copy"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存已审核文案", Kind: "report", Needs: []string{"review"}, TimeoutMS: 10000},
	}}
}

// Keep the original model receipt intact; a corrected copy is saved only in the
// approval output together with its source node and existing audit record.
func (e *Engine) reviewedPublication(t Task, index int, edited *PublishCopy) (map[string]any, error) {
	var original *PublishCopy
	source := ""
	for _, dep := range t.Workflow.Nodes[index].Needs {
		for _, node := range t.Workflow.Nodes {
			if node.ID != dep || node.Kind != "tool" || node.ToolID != "generate_publish_copy" {
				continue
			}
			if source != "" {
				return nil, problem("workflow_input", "一次审核只能关联一份发布文案")
			}
			var receipt struct {
				Result *PublishCopy `json:"result"`
			}
			if json.Unmarshal(t.Steps[index].Input[dep], &receipt) != nil || receipt.Result == nil {
				return nil, problem("workflow_input", "缺少有效的发布文案回执")
			}
			source, original = dep, receipt.Result
		}
	}
	if source == "" {
		if edited != nil {
			return nil, problem("workflow_input", "当前审核不是发布文案审核")
		}
		return nil, nil
	}
	copy := original
	if edited != nil {
		copy = edited
	}
	encoded, _ := json.Marshal(map[string]any{"result": copy, "providerId": "review", "model": "human-review", "usage": nil, "costUSD": nil})
	var value any
	_ = json.Unmarshal(encoded, &value)
	if e.tools["generate_publish_copy"].output.Validate(value) != nil || strings.TrimSpace(copy.Title) == "" || strings.TrimSpace(copy.Description) == "" || strings.TrimSpace(copy.CoverText) == "" {
		return nil, problem("workflow_input", "标题需1～120字、简介1～2000字、封面文字1～40字；标签1～10个且不重复、不含空白或#")
	}
	for _, tag := range copy.Hashtags {
		if strings.ContainsFunc(tag, unicode.IsSpace) {
			return nil, problem("workflow_input", "标签不能包含空白字符")
		}
	}
	return map[string]any{"publishCopy": copy, "sourceNodeId": source, "humanEdited": edited != nil}, nil
}

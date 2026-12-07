package workflow

import (
	"auto-studio/backend/internal/editor"
	"encoding/json"
	"errors"
	"math"
	"strings"
)

type ArticleParagraphSource struct {
	ParentTaskID string `json:"parentTaskId"`
	OperationID  string `json:"operationId"`
	SegmentID    string `json:"segmentId"`
	StartMS      int64  `json:"startMs"`
	EndMS        int64  `json:"endMs"`
}

const articleParagraphVersion = 4

func validParagraphSource(source ArticleParagraphSource) bool {
	return identifier.MatchString(source.ParentTaskID) && identifier.MatchString(source.OperationID) &&
		identifier.MatchString(source.SegmentID) && source.StartMS >= 0 &&
		source.EndMS-source.StartMS >= minimumAssemblyShotMS && source.EndMS <= 300000
}

type ArticleParagraph struct {
	SegmentID string `json:"segmentId"`
	Text      string `json:"text"`
	StartMS   int64  `json:"startMs"`
	EndMS     int64  `json:"endMs"`
}

type articleParagraphOptions struct {
	ProjectSHA256 string             `json:"projectSha256"`
	OperationID   string             `json:"operationId"`
	Paragraphs    []ArticleParagraph `json:"paragraphs"`
}

type ArticleParagraphRequest struct {
	RequestID     string `json:"requestId"`
	ProjectSHA256 string `json:"projectSha256"`
	SegmentID     string `json:"segmentId"`
	Text          string `json:"text"`
}

func articleParagraphDefinition() Definition {
	return Definition{ID: articleProductionID, Version: articleParagraphVersion, Name: "重配一段讲解", Description: "更新选定段落的旁白和字幕，沿用原分镜时长并导出成片。", Nodes: []Node{
		{ID: "project", Label: "核对段落与工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "voice", Label: "重配选中段落", Kind: "tool", ToolID: "generate_voice", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "transcript", Label: "校对新旁白时间戳", Kind: "tool", ToolID: "transcribe_audio", Needs: []string{"voice"}, TimeoutMS: 120000},
		{ID: "review-media", Label: "校验新配音与字幕", Kind: "approval", Needs: []string{"voice", "transcript"}, TimeoutMS: 10000},
		{ID: "assembly", Label: "保存重配段落", Kind: articleAssemblyKind, Needs: []string{"review-media"}, TimeoutMS: 120000},
		{ID: "export", Label: "导出并检查成片", Kind: articleExportKind, Needs: []string{"assembly"}, TimeoutMS: articleExportTimeout},
	}}
}

func paragraphOptions(p editor.Project, task Task) (articleParagraphOptions, error) {
	result := articleParagraphOptions{}
	if !validArticleProduction(task.Workflow, task.Input.Agent) || !task.Input.Agent.Production.SourceNarration ||
		!task.Input.Agent.Production.AutoDeliver || task.ProjectID != p.ID || task.State != Succeeded {
		return result, problem("workflow_state", "请从已完成的原稿讲解成片重配段落")
	}
	active, history := editor.CurrentArticleAssembly(p)
	if history == nil || active.TaskID != task.ID {
		return result, problem("workflow_stale", "讲解时间线已变化，请恢复到这次自动成片后再重配段落")
	}
	result.OperationID = active.OperationID
	var record struct {
		ProductionSource struct {
			Shots       []AssemblySelection        `json:"shots"`
			VoiceTiming *editor.ArticleVoiceTiming `json:"voiceTiming"`
			Paragraphs  []ArticleParagraph         `json:"paragraphs"`
		} `json:"productionSource"`
	}
	if err := json.Unmarshal(history.Operations[0].Parameters, &record); err != nil {
		return result, errors.New("无法读取讲解段落回执")
	}
	source := record.ProductionSource
	if task.Input.Agent.Production.Paragraph != nil {
		result.Paragraphs = source.Paragraphs
		if !validParagraphSlots(result.Paragraphs) {
			return result, errors.New("现有讲解段落记录无效")
		}
		return result, nil
	}
	lines, err := articleSourceParagraphs(task.Input.Agent.Article)
	if err != nil || source.VoiceTiming == nil || len(source.VoiceTiming.Anchors) != len(lines)-1 {
		return result, problem("workflow_input", "段落切点需要完整的转写时间戳；请用支持逐词时间的服务生成讲解")
	}
	anchors := source.VoiceTiming.Anchors
	var at int64
	for _, shot := range source.Shots {
		index := len(result.Paragraphs) - 1
		if index < 0 || result.Paragraphs[index].SegmentID != shot.SegmentID {
			if index+1 >= len(lines) || index >= 0 && (anchors[index].SegmentID != shot.SegmentID || anchors[index].AtMS != at) {
				return result, errors.New("现有画面切点与讲解段落回执不符")
			}
			result.Paragraphs = append(result.Paragraphs, ArticleParagraph{SegmentID: shot.SegmentID, Text: lines[index+1], StartMS: at})
			index++
		}
		at += shot.DurationMS
		result.Paragraphs[index].EndMS = at
	}
	if len(result.Paragraphs) != len(lines) || !validParagraphSlots(result.Paragraphs) {
		return result, errors.New("已保存的段落与工程范围不一致")
	}
	return result, nil
}

func validParagraphSlots(slots []ArticleParagraph) bool {
	if len(slots) == 0 || len(slots) > 20 {
		return false
	}
	seen := map[string]bool{}
	var cursor int64
	for _, slot := range slots {
		lines, err := articleSourceParagraphs(slot.Text)
		if err != nil || len(lines) != 1 || !identifier.MatchString(slot.SegmentID) || seen[slot.SegmentID] ||
			slot.StartMS != cursor || slot.EndMS-cursor < minimumAssemblyShotMS || slot.EndMS > 300000 {
			return false
		}
		seen[slot.SegmentID] = true
		cursor = slot.EndMS
	}
	return true
}

func (e *Engine) ArticleParagraphs(taskID string) (articleParagraphOptions, error) {
	task, err := e.Get(taskID)
	if err != nil {
		return articleParagraphOptions{}, err
	}
	p, base, err := readProject(e.directory, task.ProjectID)
	if err != nil {
		return articleParagraphOptions{}, err
	}
	options, err := paragraphOptions(p, task)
	options.ProjectSHA256 = base.ProjectSHA256
	return options, err
}

func (e *Engine) CreateArticleParagraph(taskID string, req ArticleParagraphRequest) (Task, error) {
	if !articleProductionEnabled() {
		return Task{}, problem("workflow_state", "文章生产入口已关闭")
	}
	parent, err := e.Get(taskID)
	if err != nil {
		return Task{}, err
	}
	p, base, err := readProject(e.directory, parent.ProjectID)
	if err != nil {
		return Task{}, err
	}
	if base.ProjectSHA256 != req.ProjectSHA256 {
		return Task{}, problem("workflow_stale", "讲解工程已变化，请刷新段落后再试")
	}
	options, err := paragraphOptions(p, parent)
	if err != nil {
		return Task{}, err
	}
	text := strings.TrimSpace(req.Text)
	lines, err := articleSourceParagraphs(text)
	if err != nil || len(lines) != 1 {
		return Task{}, problem("workflow_input", "单段重配需填写一段可朗读文字，最多 2000 字")
	}
	for _, slot := range options.Paragraphs {
		if slot.SegmentID != req.SegmentID {
			continue
		}
		if slot.Text == text {
			return Task{}, problem("workflow_input", "段落正文没有变化")
		}
		replacement := ArticleParagraphSource{ParentTaskID: taskID, OperationID: options.OperationID, SegmentID: slot.SegmentID, StartMS: slot.StartMS, EndMS: slot.EndMS}
		if _, err := e.paragraphTarget(p, replacement); err != nil {
			return Task{}, err
		}
		old := parent.Input.Agent
		session := &AgentSession{
			Mode: "auto", Goal: "更新选中的讲解段落", Article: text, ProviderID: old.ProviderID,
			TargetSeconds: old.TargetSeconds, Voice: old.Voice, Speed: old.Speed,
			Production: &ArticleProduction{
				VoiceProviderID: old.productionProvider(Node{ID: "voice", ToolID: "generate_voice"}),
				ASRProviderID:   old.productionProvider(Node{ID: "transcript", ToolID: "transcribe_audio"}),
				Language:        old.Production.Language, AutoDeliver: true, SourceNarration: true, Paragraph: &replacement,
			},
		}
		definition := articleParagraphDefinition()
		return e.createConfigured(CreateRequest{p.ID, definition.ID, definition.Version, req.RequestID}, session, req.ProjectSHA256, nil, &definition)
	}
	return Task{}, problem("workflow_input", "在讲解成片中找不到所选段落")
}

func (e *Engine) paragraphTarget(p editor.Project, source ArticleParagraphSource) (editor.Clip, error) {
	if !validParagraphSource(source) || editor.AppliedArticleOperation(p, source.ParentTaskID) != source.OperationID {
		return editor.Clip{}, problem("workflow_stale", "原讲解段落已变化")
	}
	clip, err := editor.ArticleNarrationClip(p, float64(source.StartMS), float64(source.EndMS))
	if err != nil {
		return editor.Clip{}, problem("workflow_input", err.Error())
	}
	return clip, nil
}

func articleParagraphTempo(duration float64, slot int64) (float64, error) {
	if duration <= float64(slot) {
		return 1, nil
	}
	tempo := (duration + 35) / float64(slot)
	if tempo > 1.35 || math.IsNaN(tempo) {
		return 0, errors.New("新配音超出段落时长，请缩短这段讲解后再重配")
	}
	return tempo, nil
}

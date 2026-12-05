package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	articleProductionID  = "article-production"
	articleAssemblyKind  = "article_assembly"
	articleExportKind    = "article_export"
	articleExportTimeout = 20 * 60 * 1000
)

type ArticleProduction struct {
	VoiceProviderID string                  `json:"voiceProviderId"`
	ASRProviderID   string                  `json:"asrProviderId"`
	Language        string                  `json:"language"`
	AutoDeliver     bool                    `json:"autoDeliver,omitempty"`
	MatchImages     bool                    `json:"matchImages,omitempty"`
	TechTitle       bool                    `json:"techTitle,omitempty"`
	TechFlow        bool                    `json:"techFlow,omitempty"`
	SourceNarration bool                    `json:"sourceNarration,omitempty"`
	BackgroundMusic bool                    `json:"backgroundMusic,omitempty"`
	Paragraph       *ArticleParagraphSource `json:"paragraph,omitempty"`
	Overrides       map[string]string       `json:"overrides,omitempty"`
}

func articleProductionEnabled() bool {
	enabled := os.Getenv("AUTO_STUDIO_ARTICLE_PRODUCTION")
	return enabled == "" || enabled == "1"
}

func articleProductionDefinition() Definition {
	return Definition{ID: articleProductionID, Version: 1, Name: "文章到配音与字幕", Description: "自动生成脚本、分镜、WAV 配音和时间戳字幕，保存到同一任务。", Nodes: []Node{
		{ID: "project", Label: "读取工程", Kind: "project_summary", Needs: []string{}, TimeoutMS: 10000},
		{ID: "script", Label: "生成视频脚本", Kind: "tool", ToolID: "generate_script", Needs: []string{"project"}, TimeoutMS: 120000},
		{ID: "storyboard", Label: "生成分镜", Kind: "tool", ToolID: "generate_storyboard", Needs: []string{"script"}, TimeoutMS: 120000},
		{ID: "review-plan", Label: "校验脚本与分镜", Kind: "approval", Needs: []string{"script", "storyboard"}, TimeoutMS: 10000},
		{ID: "voice", Label: "合成与解码配音", Kind: "tool", ToolID: "generate_voice", Needs: []string{"review-plan"}, TimeoutMS: 120000},
		{ID: "transcript", Label: "识别配音与时间戳", Kind: "tool", ToolID: "transcribe_audio", Needs: []string{"voice"}, TimeoutMS: 120000},
		{ID: "review-media", Label: "校验配音与字幕", Kind: "approval", Needs: []string{"voice", "transcript"}, TimeoutMS: 10000},
		{ID: "report", Label: "保存生产报告", Kind: "report", Needs: []string{"review-media"}, TimeoutMS: 10000},
	}}
}

func articleDeliveryDefinition() Definition {
	d := articleProductionDefinition()
	d.Version, d.Name = 2, "文章到成片"
	d.Description = "自动生成脚本、分镜、配音和字幕，按工程图片顺序编排，保存并检查 MP4。"
	d.Nodes[0].Label, d.Nodes[0].TimeoutMS = "核对工程和图片", 120000
	d.Nodes = append(d.Nodes,
		Node{ID: "assembly", Kind: articleAssemblyKind, Label: "保存画面、配音与字幕", Needs: []string{"report"}, TimeoutMS: 120000},
		Node{ID: "export", Kind: articleExportKind, Label: "导出并检查成片", Needs: []string{"assembly"}, TimeoutMS: articleExportTimeout},
	)
	return d
}

func articleMatchingDefinition() Definition {
	d := articleDeliveryDefinition()
	d.Version, d.Name = 3, "文章到成片 · AI 选图"
	d.Description = "按分镜内容匹配工程图片，自动完成配音、字幕、剪辑、导出与检查。"
	nodes := make([]Node, 0, len(d.Nodes)+1)
	for _, node := range d.Nodes {
		switch node.ID {
		case "voice":
			nodes = append(nodes, Node{ID: articleMatchNode, Label: "按分镜选择图片", Kind: "tool",
				ToolID: articleMatchTool, Needs: []string{"review-plan"}, TimeoutMS: 120000})
			node.Needs = append(node.Needs, articleMatchNode)
		case "review-media":
			node.Needs = append(node.Needs, articleMatchNode)
		}
		nodes = append(nodes, node)
	}
	d.Nodes = nodes
	return d
}

func validArticleProduction(d Definition, s *AgentSession) bool {
	if s == nil || s.Production == nil || s.Mode != "auto" || s.ScriptSource != nil || s.VoiceSource != nil ||
		!voiceID.MatchString(s.Voice) || !(s.Speed >= .25 && s.Speed <= 4) {
		return false
	}
	p := s.Production
	if p.Paragraph != nil && (!p.AutoDeliver || !p.SourceNarration || p.MatchImages || p.TechTitle ||
		p.TechFlow || p.BackgroundMusic || !validParagraphSource(*p.Paragraph)) {
		return false
	}
	if ((p.TechTitle || p.TechFlow || p.BackgroundMusic) && !p.AutoDeliver) || (p.TechTitle && p.TechFlow) {
		return false
	}
	if p.SourceNarration {
		paragraphs, err := articleSourceParagraphs(s.Article)
		if err != nil || p.Paragraph != nil && len(paragraphs) != 1 {
			return false
		}
	}
	if !identifier.MatchString(p.VoiceProviderID) || !identifier.MatchString(p.ASRProviderID) ||
		len(p.Language) > 12 || !transcriptLanguage.MatchString(p.Language) {
		return false
	}
	for stage, provider := range p.Overrides {
		switch stage {
		case "script", "storyboard", "voice", "transcript", articleMatchNode:
		default:
			return false
		}
		if !identifier.MatchString(provider) {
			return false
		}
	}
	definition := articleProductionDefinition()
	if p.Paragraph != nil {
		definition = articleParagraphDefinition()
	} else if p.MatchImages {
		if !p.AutoDeliver {
			return false
		}
		definition = articleMatchingDefinition()
	} else if p.AutoDeliver {
		definition = articleDeliveryDefinition()
	}
	saved, _ := json.Marshal(d)
	known, _ := json.Marshal(definition)
	return sameReceipt(saved, known)
}

func (s *AgentSession) productionProvider(node Node) string {
	if override := s.Production.Overrides[node.ID]; override != "" {
		return override
	}
	switch node.ToolID {
	case "generate_voice":
		return s.Production.VoiceProviderID
	case "transcribe_audio":
		return s.Production.ASRProviderID
	default:
		return s.ProviderID
	}
}

type articleScript struct {
	Result struct {
		Title     string `json:"title"`
		Narration string `json:"narration"`
		Segments  []struct {
			ID         string `json:"id"`
			Text       string `json:"text"`
			DurationMS int64  `json:"durationMs"`
		} `json:"segments"`
	} `json:"result"`
}

func checkedArticleScript(raw json.RawMessage) (articleScript, error) {
	var script articleScript
	if json.Unmarshal(raw, &script) != nil || len(script.Result.Segments) == 0 {
		return script, errors.New("文章任务缺少完整脚本")
	}
	parts := make([]string, 0, len(script.Result.Segments))
	seen := map[string]bool{}
	for _, segment := range script.Result.Segments {
		if strings.TrimSpace(segment.Text) == "" || seen[segment.ID] {
			return script, errors.New("文章脚本包含空段落或重复段落 ID")
		}
		seen[segment.ID] = true
		parts = append(parts, segment.Text)
	}
	if utf8.RuneCountInString(script.Result.Narration) > 3000 {
		return script, errors.New("脚本正文超过3000字，请缩短制作目标或更换服务后重试")
	}
	if script.Result.Narration != strings.Join(parts, "\n") {
		return script, errors.New("配音正文必须与脚本段落完整对应")
	}
	return script, nil
}

func checkedArticleBoard(raw json.RawMessage, script articleScript) ([]AssemblyShot, error) {
	var board struct {
		Result struct {
			Shots []AssemblyShot `json:"shots"`
		} `json:"result"`
	}
	if json.Unmarshal(raw, &board) != nil || len(board.Result.Shots) != len(script.Result.Segments) {
		return nil, errors.New("分镜数量必须与脚本段落一致")
	}
	for i, shot := range board.Result.Shots {
		segment := script.Result.Segments[i]
		if shot.SegmentID != segment.ID || shot.Narration != segment.Text || shot.DurationMS != segment.DurationMS || strings.TrimSpace(shot.Description) == "" {
			return nil, errors.New("分镜的顺序、旁白或时长与脚本不一致")
		}
	}
	return board.Result.Shots, nil
}

func (e *Engine) prepareArticleTranscription(ctx context.Context, p editor.Project, raw json.RawMessage, slotMS int64) (editor.Asset, func(), error) {
	var receipt voiceReceipt
	if json.Unmarshal(raw, &receipt) != nil {
		return editor.Asset{}, nil, errors.New("文章任务缺少有效配音回执")
	}
	audio, err := e.openVoiceArtifact(receipt.Result)
	if err != nil {
		return editor.Asset{}, nil, err
	}
	defer audio.Close()

	directory := filepath.Join(p.Directory, ".analysis")
	if err = os.Mkdir(directory, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return editor.Asset{}, nil, err
	}
	real, err := filepath.EvalSymlinks(directory)
	if err != nil || real != directory {
		return editor.Asset{}, nil, errors.New("工程分析目录不可用")
	}
	file, err := os.CreateTemp(directory, "article-voice-*.wav")
	if err != nil {
		return editor.Asset{}, nil, err
	}
	cleanup := func() { _ = os.Remove(file.Name()) }
	if slotMS != 0 {
		if err := file.Close(); err != nil {
			cleanup()
			return editor.Asset{}, nil, err
		}
		tempo, err := articleParagraphTempo(receipt.Result.DurationMS, slotMS)
		if err == nil {
			err = editor.FitArticleVoice(ctx, audio, file.Name(), slotMS, tempo)
		}
		if err != nil {
			cleanup()
			return editor.Asset{}, nil, err
		}
		duration, err := editor.InspectVoice(ctx, file.Name())
		data, readErr := os.ReadFile(file.Name())
		if err != nil || readErr != nil || len(data) > maxVoiceBytes || math.Abs(duration-float64(slotMS)) > .001 {
			cleanup()
			return editor.Asset{}, nil, errors.New("无法核对调整后段落配音的时长和内容")
		}
		return editor.Asset{ID: receipt.Result.ArtifactID, Path: file.Name(), ContentSHA256: digest(data), DurationMS: duration}, cleanup, nil
	}
	if err := copyArticleVoice(ctx, file, audio, receipt.Result); err != nil {
		cleanup()
		return editor.Asset{}, nil, err
	}
	return editor.Asset{ID: receipt.Result.ArtifactID, Path: file.Name(), ContentSHA256: receipt.Result.SHA256, DurationMS: receipt.Result.DurationMS}, cleanup, nil
}

func copyArticleVoice(ctx context.Context, target *os.File, source *os.File, artifact VoiceArtifact) error {
	data, err := io.ReadAll(io.LimitReader(source, maxVoiceBytes+1))
	if err == nil && (int64(len(data)) != artifact.Size || digest(data) != artifact.SHA256) {
		err = errors.New("文章配音文件与回执不一致")
	}
	if err == nil {
		err = ctx.Err()
	}
	if err == nil {
		_, err = target.Write(data)
	}
	closeErr := target.Close()
	if err != nil {
		return err
	}
	return closeErr
}

func validateArticleTool(toolID string, data json.RawMessage, deps map[string]json.RawMessage) error {
	switch toolID {
	case "generate_script":
		_, err := checkedArticleScript(data)
		return err
	case "generate_storyboard":
		script, err := checkedArticleScript(deps["script"])
		if err != nil {
			return err
		}
		_, err = checkedArticleBoard(data, script)
		return err
	}
	return nil
}

func (e *Engine) articleAssemblyContext(ctx context.Context, task Task, nodeID string, automatic bool) (editor.Project, AssemblyOptions, transcriptReceipt, error) {
	var options AssemblyOptions
	var transcript transcriptReceipt
	var p editor.Project
	receipt := e.reviewedReceipt
	if automatic {
		if !runningArticleStage(task, "assembly") || nodeID != "transcript" {
			return p, options, transcript, problem("workflow_state", "文章任务当前未在自动编排阶段")
		}
		receipt = e.validatedReceipt
	}
	raw, err := receipt(task, nodeID, "transcribe_audio")
	if err != nil {
		return p, options, transcript, err
	}
	voiceRaw, err := receipt(task, "voice", "generate_voice")
	if err != nil {
		return p, options, transcript, err
	}
	var voice voiceReceipt
	if json.Unmarshal(raw, &transcript) != nil || json.Unmarshal(voiceRaw, &voice) != nil ||
		transcript.Result.AssetID != voice.Result.ArtifactID || transcript.Result.SourceHash != voice.Result.SHA256 {
		return p, options, transcript, errors.New("文章配音与字幕回执不一致")
	}
	scriptRaw, err := receipt(task, "script", "generate_script")
	if err != nil {
		return p, options, transcript, err
	}
	script, err := checkedArticleScript(scriptRaw)
	if err != nil {
		return p, options, transcript, err
	}
	boardRaw, err := receipt(task, "storyboard", "generate_storyboard")
	if err != nil {
		return p, options, transcript, err
	}
	shots, err := checkedArticleBoard(boardRaw, script)
	if err != nil {
		return p, options, transcript, err
	}
	p, baseline, err := readProject(e.directory, task.ProjectID)
	if err != nil {
		return p, options, transcript, err
	}
	if automatic && baseline.ProjectSHA256 != task.Input.ProjectSHA256 {
		return p, options, transcript, problem("workflow_stale", "工程在文章任务开始后已变化，已保留配音和字幕")
	}
	for _, clip := range p.Clips {
		if clip.Track == "audio" {
			return p, options, transcript, problem("workflow_input", "请在无独立音轨的工程应用文章组合，以免覆盖现有配音")
		}
	}
	audio, err := e.openVoiceArtifact(voice.Result)
	if err != nil {
		return p, options, transcript, err
	}
	audio.Close()
	var match *articleMatchReceipt
	var matchSHA string
	if automatic && task.Input.Agent.Production.MatchImages {
		raw, err := receipt(task, articleMatchNode, articleMatchTool)
		if err != nil {
			return p, options, transcript, err
		}
		frames, err := articleMatchFrames(ctx, p)
		if err != nil {
			return p, options, transcript, err
		}
		matchShots, err := articleMatchShots(boardRaw)
		if err != nil {
			return p, options, transcript, err
		}
		match, err = readArticleMatch(raw, matchShots, frames)
		if err != nil {
			return p, options, transcript, err
		}
		matchSHA = digest(raw)
	}
	planned := int64(0)
	for _, shot := range shots {
		planned += shot.DurationMS
	}
	duration := int64(math.Round(voice.Result.DurationMS))
	var voiceTiming *editor.ArticleVoiceTiming
	if automatic {
		aligned, timing := alignArticleShots(shots, transcript.Result.Segments, duration, digest(raw))
		if len(timing.Anchors) > 0 && match == nil {
			// In order mode a passage may need room for more than one picture.
			if _, err := orderedArticleShots(p, aligned); err != nil {
				timing.Anchors = []editor.ArticleVoiceAnchor{}
				timing.Fallback = "insufficient-picture-duration"
			}
		}
		if len(timing.Anchors) > 0 {
			shots = aligned
		}
		voiceTiming = &timing
	}
	if voiceTiming == nil || len(voiceTiming.Anchors) == 0 {
		scaleAssemblyShots(shots, duration, planned)
	}
	if task.Input.Agent.Production.SourceNarration {
		captions, err := articleSourceCaptions(task.Input.Agent.Article, transcript.Result.Segments)
		if err != nil {
			return p, options, transcript, err
		}
		transcript.Result.Segments = captions
	}
	var techTitle *string
	var techFlow *string
	if task.Input.Agent.Production.TechTitle && automatic {
		techTitle = &script.Result.Title
	} else if task.Input.Agent.Production.TechFlow && automatic {
		techFlow = &script.Result.Title
	}
	return p, AssemblyOptions{
		ProjectSHA256: baseline.ProjectSHA256, ProjectRevision: p.Revision,
		TaskRevision: task.Revision, PlanningTaskID: task.ID,
		VoiceAssetID: voice.Result.ArtifactID, DurationMS: duration, Shots: shots,
		articleVoice: &voice.Result, articleMatch: match, articleMatchSHA: matchSHA,
		articleTechTitle: techTitle, articleTechFlow: techFlow, articleVoiceTiming: voiceTiming,
		articleMusic: automatic && task.Input.Agent.Production.BackgroundMusic,
	}, transcript, nil
}

func articleVoiceCopyPath(p editor.Project, id string) (string, error) {
	if !identifier.MatchString(id) || !strings.HasPrefix(id, "article-voice-") {
		return "", problem("workflow_input", "文章配音副本 ID 无效")
	}
	directory := filepath.Join(p.Directory, "imports")
	if err := os.Mkdir(directory, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return "", err
	}
	real, err := filepath.EvalSymlinks(directory)
	if err != nil || real != directory {
		return "", errors.New("工程导入目录不可用")
	}
	return filepath.Join(directory, id+".wav"), nil
}

func (e *Engine) importArticleVoice(ctx context.Context, p editor.Project, id string, artifact VoiceArtifact) (editor.ImportResult, string, error) {
	file, err := articleVoiceCopyPath(p, id)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	source, err := e.openVoiceArtifact(artifact)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	defer source.Close()
	target, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(file)
		}
	}()
	if err = copyArticleVoice(ctx, target, source, artifact); err != nil {
		return editor.ImportResult{}, "", err
	}
	renderer, err := editor.NewRenderer(e.directory)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	result, err := renderer.PrepareImport(ctx, editor.ImportRequest{Project: p, Path: file, Name: "文章配音.wav", AudioRole: "narration"})
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	asset := result.Project.Assets[len(result.Project.Assets)-1]
	if asset.ContentSHA256 != artifact.SHA256 || math.Abs(asset.DurationMS-artifact.DurationMS) > 1 {
		return editor.ImportResult{}, "", errors.New("配音副本摘要或时长与原回执不一致")
	}
	keep = true
	return result, file, nil
}

func verifyArticleVoiceCopy(p editor.Project, id string, artifact VoiceArtifact) error {
	file, err := articleVoiceCopyPath(p, id)
	if err != nil {
		return err
	}
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() != artifact.Size {
		return errors.New("文章配音副本缺失或已变化")
	}
	source, err := os.Open(file)
	if err != nil {
		return err
	}
	defer source.Close()
	data, err := io.ReadAll(io.LimitReader(source, maxVoiceBytes+1))
	if err != nil || digest(data) != artifact.SHA256 {
		return errors.New("文章配音副本摘要已变化")
	}
	return nil
}

// Use timeline order for imported pictures and registry order for unused assets.
func orderedArticleShots(p editor.Project, shots []AssemblyShot) ([]AssemblySelection, error) {
	ready := make(map[string]bool)
	for _, asset := range p.Assets {
		if asset.Kind == "image" && asset.Status == "ready" {
			ready[asset.ID] = true
		}
	}
	clips := append([]editor.Clip(nil), p.Clips...)
	sort.SliceStable(clips, func(i, j int) bool {
		return clips[i].TimelineInMS < clips[j].TimelineInMS
	})
	ids := []string{}
	take := func(assetID string) {
		if ready[assetID] {
			ids = append(ids, assetID)
			delete(ready, assetID)
		}
	}
	for _, clip := range clips {
		take(clip.AssetID)
	}
	count := max(len(ids), len(shots))
	for _, asset := range p.Assets {
		take(asset.ID)
	}
	if len(ids) == 0 {
		return nil, problem("workflow_input", "请先导入用于成片的 PNG/JPEG 图片")
	}
	result := make([]AssemblySelection, 0, count)
	for i, shot := range shots {
		start, end := i*count/len(shots), (i+1)*count/len(shots)
		photos := int64(end - start)
		if shot.DurationMS < photos*minimumAssemblyShotMS {
			return nil, problem("workflow_input", "配音过短，无法给每张图片安排至少100毫秒")
		}
		for j := start; j < end; j++ {
			offset := int64(j - start)
			duration := (offset+1)*shot.DurationMS/photos - offset*shot.DurationMS/photos
			result = append(result, AssemblySelection{SegmentID: shot.SegmentID, AssetID: ids[j%len(ids)], DurationMS: duration})
		}
	}
	return result, nil
}

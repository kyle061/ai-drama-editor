package workflow

import (
	"auto-studio/backend/internal/editor"
	"bytes"
	"context"
	"encoding/json"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

type AssemblyShot struct {
	SegmentID   string `json:"segmentId"`
	Description string `json:"description"`
	Narration   string `json:"narration"`
	DurationMS  int64  `json:"durationMs"`
}
type AssemblyOptions struct {
	ProjectSHA256      string         `json:"projectSha256"`
	ProjectRevision    int64          `json:"projectRevision"`
	TaskRevision       int            `json:"taskRevision"`
	PlanningTaskID     string         `json:"planningTaskId"`
	VoiceAssetID       string         `json:"voiceAssetId"`
	DurationMS         int64          `json:"durationMs"`
	Shots              []AssemblyShot `json:"shots"`
	articleVoice       *VoiceArtifact
	articleMatch       *articleMatchReceipt
	articleMatchSHA    string
	articleTechTitle   *string
	articleTechFlow    *string
	articleVoiceTiming *editor.ArticleVoiceTiming
	articleMusic       bool
}
type AssemblySelection struct {
	SegmentID  string `json:"segmentId"`
	AssetID    string `json:"assetId"`
	DurationMS int64  `json:"durationMs"`
}
type AssemblyRequest struct {
	ProjectID     string              `json:"projectId"`
	NodeID        string              `json:"nodeId"`
	Revision      int                 `json:"revision"`
	ProjectSHA256 string              `json:"projectSha256"`
	Shots         []AssemblySelection `json:"shots"`
	VoiceCopyID   string              `json:"voiceCopyId,omitempty"`
	VerifyOnly    bool                `json:"verifyOnly,omitempty"`
	UseImageOrder bool                `json:"useImageOrder,omitempty"`
	Automatic     bool                `json:"automatic,omitempty"`
}

// Resolve immutable, directly reviewed receipts, but use today's project for a
// new preview. Importing media/correcting captions must not invalidate the
// source narration; the new project hash protects the resulting edit instead.
func (e *Engine) assemblyContext(ctx context.Context, taskID, nodeID, projectID string, automatic bool) (editor.Project, AssemblyOptions, transcriptReceipt, error) {
	var empty editor.Project
	var options AssemblyOptions
	var transcript transcriptReceipt
	fail := func(reason string) (editor.Project, AssemblyOptions, transcriptReceipt, error) {
		return empty, options, transcript, problem("workflow_input", "需要同一工程已审核的脚本、分镜、派生配音和时间戳字幕，且原回执与审批完整匹配："+reason)
	}
	task, err := e.Get(taskID)
	if err != nil {
		return empty, options, transcript, err
	}
	if task.ProjectID == projectID && validArticleProduction(task.Workflow, task.Input.Agent) {
		return e.articleAssemblyContext(ctx, task, nodeID, automatic)
	}
	if automatic || task.ProjectID != projectID || !validVoiceSource(task.Input.Agent) {
		return fail("字幕任务来源")
	}
	raw, err := e.reviewedReceipt(task, nodeID, "transcribe_audio")
	if err != nil {
		return empty, options, transcript, err
	}
	if json.Unmarshal(raw, &transcript) != nil {
		return fail("字幕回执格式")
	}
	v := task.Input.Agent.VoiceSource
	voice, err := e.Get(v.TaskID)
	if err != nil || voice.ProjectID != projectID || voice.OperatorID != task.OperatorID || voice.Revision != v.Revision || voice.Input.Agent == nil || voice.Input.Agent.ScriptSource == nil || !validScriptSource(voice.Input.Agent) {
		return fail("配音任务来源或版本")
	}
	voiceRaw, err := e.reviewedReceipt(voice, v.NodeID, "generate_voice")
	if err != nil || digest(voiceRaw) != v.ReceiptSHA256 {
		return fail("配音审批摘要")
	}
	var audio voiceReceipt
	if json.Unmarshal(voiceRaw, &audio) != nil || audio.Result.SHA256 != v.AudioSHA256 || transcript.Result.AssetID != v.AssetID || transcript.Result.SourceHash != v.AudioSHA256 {
		return fail("配音与字幕摘要")
	}
	f, err := e.VoiceAudio(voice.ID, v.NodeID)
	if err != nil {
		return empty, options, transcript, err
	}
	f.Close()
	s := voice.Input.Agent.ScriptSource
	planning, err := e.Get(s.TaskID)
	if err != nil || planning.ProjectID != projectID || planning.OperatorID != task.OperatorID || planning.Revision != s.Revision {
		return fail("脚本任务来源或版本")
	}
	scriptRaw, err := e.reviewedReceipt(planning, s.NodeID, "generate_script")
	if err != nil || digest(scriptRaw) != s.ReceiptSHA256 {
		return fail("脚本审批摘要")
	}
	var script struct {
		Result struct {
			Narration string `json:"narration"`
			Segments  []struct {
				ID         string `json:"id"`
				Text       string `json:"text"`
				DurationMS int64  `json:"durationMs"`
			} `json:"segments"`
		} `json:"result"`
	}
	if json.Unmarshal(scriptRaw, &script) != nil || digest([]byte(script.Result.Narration)) != s.TextSHA256 {
		return fail("脚本正文摘要")
	}
	boards := 0
	for _, node := range planning.Workflow.Nodes {
		if node.ToolID != "generate_storyboard" {
			continue
		}
		boardRaw, err := e.reviewedReceipt(planning, node.ID, "generate_storyboard")
		if err != nil {
			return fail("分镜直接审批")
		}
		var board struct {
			Result struct {
				Shots []AssemblyShot `json:"shots"`
			} `json:"result"`
		}
		if json.Unmarshal(boardRaw, &board) != nil {
			return fail("分镜回执格式")
		}
		options.Shots = board.Result.Shots
		boards++
	}
	if boards != 1 || len(options.Shots) == 0 || len(options.Shots) != len(script.Result.Segments) {
		return fail("分镜与脚本数量")
	}
	planned := int64(0)
	for i, shot := range options.Shots {
		segment := script.Result.Segments[i]
		if shot.SegmentID != segment.ID || shot.Narration != segment.Text || shot.DurationMS != segment.DurationMS {
			return fail("分镜与脚本对应")
		}
		planned += shot.DurationMS
	}
	p, baseline, err := readProject(e.directory, projectID)
	if err != nil {
		return empty, options, transcript, err
	}
	asset, err := e.transcriptionAsset(ctx, p, v)
	if err != nil {
		return empty, options, transcript, err
	}
	if math.Abs(asset.DurationMS-audio.Result.DurationMS) > 1 {
		return fail("配音实测时长")
	}
	count := 0
	for _, clip := range p.Clips {
		if clip.AssetID == asset.ID {
			if clip.Track != "audio" || clip.SourceInMS != 0 || math.Abs(clip.SourceOutMS-asset.DurationMS) > 1 || clip.TimelineInMS != 0 {
				return empty, options, transcript, problem("workflow_input", "组合方案需要从0秒开始、完整且只使用一次的原配音；请先人工调整音轨")
			}
			count++
		}
	}
	if count != 1 {
		return empty, options, transcript, problem("workflow_input", "请先将原配音完整加入音频轨一次")
	}
	options.DurationMS = int64(math.Round(asset.DurationMS))
	options.ProjectSHA256, options.ProjectRevision, options.TaskRevision = baseline.ProjectSHA256, p.Revision, task.Revision
	options.PlanningTaskID, options.VoiceAssetID = planning.ID, asset.ID
	scaleAssemblyShots(options.Shots, options.DurationMS, planned)
	return p, options, transcript, nil
}

// Allocate a span proportionally using the supplied storyboard durations.
func scaleAssemblyShots(shots []AssemblyShot, duration, planned int64) {
	cumulative, previous := int64(0), int64(0)
	for i := range shots {
		cumulative += shots[i].DurationMS
		end := int64(math.Round(float64(cumulative) * float64(duration) / float64(planned)))
		shots[i].DurationMS = end - previous
		previous = end
	}
}

func (e *Engine) Assembly(ctx context.Context, taskID, nodeID, projectID string) (AssemblyOptions, error) {
	_, options, _, err := e.assemblyContext(ctx, taskID, nodeID, projectID, false)
	return options, err
}

func assemblyImage(ctx context.Context, p editor.Project, assetID string) error {
	for _, a := range p.Assets {
		if a.ID != assetID {
			continue
		}
		if a.Kind != "image" || a.Status != "ready" || !isHexSHA(a.ContentSHA256) {
			break
		}
		clean := filepath.Clean(a.Path)
		real, err := filepath.EvalSymlinks(clean)
		rel, relErr := filepath.Rel(p.Directory, clean)
		if err != nil || real != clean || relErr != nil || filepath.IsAbs(rel) || rel == ".." || len(rel) < 1 || rel[0] == '.' {
			break
		}
		info, err := os.Stat(clean)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 16<<20 {
			break
		}
		f, err := os.Open(clean)
		if err != nil {
			break
		}
		data, err := io.ReadAll(io.LimitReader(f, (16<<20)+1))
		f.Close()
		if err != nil || digest(data) != a.ContentSHA256 {
			break
		}
		config, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || (format != "png" && format != "jpeg") || config.Width != a.Width || config.Height != a.Height || config.Width < 1 || config.Height < 1 || int64(config.Width)*int64(config.Height) > 32_000_000 {
			break
		}
		if _, _, err = image.Decode(bytes.NewReader(data)); err != nil {
			break
		}
		return ctx.Err()
	}
	return problem("workflow_input", "画面需为工程中完整可读的PNG/JPEG图片，摘要匹配且不超过16MB/3200万像素；请重新导入")
}

// PrepareAssembly never writes Project. The original OperationService owns
// staging/confirmation/history and retains all manual audio/caption edits.
func (e *Engine) PrepareAssembly(ctx context.Context, taskID string, req AssemblyRequest) (editor.CommandResult, error) {
	if req.Automatic {
		task, err := e.Get(taskID)
		if err != nil {
			return editor.CommandResult{}, err
		}
		if task.Input.Agent != nil && task.Input.Agent.Production != nil && task.Input.Agent.Production.Paragraph != nil {
			return e.prepareArticleParagraph(ctx, task, req)
		}
	}
	p, options, transcript, err := e.assemblyContext(ctx, taskID, req.NodeID, req.ProjectID, req.Automatic)
	if err != nil {
		return editor.CommandResult{}, err
	}
	if req.Revision != options.TaskRevision || req.ProjectSHA256 != options.ProjectSHA256 {
		return editor.CommandResult{}, problem("workflow_conflict", "任务或工程已变化，请刷新组合设置后重新预览")
	}
	if options.articleMatch != nil {
		if len(req.Shots) != 0 || !req.UseImageOrder {
			return editor.CommandResult{}, problem("workflow_input", "自动选图只能使用已保存的匹配结果")
		}
		req.Shots = make([]AssemblySelection, len(options.Shots))
		for i, shot := range options.Shots {
			req.Shots[i] = AssemblySelection{SegmentID: shot.SegmentID,
				AssetID: options.articleMatch.Result.Matches[i].AssetID, DurationMS: shot.DurationMS}
		}
	} else if req.UseImageOrder {
		if options.articleVoice == nil || len(req.Shots) != 0 {
			return editor.CommandResult{}, problem("workflow_input", "按素材顺序编排仅用于文章任务")
		}
		req.Shots, err = orderedArticleShots(p, options.Shots)
		if err != nil {
			return editor.CommandResult{}, err
		}
	} else if len(req.Shots) != len(options.Shots) {
		return editor.CommandResult{}, problem("workflow_input", "请为每个分镜选择一张图片")
	}
	total := int64(0)
	selected := map[string]bool{}
	for i, shot := range req.Shots {
		if (!req.UseImageOrder && shot.SegmentID != options.Shots[i].SegmentID) || !identifier.MatchString(shot.AssetID) || shot.DurationMS < minimumAssemblyShotMS || shot.DurationMS > 300000 {
			return editor.CommandResult{}, problem("workflow_input", "分镜顺序、图片或时长无效；每镜头至少100毫秒")
		}
		total += shot.DurationMS
		if !selected[shot.AssetID] {
			if err = assemblyImage(ctx, p, shot.AssetID); err != nil {
				return editor.CommandResult{}, err
			}
		}
		selected[shot.AssetID] = true
	}
	if total != options.DurationMS {
		return editor.CommandResult{}, problem("workflow_input", "画面总时长必须等于实测配音时长；请自行调整，不会截断配音")
	}
	if req.VerifyOnly {
		if options.articleVoice == nil {
			return editor.CommandResult{}, problem("workflow_input", "此组合方案无需复核文章配音副本")
		}
		if err := verifyArticleVoiceCopy(p, req.VoiceCopyID, *options.articleVoice); err != nil {
			return editor.CommandResult{}, err
		}
		if options.articleMusic {
			return editor.CommandResult{}, verifyArticleMusic(ctx, p, req.VoiceCopyID, total)
		}
		return editor.CommandResult{}, ctx.Err()
	}
	initial := editor.CommandResult{Project: p, Operations: []editor.AtomicRecord{}}
	voiceAssetID := options.VoiceAssetID
	keepCopies := false
	if options.articleVoice != nil {
		voice, file, err := e.importArticleVoice(ctx, p, req.VoiceCopyID, *options.articleVoice)
		if err != nil {
			return editor.CommandResult{}, err
		}
		defer func() {
			if !keepCopies {
				_ = os.Remove(file)
			}
		}()
		initial = editor.CommandResult{Project: voice.Project, Operations: voice.Operations}
		voiceAssetID = voice.Project.Assets[len(voice.Project.Assets)-1].ID
	}
	if options.articleMusic {
		music, file, err := e.importArticleMusic(ctx, initial.Project, req.VoiceCopyID, total)
		if err != nil {
			return editor.CommandResult{}, err
		}
		defer func() {
			if !keepCopies {
				_ = os.Remove(file)
			}
		}()
		initial.Project = music.Project
		initial.Operations = append(initial.Operations, music.Operations...)
	}
	commands := []editor.Command{}
	hasVoiceCues := false
	if options.articleMatch != nil {
		// The automatic job may recompose analyzed pictures. Unused photos
		// remain registered in the library and can be restored with one undo.
		for _, frame := range options.articleMatch.Evidence.Frames {
			selected[frame.AssetID] = true
		}
	}
	for _, clip := range p.Clips {
		if clip.Track != "video" {
			if clip.TimelineInMS+clip.Duration() > float64(total)+1 {
				return editor.CommandResult{}, problem("workflow_input", "其他音频超出配音长度，请先人工调整")
			}
			for _, cue := range p.Cues {
				if cue.ClipID == clip.ID && clip.AssetID == options.VoiceAssetID {
					hasVoiceCues = true
				}
			}
			continue
		}
		if !selected[clip.AssetID] || clip.Locked || clip.MustKeep || clip.ImportedAudioAssetID != "" || clip.AudioStatus == "imported" {
			return editor.CommandResult{}, problem("workflow_input", "已有未选画面、视频、带附加声音的图片或锁定/必保片段；本次只可重排无附加声音的已选图片，请先人工处理冲突")
		}
		for _, cue := range p.Cues {
			if cue.ClipID == clip.ID {
				return editor.CommandResult{}, problem("workflow_input", "现有图片片段关联字幕，请先人工处理，避免丢失校对")
			}
		}
		commands = append(commands, editor.Command{Type: "delete", ClipID: clip.ID, Ripple: new(bool)})
	}
	for _, cue := range p.Cues {
		if cue.ClipID == "" && cue.AbsoluteMS != nil && *cue.AbsoluteMS+cue.DurationMS > float64(total)+1 {
			return editor.CommandResult{}, problem("workflow_input", "现有绝对时间字幕超出配音长度，请先人工调整")
		}
	}
	at := int64(0)
	firstClips := make(map[string]string, len(options.Shots))
	for _, shot := range req.Shots {
		clip := editor.Clip{ID: newID("clip"), AssetID: shot.AssetID, Track: "video", TimelineInMS: float64(at), SourceOutMS: float64(shot.DurationMS), CropX: 0.5, CropY: 0.5, AudioStatus: "none"}
		commands = append(commands, editor.Command{Type: "addClip", Clip: &clip})
		if firstClips[shot.SegmentID] == "" {
			firstClips[shot.SegmentID] = clip.ID
		}
		at += shot.DurationMS
	}
	// Apply in bounded batches to reuse the original atomic engine; nothing is
	// saved until all batches and EDL validation succeed and the operator confirms.
	result := initial
	for len(commands) > 0 {
		n := min(len(commands), 200)
		next, err := editor.ApplyCommands(result.Project, commands[:n])
		if err != nil {
			return editor.CommandResult{}, err
		}
		result.Project = next.Project
		result.Operations = append(result.Operations, next.Operations...)
		commands = commands[n:]
	}
	if !hasVoiceCues {
		captions, err := editor.TranscriptCommands(result.Project, voiceAssetID, transcript.Result.Segments)
		if err != nil {
			return editor.CommandResult{}, err
		}
		result.Project = captions.Project
		result.Operations = append(result.Operations, captions.Operations...)
	}
	openingEffect := ""
	if options.articleTechFlow != nil {
		flow, err := editor.PrepareArticleTechFlow(result.Project, flowLabel(*options.articleTechFlow, "分镜流程图", 60), articleFlowPages(options.Shots, firstClips))
		if err != nil {
			return editor.CommandResult{}, err
		}
		result.Project = flow.Project
		result.Operations = append(result.Operations, flow.Operations...)
		openingEffect = editor.TechFlowAnimation
	} else if options.articleTechTitle != nil {
		title, err := editor.PrepareArticleTechTitle(result.Project, *options.articleTechTitle, req.Shots[0].DurationMS)
		if err != nil {
			return editor.CommandResult{}, err
		}
		result.Project = title.Project
		result.Operations = append(result.Operations, title.Operations...)
		openingEffect = editor.TechTitleAnimation
	}
	if len(result.Operations) > 0 {
		var parameters map[string]any
		if err := json.Unmarshal(result.Operations[0].Parameters, &parameters); err != nil {
			return editor.CommandResult{}, err
		}
		timing := "operator-reviewed-proportional-plan"
		if options.articleVoice != nil {
			timing = "proportional-plan"
		}
		source := map[string]any{"taskId": taskID, "nodeId": req.NodeID, "taskRevision": options.TaskRevision, "planningTaskId": options.PlanningTaskID, "projectSha256": options.ProjectSHA256, "shots": req.Shots, "timing": timing, "useImageOrder": req.UseImageOrder && options.articleMatch == nil}
		if options.articleMatch != nil {
			source["imageMatching"] = map[string]any{"nodeId": articleMatchNode, "sha256": options.articleMatchSHA,
				"providerId": options.articleMatch.ProviderID, "model": options.articleMatch.Model}
		}
		if openingEffect != "" {
			source["openingEffect"] = openingEffect
		}
		if options.articleVoiceTiming != nil {
			source["voiceTiming"] = options.articleVoiceTiming
		}
		parameters["productionSource"] = source
		result.Operations[0].Parameters, err = json.Marshal(parameters)
		if err != nil {
			return editor.CommandResult{}, err
		}
	}
	if err := ctx.Err(); err != nil {
		return editor.CommandResult{}, err
	}
	keepCopies = true
	return result, nil
}

func articleFlowPages(shots []AssemblyShot, firstClips map[string]string) []editor.ArticleFlowPage {
	pages := make([]editor.ArticleFlowPage, 0, (len(shots)+editor.TechFlowPageSize-1)/editor.TechFlowPageSize)
	for start := 0; start < len(shots); start += editor.TechFlowPageSize {
		end := min(start+editor.TechFlowPageSize, len(shots))
		nodes := make([]string, 0, end-start)
		for _, shot := range shots[start:end] {
			nodes = append(nodes, flowLabel(shot.Description, shot.SegmentID, 28))
		}
		pages = append(pages, editor.ArticleFlowPage{
			ClipID: firstClips[shots[start].SegmentID], FirstStep: int64(start + 1), Nodes: nodes,
		})
	}
	return pages
}

func flowLabel(text, fallback string, limit int) string {
	label := strings.Join(strings.FieldsFunc(text, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r)
	}), " ")
	if label == "" {
		label = fallback
	}
	characters := []rune(label)
	if len(characters) > limit {
		return strings.TrimSpace(string(characters[:limit-1])) + "…"
	}
	return label
}

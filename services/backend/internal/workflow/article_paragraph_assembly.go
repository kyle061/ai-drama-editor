package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"math"
	"os"
)

func (e *Engine) prepareArticleParagraph(ctx context.Context, task Task, req AssemblyRequest) (editor.CommandResult, error) {
	empty := editor.CommandResult{}
	if !runningArticleStage(task, "assembly") || req.NodeID != "transcript" || !req.UseImageOrder || len(req.Shots) != 0 ||
		req.Revision != task.Revision || req.ProjectID != task.ProjectID || req.ProjectSHA256 != task.Input.ProjectSHA256 {
		return empty, problem("workflow_conflict", "段落任务或工程版本已变化")
	}
	p, err := e.checkInput(task.Input)
	if err != nil {
		return empty, err
	}
	source := *task.Input.Agent.Production.Paragraph
	old, err := e.paragraphTarget(p, source)
	if err != nil {
		return empty, err
	}
	parent, err := e.Get(source.ParentTaskID)
	if err != nil {
		return empty, err
	}
	options, err := paragraphOptions(p, parent)
	if err != nil {
		return empty, err
	}
	found := false
	for i, slot := range options.Paragraphs {
		if slot.SegmentID == source.SegmentID && slot.StartMS == source.StartMS && slot.EndMS == source.EndMS {
			found = true
			options.Paragraphs[i].Text = task.Input.Agent.Article
		}
	}
	if !found {
		return empty, problem("workflow_stale", "段落范围与保存的讲解不一致")
	}
	voiceRaw, err := e.validatedReceipt(task, "voice", "generate_voice")
	if err != nil {
		return empty, err
	}
	transcriptRaw, err := e.validatedReceipt(task, "transcript", "transcribe_audio")
	if err != nil {
		return empty, err
	}
	var voice voiceReceipt
	var transcript transcriptReceipt
	if json.Unmarshal(voiceRaw, &voice) != nil || json.Unmarshal(transcriptRaw, &transcript) != nil ||
		transcript.Result.AssetID != voice.Result.ArtifactID || !isHexSHA(transcript.Result.SourceHash) {
		return empty, errors.New("无法核对新段落的配音与转写来源")
	}
	audio, err := e.openVoiceArtifact(voice.Result)
	if err != nil {
		return empty, err
	}
	defer audio.Close()
	file, err := articleVoiceCopyPath(p, req.VoiceCopyID)
	if err != nil {
		return empty, err
	}
	duration := source.EndMS - source.StartMS
	tempo, err := articleParagraphTempo(voice.Result.DurationMS, duration)
	if err != nil {
		return empty, err
	}
	if req.VerifyOnly {
		info, err := os.Lstat(file)
		if err != nil || !info.Mode().IsRegular() || info.Size() > maxVoiceBytes {
			return empty, errors.New("重配音频副本缺失或已改变")
		}
		return empty, verifyArticleVoiceCopy(p, req.VoiceCopyID, VoiceArtifact{Size: info.Size(), SHA256: transcript.Result.SourceHash})
	}
	captions, err := articleSourceCaptions(task.Input.Agent.Article, transcript.Result.Segments)
	if err != nil {
		return empty, err
	}
	target, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return empty, err
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(file)
		}
	}()
	if err := target.Close(); err != nil {
		return empty, err
	}
	if err := editor.FitArticleVoice(ctx, audio, file, duration, tempo); err != nil {
		return empty, err
	}
	if _, err := editor.InspectVoice(ctx, file); err != nil {
		return empty, err
	}
	renderer, err := editor.NewRenderer(e.directory)
	if err != nil {
		return empty, err
	}
	narration, err := renderer.PrepareImport(ctx, editor.ImportRequest{
		Project: p, Path: file, Name: "段落配音.wav", AudioRole: "narration",
	})
	if err != nil {
		return empty, err
	}
	if asset := narration.Project.Assets[len(narration.Project.Assets)-1]; asset.ContentSHA256 != transcript.Result.SourceHash {
		return empty, errors.New("待保存的段落配音与已转写的音频摘要不符")
	}
	replacement := narration.Project.Clips[len(narration.Project.Clips)-1]
	if math.Abs(replacement.Duration()-float64(duration)) > .001 {
		return empty, errors.New("重配音频未对齐原段落长度")
	}
	replacement.TimelineInMS = float64(source.StartMS)
	result, err := editor.ReplaceArticleNarration(narration.Project, old, replacement)
	if err != nil {
		return empty, err
	}
	updated, err := editor.TranscriptCommands(result.Project, replacement.AssetID, captions)
	if err != nil {
		return empty, err
	}
	var parameters map[string]any
	if err := json.Unmarshal(narration.Operations[0].Parameters, &parameters); err != nil {
		return empty, err
	}
	parameters["productionSource"] = map[string]any{
		"taskId": task.ID, "timing": "proportional-plan", "paragraphs": options.Paragraphs,
		"paragraphSource": source, "voiceSha256": voice.Result.SHA256, "transcriptSha256": digest(transcriptRaw), "tempo": tempo,
	}
	narration.Operations[0].Parameters, err = json.Marshal(parameters)
	if err != nil {
		return empty, err
	}
	if err := ctx.Err(); err != nil {
		return empty, err
	}
	keep = true
	updated.Operations = append(narration.Operations, append(result.Operations, updated.Operations...)...)
	return updated, nil
}

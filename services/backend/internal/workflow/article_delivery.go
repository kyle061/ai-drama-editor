package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

type articleTaskKey struct{}

type articleDeliveryReceipt struct {
	OperationID   string                     `json:"operationId"`
	JobID         string                     `json:"jobId,omitempty"`
	DeliverableID string                     `json:"deliverableId,omitempty"`
	Quality       *editor.QualityReport      `json:"quality,omitempty"`
	QualityError  string                     `json:"qualityError,omitempty"`
	VoiceTiming   *editor.ArticleVoiceTiming `json:"voiceTiming,omitempty"`
}

// Caller holds Engine.mu.
func (e *Engine) articleProjectBusy(projectID, exceptID string) bool {
	for _, task := range e.tasks {
		if task.ID != exceptID && task.ProjectID == projectID && task.Input.Agent != nil && task.Input.Agent.Production != nil &&
			task.Input.Agent.Production.AutoDeliver && (task.State == Queued || task.State == Running) {
			return true
		}
	}
	return false
}

func runningArticleStage(t Task, stage string) bool {
	if t.State != Running || !validArticleProduction(t.Workflow, t.Input.Agent) || !t.Input.Agent.Production.AutoDeliver {
		return false
	}
	for _, step := range t.Steps {
		if step.NodeID == stage {
			return step.State == Running
		}
	}
	return false
}

func checkArticlePictures(ctx context.Context, p editor.Project) error {
	registered := make(map[string]bool, len(p.Assets))
	for _, image := range p.Assets {
		if image.Kind == "image" && image.Status == "ready" {
			registered[image.ID] = true
		}
	}
	if len(registered) == 0 {
		return problem("workflow_input", "请先导入用于成片的 PNG/JPEG 图片")
	}
	inTimeline := map[string]bool{}
	for _, clip := range p.Clips {
		if clip.Track != "video" || !registered[clip.AssetID] || clip.Locked || clip.MustKeep || clip.ImportedAudioAssetID != "" || clip.AudioStatus == "imported" {
			return problem("workflow_input", "自动成片需要仅含可编辑图片的时间线")
		}
		inTimeline[clip.AssetID] = true
	}
	if len(inTimeline) > 20 {
		return problem("workflow_input", "自动成片最多使用时间线上的 20 张图片")
	}
	for _, cue := range p.Cues {
		if cue.ClipID != "" {
			return problem("workflow_input", "现有片段已关联字幕，请在新工程开始自动成片")
		}
	}
	if len(inTimeline) == 0 {
		for _, asset := range p.Assets {
			if registered[asset.ID] {
				return assemblyImage(ctx, p, asset.ID)
			}
		}
	}
	for _, asset := range p.Assets {
		if inTimeline[asset.ID] {
			if err := assemblyImage(ctx, p, asset.ID); err != nil {
				return err
			}
		}
	}
	return ctx.Err()
}

// Go owns stage scheduling and durable receipts. The private App request uses
// the same operation staging and export paths as a direct action in the editor.
func (e *Engine) executeArticleDelivery(ctx context.Context, node Node, input Input, deps map[string]json.RawMessage) (json.RawMessage, error) {
	taskID, _ := ctx.Value(articleTaskKey{}).(string)
	task, err := e.Get(taskID)
	if err != nil {
		return nil, err
	}
	if task.ProjectID != input.ProjectID || !runningArticleStage(task, node.ID) {
		return nil, errors.New("文章成片步骤已经停止")
	}
	p, baseline, err := readProject(e.directory, input.ProjectID)
	if err != nil {
		return nil, err
	}
	operationID, timing := editor.AppliedArticleAssembly(p, taskID)
	if node.Kind == articleAssemblyKind {
		if operationID != "" {
			return json.Marshal(articleDeliveryReceipt{OperationID: operationID, VoiceTiming: timing})
		}
		if baseline.ProjectSHA256 != input.ProjectSHA256 {
			return nil, problem("workflow_stale", "工程已变化，已保留生成的分镜、配音和字幕")
		}
	} else {
		var assembly articleDeliveryReceipt
		if json.Unmarshal(deps["assembly"], &assembly) != nil || assembly.OperationID == "" || assembly.OperationID != operationID {
			return nil, problem("workflow_stale", "已保存的文章时间线已变化，请先核对工程")
		}
	}
	receipt, err := e.requestArticleStage(ctx, node.Kind, map[string]any{
		"taskId": taskID, "projectId": p.ID, "revision": task.Revision,
		"projectSha256": baseline.ProjectSHA256, "operationId": operationID,
	})
	if err != nil {
		return nil, err
	}
	p, _, err = readProject(e.directory, p.ID)
	if err != nil {
		return nil, err
	}
	savedOperationID, timing := editor.AppliedArticleAssembly(p, taskID)
	if receipt.OperationID == "" || receipt.OperationID != savedOperationID ||
		(operationID != "" && receipt.OperationID != operationID) {
		return nil, errors.New("文章成片回执与保存的时间线不符")
	}
	if node.Kind == articleAssemblyKind {
		return json.Marshal(articleDeliveryReceipt{OperationID: receipt.OperationID, VoiceTiming: timing})
	}
	for _, job := range p.Jobs {
		if job.ID == receipt.JobID && job.Kind == "export" && job.State == "completed" && job.OutputPath != "" &&
			job.ArticleExport != nil && job.ArticleExport.TaskID == taskID && job.ArticleExport.OperationID == operationID {
			if !identifier.MatchString(receipt.DeliverableID) || job.Quality == nil && job.QualityError == "" ||
				job.Quality != nil && (!job.Quality.Decodable || job.Quality.JobID != job.ID || !isHexSHA(job.Quality.SHA256)) {
				break
			}
			receipt.Quality, receipt.QualityError = job.Quality, job.QualityError
			return json.Marshal(receipt)
		}
	}
	return nil, errors.New("文章成片与检查结果尚未保存")
}

func (e *Engine) requestArticleStage(ctx context.Context, kind string, input map[string]any) (articleDeliveryReceipt, error) {
	var receipt articleDeliveryReceipt
	response, err := e.requestTool(ctx, kind, "local-article", input)
	if err != nil {
		return receipt, errors.New("本机成片执行中断；请读取任务状态后继续")
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, (64<<10)+1))
	if err != nil || len(data) > 64<<10 {
		return receipt, errors.New("本机成片回执无法读取")
	}
	if response.StatusCode != http.StatusOK {
		var failure struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(data, &failure) == nil && failure.Error != "" {
			return receipt, errors.New(failure.Error)
		}
		return receipt, errors.New("本机成片执行失败")
	}
	if json.Unmarshal(data, &receipt) != nil {
		return receipt, errors.New("本机成片回执格式无效")
	}
	return receipt, nil
}

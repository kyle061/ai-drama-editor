package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Runner reuses read-only media checks or registered tools through the Gateway.
type Runner func(context.Context, Node, Input, map[string]json.RawMessage) (json.RawMessage, error)

func readProject(directory, projectID string) (editor.Project, Input, error) {
	var p editor.Project
	if !identifier.MatchString(projectID) {
		return p, Input{}, problem("workflow_input", "工程 ID 无效")
	}
	base := filepath.Join(directory, "projects", projectID)
	real, err := filepath.EvalSymlinks(base)
	if err != nil || real != base {
		return p, Input{}, problem("workflow_project", "工程目录不可用")
	}
	file := filepath.Join(base, "project.json")
	real, err = filepath.EvalSymlinks(file)
	if err != nil || real != file {
		return p, Input{}, problem("workflow_project", "工程文件不可用")
	}
	f, err := os.Open(file)
	if err != nil {
		return p, Input{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, (16<<20)+1))
	if err != nil || len(data) > 16<<20 {
		return p, Input{}, errors.New("无法读取工程或工程超过 16MB")
	}
	if err = json.Unmarshal(data, &p); err != nil || p.ID != projectID || p.FormatVersion != 1 {
		return p, Input{}, problem("workflow_project", "工程格式无效")
	}
	p.Directory = base
	hash := sha256.Sum256(data)
	return p, Input{ProjectID: projectID, ProjectSHA256: hex.EncodeToString(hash[:]), ProjectRevision: p.Revision}, nil
}
func (e *Engine) checkInput(input Input) (editor.Project, error) {
	p, current, err := readProject(e.directory, input.ProjectID)
	if err != nil {
		return p, err
	}
	if current.ProjectSHA256 != input.ProjectSHA256 {
		return p, problem("workflow_stale", "工程已变化，请取消此任务并基于当前工程新建检查")
	}
	return p, nil
}
func (e *Engine) local(ctx context.Context, node Node, input Input, deps map[string]json.RawMessage) (json.RawMessage, error) {
	if node.Kind == "tool" {
		return e.executeTool(ctx, node, input, deps)
	}
	if node.Kind == articleAssemblyKind || node.Kind == articleExportKind {
		return e.executeArticleDelivery(ctx, node, input, deps)
	}
	p, err := e.checkInput(input)
	if err != nil {
		return nil, err
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	var output any
	switch node.Kind {
	case "project_summary":
		if input.Agent != nil && input.Agent.Production != nil && input.Agent.Production.AutoDeliver {
			settings := input.Agent.Production
			if settings.Paragraph != nil {
				if _, err := e.paragraphTarget(p, *settings.Paragraph); err != nil {
					return nil, err
				}
			} else {
				if err := checkArticlePictures(ctx, p); err != nil {
					return nil, err
				}
				if settings.MatchImages {
					if _, err := articleVisualPictures(p); err != nil {
						return nil, err
					}
				}
			}
		}
		output = map[string]any{"projectId": p.ID, "name": p.Name, "revision": p.Revision, "assetCount": len(p.Assets), "clipCount": len(p.Clips), "captionCount": len(p.Cues), "hasTimeline": len(p.Clips) > 0}
	case "validate_edl":
		doc, err := editor.ProjectEDL(p)
		if err != nil {
			return nil, err
		}
		output = map[string]any{"valid": true, "schemaVersion": doc.SchemaVersion, "trackCount": len(doc.Tracks), "captionCount": len(doc.Subtitles)}
	case "inspect_export":
		output, err = editor.InspectLatestExport(ctx, p)
		if err != nil {
			return nil, err
		}
		if _, err = e.checkInput(input); err != nil {
			return nil, err
		}
	case "detect_scenes":
		output, err = editor.DetectSourceScenes(ctx, p)
		if err != nil {
			return nil, err
		}
		if _, err = e.checkInput(input); err != nil {
			return nil, err
		}
	case "check_assets":
		issues := []map[string]string{}
		for _, asset := range p.Assets {
			if err = ctx.Err(); err != nil {
				return nil, err
			}
			file, err := filepath.EvalSymlinks(asset.Path)
			rel, relErr := filepath.Rel(p.Directory, file)
			if err != nil || relErr != nil || rel == ".." || filepath.IsAbs(rel) || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
				issues = append(issues, map[string]string{"assetId": asset.ID, "name": asset.Name, "issue": "素材缺失或不属于当前工程"})
				continue
			}
			info, err := os.Stat(file)
			if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
				issues = append(issues, map[string]string{"assetId": asset.ID, "name": asset.Name, "issue": "素材为空、缺失或不可读"})
			}
		}
		output = map[string]any{"checked": len(p.Assets), "issues": issues, "ready": len(issues) == 0}
	case "report":
		output = map[string]any{"type": "project-readiness", "projectId": p.ID, "projectRevision": input.ProjectRevision, "projectSha256": input.ProjectSHA256, "generatedAt": now(), "reviewedDependencies": deps, "scope": "工程、EDL 与素材就绪检查；不代表成片画质、音频或语义质量验收"}
		if input.Agent != nil {
			output = map[string]any{"type": "article-planning", "sessionId": input.Agent.ID, "projectId": p.ID, "generatedAt": now(), "reviewedDependencies": deps, "scope": "文章策划、脚本与分镜；尚未生成配音或视频"}
		}
		if input.Agent != nil && input.Agent.Voice != "" {
			output = map[string]any{"type": "voice-narration", "sessionId": input.Agent.ID, "projectId": p.ID, "generatedAt": now(), "reviewedDependencies": deps, "scope": "已生成并完整解码的配音及人工试听审核；导入时间线仍需操作预览确认，未自动生成视频"}
		}
		if input.Agent != nil && input.Agent.VoiceSource != nil {
			output = map[string]any{"type": "voice-transcription", "sessionId": input.Agent.ID, "projectId": p.ID, "generatedAt": now(), "reviewedDependencies": deps, "scope": "真实配音识别时间戳；已人工审核，加入字幕轨仍需操作预览确认，不代表语义准确性或已自动成片"}
		}
		if input.Agent != nil && input.Agent.Production != nil {
			scope := "脚本、分镜、已解码的 WAV 与真实时间戳字幕已保存，可用于编排时间线"
			if input.Agent.Production.MatchImages {
				scope = "已保存配音、字幕及分镜选图结果，将用已校验的图片匹配编排"
			}
			output = map[string]any{"type": articleProductionID, "sessionId": input.Agent.ID, "projectId": p.ID, "projectRevision": input.ProjectRevision, "generatedAt": now(), "validationNode": "review-media", "scope": scope}
		}
		if input.InspectExport {
			output = map[string]any{"type": "export-quality", "projectId": p.ID, "projectRevision": input.ProjectRevision, "generatedAt": now(), "reviewedDependencies": deps, "scope": "本地成片解码、时长、画幅、黑场/冻结、音频电平/响度与削波候选；未覆盖字幕或语义质量，不自动修复"}
		}
		if input.DetectScenes {
			output = map[string]any{"type": "source-scenes", "projectId": p.ID, "projectRevision": input.ProjectRevision, "generatedAt": now(), "reviewedDependencies": deps, "scope": "本地画面切换候选与源时间/素材哈希；未分析剧情、人物、高光，不修改工程"}
		}
		for _, raw := range deps {
			var review map[string]json.RawMessage
			if json.Unmarshal(raw, &review) == nil && len(review["publishCopy"]) > 0 {
				output = map[string]any{"type": "publish-copy", "projectId": p.ID, "generatedAt": now(), "reviewedDependencies": deps, "scope": "已人工审核的标题、简介、标签及封面文字；不代表封面图片或对外发布"}
			}
		}
	default:
		return nil, errors.New("当前工作流节点未开放")
	}
	return json.Marshal(output)
}

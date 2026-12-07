package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
)

type ArticleExportSource struct {
	TaskID      string `json:"taskId"`
	OperationID string `json:"operationId"`
}

type ArticleVoiceAnchor struct {
	SegmentID         string `json:"segmentId"`
	ShotNumber        int    `json:"shotNumber"`
	AtMS              int64  `json:"atMs"`
	TranscriptSegment int    `json:"transcriptSegment"`
	TranscriptWord    int    `json:"transcriptWord,omitempty"`
}

type ArticleVoiceTiming struct {
	CutCount         int                  `json:"cutCount"`
	TranscriptSHA256 string               `json:"transcriptSha256"`
	Anchors          []ArticleVoiceAnchor `json:"anchors"`
	Fallback         string               `json:"fallback,omitempty"`
}

// Derive the article render from the only saved Project, using the supplied
// EDL's identity and revision solely as the caller's concurrency precondition.
func (s *Renderer) articleSnapshot(request RenderRequest) (Project, edl.Edl, error) {
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		return Project{}, doc, err
	}
	source := *request.Article
	if !renderIdentifier.MatchString(source.TaskID) || !renderIdentifier.MatchString(source.OperationID) ||
		!renderIdentifier.MatchString(doc.Project.Id) {
		return Project{}, doc, errors.New("文章导出来源无效")
	}
	directory := filepath.Join(s.directory, "projects", doc.Project.Id)
	saved, err := readArticleExportProject(directory, doc.Project.Id, doc.Project.Revision, source)
	if err != nil {
		return Project{}, doc, err
	}
	doc, err = ProjectEDL(saved)
	if err != nil {
		return Project{}, doc, err
	}
	mode := "burn-in"
	doc.Render.SubtitleMode = &mode
	raw, err := edl.Serialize(doc)
	if err != nil {
		return Project{}, doc, err
	}
	return s.snapshot(RenderRequest{ID: request.ID, EDL: raw, Assets: saved.Assets})
}

func readArticleExportProject(directory, projectID string, revision int64, source ArticleExportSource) (Project, error) {
	var saved Project
	path := filepath.Join(directory, "project.json")
	real, err := filepath.EvalSymlinks(path)
	if err != nil || real != path {
		return saved, errors.New("已保存的工程不可用")
	}
	file, err := os.Open(path)
	if err != nil {
		return saved, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, (16<<20)+1))
	if err != nil || len(data) > 16<<20 || json.Unmarshal(data, &saved) != nil ||
		saved.ID != projectID || saved.FormatVersion != 1 {
		return saved, errors.New("无法读取已保存的文章工程")
	}
	if saved.Revision != revision {
		return saved, errors.New("工程已变化，请核对当前时间线")
	}
	if AppliedArticleOperation(saved, source.TaskID) != source.OperationID {
		return saved, errors.New("文章导出与已保存的组合回执不一致")
	}
	return saved, nil
}

func AppliedArticleOperation(p Project, taskID string) string {
	id, _ := AppliedArticleAssembly(p, taskID)
	return id
}

func AppliedArticleAssembly(p Project, taskID string) (string, *ArticleVoiceTiming) {
	source, history := CurrentArticleAssembly(p)
	if history == nil || source.TaskID != taskID {
		return "", nil
	}
	_, voiceTiming := articleAssemblyRecord(history)
	var timing *ArticleVoiceTiming
	if len(voiceTiming) > 0 && json.Unmarshal(voiceTiming, &timing) != nil {
		timing = nil
	}
	return history.ID, timing
}

func articleAssemblyRecord(history *History) (ArticleExportSource, json.RawMessage) {
	if len(history.Operations) == 0 || history.Operations[0].Type != "registerAsset" {
		return ArticleExportSource{}, nil
	}
	var provenance struct {
		ProductionSource struct {
			TaskID      string          `json:"taskId"`
			Timing      string          `json:"timing"`
			VoiceTiming json.RawMessage `json:"voiceTiming"`
		} `json:"productionSource"`
	}
	if json.Unmarshal(history.Operations[0].Parameters, &provenance) != nil ||
		!renderIdentifier.MatchString(provenance.ProductionSource.TaskID) || provenance.ProductionSource.Timing != "proportional-plan" {
		return ArticleExportSource{}, nil
	}
	return ArticleExportSource{TaskID: provenance.ProductionSource.TaskID, OperationID: history.ID}, provenance.ProductionSource.VoiceTiming
}

func articleExportAssets(p Project) map[string]bool {
	required := make(map[string]bool)
	for _, clip := range p.Clips {
		required[clip.AssetID] = true
		if clip.ImportedAudioAssetID != "" {
			required[clip.ImportedAudioAssetID] = true
		}
	}
	return required
}

func renderArticle(ctx context.Context, p Project, doc edl.Edl, progress func(float64, string), photos *photoRenderSession) (string, error) {
	required := articleExportAssets(p)
	for _, asset := range p.Assets {
		if !required[asset.ID] {
			continue
		}
		digest, err := qualityHash(ctx, asset.Path)
		if err != nil || digest != asset.ContentSHA256 {
			return "", errors.New("文章成片的素材摘要已变化，请核对素材")
		}
	}
	return renderDocument(ctx, p, doc, func(value float64, phase string) {
		progress(value*.92, phase)
	}, photos)
}

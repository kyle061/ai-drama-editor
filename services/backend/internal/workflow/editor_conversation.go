package workflow

import (
	"auto-studio/backend/internal/editor"
	"encoding/json"
	"errors"
	"math"
	"sort"
)

type EditorFrame struct {
	AssetID    string  `json:"assetId"`
	MediaPath  string  `json:"mediaPath"`
	SourceHash string  `json:"sourceHash"`
	SourceMS   float64 `json:"sourceMs"`
}
type FrameEvidence struct {
	AssetID  string  `json:"assetId"`
	SourceMS float64 `json:"sourceMs"`
	SHA256   string  `json:"sha256"`
}
type EditorEvidence struct {
	Frames        []FrameEvidence `json:"frames"`
	Sampled       bool            `json:"sampled"`
	AudioAnalyzed bool            `json:"audioAnalyzed"`
}

func (e *Engine) CreateEditorConversation(req EditorRequest) (Task, error) {
	req.Conversation = true
	return e.createEditorPlanning(req)
}

func editorFrameSamples(p editor.Project, s *EditorSession) ([]EditorFrame, error) {
	frames := []EditorFrame{}
	if !s.InspectFrames {
		return frames, nil
	}
	clips := append([]editor.Clip(nil), p.Clips...)
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].TimelineInMS < clips[j].TimelineInMS })
	var total float64
	for _, c := range clips {
		if c.Track == "video" {
			total = math.Max(total, c.TimelineInMS+c.SourceOutMS-c.SourceInMS)
		}
	}
	for i := 0; i < 8; i++ {
		at := total * (float64(i) + .5) / 8
		for _, c := range clips {
			if c.Track != "video" || at < c.TimelineInMS || at >= c.TimelineInMS+c.SourceOutMS-c.SourceInMS {
				continue
			}
			for _, a := range p.Assets {
				if a.ID == c.AssetID && a.Status == "ready" && (a.Kind == "video" || a.Kind == "image") {
					sourceMS := math.Round((c.SourceInMS+at-c.TimelineInMS)*1000) / 1000
					if a.Kind == "image" {
						sourceMS = 0
					}
					frames = append(frames, EditorFrame{a.ID, a.Path, s.SourceHashes[a.ID], sourceMS})
					break
				}
			}
			break
		}
	}
	if len(frames) == 0 {
		return nil, problem("workflow_input", "请先导入视频或图片，再分析画面")
	}
	return frames, nil
}

func (e *Engine) editorContext(p editor.Project, s *EditorSession) (editor.AssistantContext, error) {
	return e.editorContextTranscripts(p, s, nil)
}

func (e *Engine) editorContextTranscripts(p editor.Project, s *EditorSession, transcripts []editor.AssistantTranscript) (editor.AssistantContext, error) {
	if !s.Conversation {
		return editor.AssistantContextFor(p, s.Input, transcripts)
	}
	ctx, err := editor.ConversationContextTranscripts(p, s.Input, transcripts)
	if err != nil {
		return ctx, err
	}
	history := []map[string]any{}
	id := s.ParentTaskID
	seen := map[string]bool{}
	for n := 0; id != "" && n < 12; n++ {
		if seen[id] {
			return ctx, errors.New("对话来源出现循环")
		}
		seen[id] = true
		parent, err := e.Get(id)
		if err != nil || parent.ProjectID != p.ID || parent.Input.Editor == nil || !parent.Input.Editor.Conversation {
			return ctx, problem("workflow_input", "对话来源不属于当前工程")
		}
		text := ""
		if parent.State == Succeeded {
			for _, step := range parent.Steps {
				var receipt editorReceipt
				if json.Unmarshal(step.Output, &receipt) == nil && receipt.Message != "" {
					text = receipt.Message
				}
			}
		}
		history = append(history, map[string]any{"user": parent.Input.Editor.Input.Goal, "assistant": text, "state": parent.State, "projectRevision": parent.Input.ProjectRevision, "historical": true})
		id = parent.Input.Editor.ParentTaskID
	}
	for i, j := 0, len(history)-1; i < j; i, j = i+1, j-1 {
		history[i], history[j] = history[j], history[i]
	}
	var current any
	if json.Unmarshal([]byte(ctx.Input), &current) != nil {
		return ctx, errors.New("当前时间线上下文无效")
	}
	data, err := json.Marshal(map[string]any{"currentProject": current, "history": history, "message": s.Input.Goal, "framesRequested": s.InspectFrames, "audioAnalyzed": false})
	if err != nil || len(data) > 1000000 {
		return ctx, problem("workflow_input", "对话上下文过大，请缩小素材范围")
	}
	ctx.Input = string(data)
	return ctx, nil
}

func validateFrameEvidence(frames []EditorFrame, evidence *EditorEvidence) bool {
	if evidence == nil || evidence.Sampled != (len(frames) > 0) || evidence.AudioAnalyzed || len(evidence.Frames) != len(frames) {
		return false
	}
	for i, f := range frames {
		v := evidence.Frames[i]
		if v.AssetID != f.AssetID || v.SourceMS != f.SourceMS || !isHexSHA(v.SHA256) {
			return false
		}
	}
	return true
}

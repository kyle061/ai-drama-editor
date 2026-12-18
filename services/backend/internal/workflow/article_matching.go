package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"sort"
	"strings"
)

const articleMatchTool = "match_article_images"
const articleMatchNode = "match-images"
const articleMatchLimit = 8

type articleMatchShot struct {
	SegmentID   string `json:"segmentId"`
	Description string `json:"description"`
	Narration   string `json:"narration"`
}

type articleMatchFrame struct {
	AssetID    string `json:"assetId"`
	MediaPath  string `json:"mediaPath"`
	SourceHash string `json:"sourceHash"`
	SourceMS   int    `json:"sourceMs"`
}

type articleImageMatch struct {
	SegmentID string `json:"segmentId"`
	AssetID   string `json:"assetId"`
	Reason    string `json:"reason"`
}

type articleMatchReceipt struct {
	Result struct {
		Matches []articleImageMatch `json:"matches"`
	} `json:"result"`
	Evidence struct {
		Frames []struct {
			AssetID  string  `json:"assetId"`
			SourceMS float64 `json:"sourceMs"`
			SHA256   string  `json:"sha256"`
		} `json:"frames"`
	} `json:"evidence"`
	ProviderID string `json:"providerId"`
	Model      string `json:"model"`
}

func articleMatchingTool() (Tool, error) {
	id := `{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,100}$"}`
	segment := `{"type":"string","pattern":"^[a-zA-Z0-9_-]{1,50}$"}`
	hash := `{"type":"string","pattern":"^[a-f0-9]{64}$"}`
	input := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["projectId","shots","frames"],"properties":{
		"projectId":` + id + `,
		"shots":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["segmentId","description","narration"],"properties":{"segmentId":` + segment + `,"description":{"type":"string","minLength":1,"maxLength":2000},"narration":{"type":"string","minLength":1,"maxLength":2000}}}},
		"frames":{"type":"array","minItems":1,"maxItems":8,"items":{"type":"object","additionalProperties":false,"required":["assetId","mediaPath","sourceHash","sourceMs"],"properties":{"assetId":` + id + `,"mediaPath":{"type":"string","minLength":1,"maxLength":10000},"sourceHash":` + hash + `,"sourceMs":{"const":0}}}}
	}}`)
	output := json.RawMessage(`{"type":"object","additionalProperties":false,"required":["result","evidence","providerId","model","usage","costUSD"],"properties":{
		"result":{"type":"object","additionalProperties":false,"required":["matches"],"properties":{"matches":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["segmentId","assetId","reason"],"properties":{"segmentId":` + segment + `,"assetId":` + id + `,"reason":{"type":"string","minLength":1,"maxLength":300}}}}}},
		"evidence":{"type":"object","additionalProperties":false,"required":["frames"],"properties":{"frames":{"type":"array","minItems":1,"maxItems":8,"items":{"type":"object","additionalProperties":false,"required":["assetId","sourceMs","sha256"],"properties":{"assetId":` + id + `,"sourceMs":{"const":0},"sha256":` + hash + `}}}}},
		"providerId":` + id + `,"model":{"type":"string","minLength":1,"maxLength":200},"usage":{"type":"object"},"costUSD":{"type":"null"}
	}}`)
	in, err := compileSchema(articleMatchTool+"-input.json", input)
	if err != nil {
		return Tool{}, err
	}
	out, err := compileSchema(articleMatchTool+"-output.json", output)
	if err != nil {
		return Tool{}, err
	}
	return Tool{articleMatchTool, "根据工程图片的实际内容匹配分镜", "model_frames", input, output, 120000, "manual-only; no automatic fallback", in, out}, nil
}

func articleVisualPictures(p editor.Project) ([]editor.Asset, error) {
	ready := make(map[string]editor.Asset)
	for _, asset := range p.Assets {
		ext := strings.ToLower(filepath.Ext(asset.Path))
		if asset.Kind == "image" && asset.Status == "ready" && (ext == ".png" || ext == ".jpg" || ext == ".jpeg") {
			ready[asset.ID] = asset
		}
	}
	pictures := make([]editor.Asset, 0, articleMatchLimit)
	take := func(id string) {
		if asset, ok := ready[id]; ok {
			pictures = append(pictures, asset)
			delete(ready, id)
		}
	}
	clips := append([]editor.Clip(nil), p.Clips...)
	sort.SliceStable(clips, func(i, j int) bool {
		return clips[i].TimelineInMS < clips[j].TimelineInMS
	})
	seen := make(map[string]bool)
	for _, clip := range clips {
		if !seen[clip.AssetID] {
			if _, ok := ready[clip.AssetID]; !ok {
				return nil, errors.New("AI 选图需要 PNG/JPEG 图片时间线")
			}
			take(clip.AssetID)
			seen[clip.AssetID] = true
		}
	}
	if len(pictures) > articleMatchLimit {
		return nil, errors.New("AI 选图最多比较 8 张图片，请缩小时间线图片范围")
	}
	for _, asset := range p.Assets {
		if len(pictures) == articleMatchLimit {
			break
		}
		take(asset.ID)
	}
	if len(pictures) == 0 {
		return nil, errors.New("当前工程没有可用于 AI 选图的 PNG/JPEG 图片")
	}
	return pictures, nil
}

func articleMatchFrames(ctx context.Context, p editor.Project) ([]articleMatchFrame, error) {
	pictures, err := articleVisualPictures(p)
	if err != nil {
		return nil, err
	}
	frames := make([]articleMatchFrame, 0, len(pictures))
	for _, asset := range pictures {
		if err := assemblyImage(ctx, p, asset.ID); err != nil {
			return nil, err
		}
		frames = append(frames, articleMatchFrame{AssetID: asset.ID, MediaPath: asset.Path, SourceHash: asset.ContentSHA256})
	}
	return frames, nil
}

func articleMatchShots(raw json.RawMessage) ([]articleMatchShot, error) {
	var board struct {
		Result struct {
			Shots []AssemblyShot `json:"shots"`
		} `json:"result"`
	}
	if json.Unmarshal(raw, &board) != nil || len(board.Result.Shots) == 0 {
		return nil, errors.New("选图缺少完整分镜")
	}
	shots := make([]articleMatchShot, 0, len(board.Result.Shots))
	for _, shot := range board.Result.Shots {
		shots = append(shots, articleMatchShot{shot.SegmentID, shot.Description, shot.Narration})
	}
	return shots, nil
}

func readArticleMatch(raw json.RawMessage, shots []articleMatchShot, frames []articleMatchFrame) (*articleMatchReceipt, error) {
	var receipt articleMatchReceipt
	if json.Unmarshal(raw, &receipt) != nil || len(receipt.Result.Matches) != len(shots) ||
		len(receipt.Evidence.Frames) != len(frames) {
		return nil, errors.New("选图结果缺少完整分镜匹配或附件凭据")
	}
	ids := make(map[string]bool, len(frames))
	for i, frame := range receipt.Evidence.Frames {
		if frame.AssetID != frames[i].AssetID || frame.SourceMS != 0 || !isHexSHA(frame.SHA256) {
			return nil, errors.New("选图附件与已核对的素材不一致")
		}
		ids[frame.AssetID] = true
	}
	for i, match := range receipt.Result.Matches {
		if match.SegmentID != shots[i].SegmentID || !ids[match.AssetID] || strings.TrimSpace(match.Reason) == "" {
			return nil, errors.New("选图结果引用了未知图片或分镜，或缺少理由")
		}
	}
	return &receipt, nil
}

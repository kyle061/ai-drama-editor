package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
)

func editorTranscriptAssets(p editor.Project, s *EditorSession) ([]editor.Asset, error) {
	if !validEditorTranscription(s) {
		return nil, errors.New("对话转写缺少ASR服务或字幕授权选择")
	}
	value, err := editor.AssistantContextFor(p, s.Input, nil)
	return value.Assets, err
}

// ASR receipts are analysis-only. They may be reused on retry, but never write
// cues to a live project until the original OperationPreview is confirmed.
func (e *Engine) editorTranscripts(p editor.Project, s *EditorSession, deps map[string]json.RawMessage) ([]editor.AssistantTranscript, error) {
	if !s.Input.Subtitles {
		return nil, nil
	}
	assets, err := editorTranscriptAssets(p, s)
	if err != nil {
		return nil, err
	}
	result := []editor.AssistantTranscript{}
	for i, asset := range assets {
		node := fmt.Sprintf("asr_%d", i)
		model := editorASRModel(s, node)
		raw := deps[node]
		var value any
		var receipt transcriptReceipt
		var identity struct {
			ProviderID string `json:"providerId"`
			Model      string `json:"model"`
		}
		if len(raw) == 0 || json.Unmarshal(raw, &value) != nil || e.tools["transcribe_audio"].output.Validate(value) != nil || json.Unmarshal(raw, &receipt) != nil || json.Unmarshal(raw, &identity) != nil || identity.ProviderID != model.ProviderID || identity.Model != model.ProviderModel || receipt.Result.AssetID != asset.ID || receipt.Result.SourceHash != s.SourceHashes[asset.ID] {
			return nil, errors.New("原声转写回执不完整或与工程素材/ASR服务不一致，未生成方案")
		}
		// Reuse the original mapper to validate true source times and language.
		if _, err = editor.TranscriptCommands(p, asset.ID, receipt.Result.Segments); err != nil {
			return nil, err
		}
		result = append(result, editor.AssistantTranscript{AssetID: asset.ID, Segments: receipt.Result.Segments})
	}
	return result, nil
}

func (e *Engine) executeEditorTranscription(ctx context.Context, node Node, input Input) (json.RawMessage, error) {
	if input.Agent != nil || !validEditorTranscription(input.Editor) {
		return nil, errors.New("转写工具与对话会话不匹配")
	}
	p, err := e.checkInput(input)
	if err != nil {
		return nil, err
	}
	if err = verifyEditorSources(ctx, p, input.Editor); err != nil {
		return nil, err
	}
	assets, err := editorTranscriptAssets(p, input.Editor)
	if err != nil {
		return nil, err
	}
	var asset *editor.Asset
	for i := range assets {
		if node.ID == fmt.Sprintf("asr_%d", i) {
			asset = &assets[i]
			break
		}
	}
	if asset == nil {
		return nil, errors.New("转写节点没有对应的当前工程原声")
	}
	model := editorASRModel(input.Editor, node.ID)
	params := map[string]any{"projectId": p.ID, "assetId": asset.ID, "mediaPath": asset.Path, "sourceHash": input.Editor.SourceHashes[asset.ID], "language": input.Editor.Input.Language, "editor": true, "expectedModel": model.ProviderModel}
	tool := e.tools["transcribe_audio"]
	if err = tool.input.Validate(params); err != nil {
		return nil, errors.New("原声转写输入不符合Schema")
	}
	response, err := e.requestTool(ctx, tool.ID, model.ProviderID, params)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, (64<<10)+1))
	if err != nil || len(data) > 64<<10 {
		return nil, errors.New("原声转写回执不可读或超过64KB，请拆分素材；已完成ASR分段缓存保留")
	}
	if response.StatusCode != http.StatusOK {
		var failure struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(data, &failure)
		if failure.Error == "" {
			failure.Error = "原声转写失败，请核对ASR服务后手动重试"
		}
		return data, errors.New(failure.Error)
	}
	// Validate this receipt without requiring other (possibly unfinished) nodes.
	var receipt transcriptReceipt
	var value any
	var identity struct {
		ProviderID string `json:"providerId"`
		Model      string `json:"model"`
	}
	if json.Unmarshal(data, &value) != nil || tool.output.Validate(value) != nil || json.Unmarshal(data, &receipt) != nil || json.Unmarshal(data, &identity) != nil || identity.ProviderID != model.ProviderID || identity.Model != model.ProviderModel || receipt.Result.AssetID != asset.ID || receipt.Result.SourceHash != input.Editor.SourceHashes[asset.ID] {
		return data, errors.New("原声转写回执与本次服务或素材不一致")
	}
	if _, err = editor.TranscriptCommands(p, asset.ID, receipt.Result.Segments); err != nil {
		return data, err
	}
	if _, err = e.checkInput(input); err != nil {
		return data, err
	}
	if err = verifyEditorSources(ctx, p, input.Editor); err != nil {
		return data, err
	}
	if err = ctx.Err(); err != nil {
		return data, err
	}
	return data, nil
}

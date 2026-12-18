package editor

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"
)

const sceneSplitLimit = 100

type SceneSplitResult struct {
	State
	Operations   []AtomicRecord    `json:"operations"`
	SourceHashes map[string]string `json:"sourceHashes"`
}

// PrepareSceneSplit measures source changes and compiles existing split commands
// against the selected timeline item. Persistence remains with the preview caller.
func (s *Renderer) PrepareSceneSplit(ctx context.Context, p Project, clipID string) (SceneSplitResult, error) {
	if p.FormatVersion != 1 || p.Mode != "edit" {
		return SceneSplitResult{}, errors.New("请在素材剪辑工程中选择要分割的视频片段")
	}
	position, err := index(&p, clipID)
	if err != nil || p.Clips[position].Track != "video" {
		return SceneSplitResult{}, errors.New("请在时间线选择要分割的视频片段")
	}
	clip := p.Clips[position]
	if clip.Locked || clip.MustKeep {
		return SceneSplitResult{}, errors.New("请先解除所选片段的锁定或必留设置")
	}
	if clip.TransitionIn != nil || clip.AudioStatus == "imported" {
		return SceneSplitResult{}, errors.New("含画面淡入或替换音频的片段请手动分割")
	}
	if _, err := protocol(p); err != nil {
		return SceneSplitResult{}, err
	}
	asset, err := sceneVideoAsset(p, clip.AssetID)
	if err != nil {
		return SceneSplitResult{}, err
	}
	directory, err := s.roughCutDirectory(p)
	if err != nil {
		return SceneSplitResult{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	scenes, err := detectAssetScenes(ctx, p, directory, asset, sceneCandidateLimit)
	if err != nil {
		return SceneSplitResult{}, err
	}
	if scenes.Truncated {
		return SceneSplitResult{}, errors.New("源视频画面切换过多，请拆成较短的素材再检测")
	}
	result := SceneSplitResult{
		State:        State{Clips: p.Clips, Cues: p.Cues},
		Operations:   []AtomicRecord{},
		SourceHashes: map[string]string{asset.ID: scenes.SHA256},
	}
	if result.Cues == nil {
		result.Cues = []Cue{}
	}
	commands := make([]Command, 0, len(scenes.Cuts))
	remainder := clip
	for _, cut := range scenes.Cuts {
		source := cut.SourceMS
		// Match the split command's arithmetic. Source times may contain
		// fractional milliseconds even in an otherwise frame-aligned project.
		at := remainder.TimelineInMS + source - remainder.SourceInMS
		left := at - remainder.TimelineInMS
		right := remainder.Duration() - left
		if left < 40 || right < 40 || left < remainder.AudioFadeInMS || right < remainder.AudioFadeOutMS {
			continue
		}
		if len(commands) == sceneSplitLimit {
			return SceneSplitResult{}, errors.New("单个片段最多批量分割 100 处，请选择更短的时间线范围")
		}
		rightID := splitIdentity("clip", clip.ID, fmt.Sprintf("%s:%d", scenes.SHA256, ticks(source)))
		if slices.ContainsFunc(p.Clips, func(clip Clip) bool { return clip.ID == rightID }) {
			return SceneSplitResult{}, errors.New("分割目标已存在，请重新选择时间线片段")
		}
		commands = append(commands, Command{Type: "split", ClipID: remainder.ID, AtSourceMS: &source, RightID: rightID})
		remainder.ID = rightID
		remainder.TimelineInMS = at
		remainder.SourceInMS += left
		remainder.AudioFadeInMS = 0
	}
	if len(commands) != 0 {
		applied, err := ApplyCommands(p, commands)
		if err != nil {
			return SceneSplitResult{}, err
		}
		result.Clips = applied.Project.Clips
		if applied.Project.Cues != nil {
			result.Cues = applied.Project.Cues
		}
		result.Operations = applied.Operations
	}
	return result, ctx.Err()
}

// VerifySceneSplitSource checks the original measured source at confirmation.
func (s *Renderer) VerifySceneSplitSource(ctx context.Context, p Project, sourceHashes map[string]string) error {
	if len(sourceHashes) != 1 {
		return errors.New("分割预览缺少源素材记录，请重新检测")
	}
	directory, err := s.roughCutDirectory(p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	for id, expected := range sourceHashes {
		if _, err := hex.DecodeString(expected); len(expected) != 64 || err != nil {
			return errors.New("分割预览的源素材记录无效，请重新检测")
		}
		asset, err := sceneVideoAsset(p, id)
		if err != nil {
			return err
		}
		file, err := roughCutFile(p, directory, asset)
		if err != nil {
			return err
		}
		digest, err := roughCutHash(ctx, file, asset)
		if err != nil {
			return err
		}
		if digest != expected {
			return errors.New("源素材已变化，请重新导入后再检测")
		}
	}
	return nil
}

func sceneVideoAsset(p Project, id string) (Asset, error) {
	for _, asset := range p.Assets {
		if asset.ID == id && asset.Kind == "video" && asset.Status == "ready" && asset.DurationMS > 0 && !math.IsInf(asset.DurationMS, 0) {
			return asset, nil
		}
	}
	return Asset{}, errors.New("所选片段的源视频不可用，请重新导入")
}

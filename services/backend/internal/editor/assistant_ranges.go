package editor

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"math"
	"sort"
	"strconv"
)

// Compile repeated source selections into existing split operations. The
// caller's project is never changed; the normal preview remains the commit.
// IDs depend only on the original clip/range, so saved proposals reopen with
// the same editable clip identities, without requesting the model again.
func expandAssistantRanges(p Project, reply assistantReply) (CommandResult, assistantReply, error) {
	result := CommandResult{Project: p, Operations: []AtomicRecord{}}
	if hasVideoLayout(p) {
		return result, reply, errors.New("当前工程含叠加画面，请先手动调整图层；自动范围重排尚未支持多图层联动，未修改工程")
	}
	groups := map[string][]int{}
	byID := map[string]Clip{}
	occupied := map[string]bool{}
	for _, clip := range p.Clips {
		occupied[clip.ID] = true
		if clip.Track == "video" {
			byID[clip.ID] = clip
		}
	}
	for i, keep := range reply.Keep {
		groups[keep.ClipID] = append(groups[keep.ClipID], i)
	}
	// Validate all ranges against the unsplit cues. Splitting first would mask
	// a sentence boundary by turning one sentence into two separately valid cues.
	for clipID, indices := range groups {
		clip, ok := byID[clipID]
		if !ok {
			return result, reply, errors.New("AI引用了缺失片段，未修改工程")
		}
		for _, i := range indices {
			keep := reply.Keep[i]
			if math.IsNaN(keep.SourceInMS) || math.IsNaN(keep.SourceOutMS) || math.IsInf(keep.SourceInMS, 0) || math.IsInf(keep.SourceOutMS, 0) || keep.SourceInMS < clip.SourceInMS || keep.SourceOutMS > clip.SourceOutMS || keep.SourceOutMS-keep.SourceInMS < 40 {
				return result, reply, errors.New("AI引用了越界或无效源范围，未修改工程")
			}
			for _, cue := range p.Cues {
				if cue.ClipID != clipID {
					continue
				}
				start, end := clip.SourceInMS+cue.OffsetMS, clip.SourceInMS+cue.OffsetMS+cue.DurationMS
				if keep.SourceInMS > start+1 && keep.SourceInMS < end-1 || keep.SourceOutMS > start+1 && keep.SourceOutMS < end-1 {
					return result, reply, errors.New("剪辑边界会截断完整字幕，请延长目标时长或人工选择范围")
				}
			}
		}
		if len(indices) < 2 {
			continue
		}
		if clip.Locked || clip.MustKeep {
			return result, reply, errors.New("多段剪辑不能拆分锁定或必留片段，请人工选择保留范围")
		}
		for _, c := range p.Clips {
			if c.Track == "audio" {
				return result, reply, errors.New("工程含独立音轨，请先人工处理配乐与剪辑的同步关系；可以单独生成字幕")
			}
		}
		for _, c := range p.Cues {
			if c.ClipID == "" {
				return result, reply, errors.New("工程含绝对时间字幕，请先人工处理同步关系；可以单独生成字幕")
			}
		}
		sort.Slice(indices, func(i, j int) bool { return reply.Keep[indices[i]].SourceInMS < reply.Keep[indices[j]].SourceInMS })
		for j := 1; j < len(indices); j++ {
			if reply.Keep[indices[j-1]].SourceOutMS > reply.Keep[indices[j]].SourceInMS {
				return result, reply, errors.New("同一源片段的保留范围重复或重叠，未修改工程")
			}
		}
	}
	// Source order makes compilation deterministic across process restarts.
	for _, clip := range p.Clips {
		indices := groups[clip.ID]
		for j := len(indices) - 1; j > 0; j-- {
			i := indices[j]
			keep := reply.Keep[i]
			key := clip.ID + ":" + strconv.FormatFloat(keep.SourceInMS, 'f', -1, 64) + ":" + strconv.FormatFloat(keep.SourceOutMS, 'f', -1, 64)
			hash := sha256.Sum256([]byte(key))
			rightID := "clip_ai_" + hex.EncodeToString(hash[:12])
			if occupied[rightID] {
				return result, reply, errors.New("自动分段标识与已有片段冲突，请重新选择范围")
			}
			at := clip.TimelineInMS + keep.SourceInMS - clip.SourceInMS
			split, err := ApplyCommands(result.Project, []Command{{Type: "split", ClipID: clip.ID, AtMS: &at, RightID: rightID}})
			if err != nil {
				return result, reply, err
			}
			result.Project = split.Project
			result.Operations = append(result.Operations, split.Operations...)
			occupied[rightID] = true
			reply.Keep[i].ClipID = rightID
		}
	}
	return result, reply, nil
}

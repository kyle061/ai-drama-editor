package editor

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"sort"
)

// Derived split identities must be stable between an approved preview and its
// detached execution. Existing project identities are never rewritten.
func splitIdentity(prefix, original, right string) string {
	h := sha256.Sum256([]byte(original + "\x00" + right))
	return fmt.Sprintf("%s_split_%x", prefix, h[:16])
}

type Command struct {
	Type            string          `json:"type"`
	ClipID          string          `json:"clipId,omitempty"`
	CueID           string          `json:"cueId,omitempty"`
	AssetID         string          `json:"assetId,omitempty"`
	RightID         string          `json:"rightId,omitempty"`
	Clip            *Clip           `json:"clip,omitempty"`
	Cue             *Cue            `json:"cue,omitempty"`
	AtMS            *float64        `json:"atMs,omitempty"`
	AtSourceMS      *float64        `json:"atSourceMs,omitempty"`
	SourceInMS      *float64        `json:"sourceInMs,omitempty"`
	SourceOutMS     *float64        `json:"sourceOutMs,omitempty"`
	TimelineInMS    *float64        `json:"timelineInMs,omitempty"`
	Volume          *float64        `json:"volume,omitempty"`
	FadeInMS        *float64        `json:"fadeInMs,omitempty"`
	FadeOutMS       *float64        `json:"fadeOutMs,omitempty"`
	CropX           *float64        `json:"cropX,omitempty"`
	CropY           *float64        `json:"cropY,omitempty"`
	Locked          *bool           `json:"locked,omitempty"`
	MustKeep        *bool           `json:"mustKeep,omitempty"`
	OverrideLock    bool            `json:"overrideLock,omitempty"`
	ReleaseMustKeep bool            `json:"releaseMustKeep,omitempty"`
	Ripple          *bool           `json:"ripple,omitempty"`
	Transition      *Transition     `json:"transition,omitempty"`
	Speed           *float64        `json:"speed,omitempty"`
	Filter          *ClipFilter     `json:"filter,omitempty"`
	Track           string          `json:"track,omitempty"`
	Clips           []Clip          `json:"clips,omitempty"`
	Text            *string         `json:"text,omitempty"`
	OffsetMS        *float64        `json:"offsetInClipMs,omitempty"`
	DurationMS      *float64        `json:"durationMs,omitempty"`
	ManualProof     *bool           `json:"manualProof,omitempty"`
	Style           json.RawMessage `json:"style,omitempty"`
	VideoLayer      *int            `json:"videoLayer,omitempty"`
	Box             json.RawMessage `json:"box,omitempty"`
}

func index(p *Project, clipID string) (int, error) {
	for i, c := range p.Clips {
		if c.ID == clipID {
			return i, nil
		}
	}
	return -1, errors.New("找不到片段")
}
func mutable(c Clip, override bool) error {
	if c.Locked && !override {
		return errors.New("片段已锁定，请先解锁")
	}
	return nil
}
func shift(p *Project, track string, layer int, at, delta float64, except string) error {
	for i := range p.Clips {
		c := &p.Clips[i]
		if c.ID != except && c.Track == track && c.layer() == layer && c.TimelineInMS >= at-0.5 {
			if c.Locked && delta != 0 {
				return errors.New("后续片段已锁定，不能进行波纹编辑")
			}
			c.TimelineInMS += delta
		}
	}
	return nil
}
func cueMutable(p *Project, c Cue, override bool) error {
	if c.ClipID == "" {
		return nil
	}
	i, err := index(p, c.ClipID)
	if err != nil {
		return err
	}
	return mutable(p.Clips[i], override)
}
func apply(p *Project, cmd Command) error {
	for _, v := range []*float64{cmd.AtMS, cmd.AtSourceMS, cmd.SourceInMS, cmd.SourceOutMS, cmd.TimelineInMS, cmd.Volume, cmd.CropX, cmd.CropY, cmd.OffsetMS, cmd.DurationMS, cmd.FadeInMS, cmd.FadeOutMS, cmd.Speed} {
		if v != nil && (math.IsNaN(*v) || math.IsInf(*v, 0)) {
			return errors.New("时间与数值必须有效")
		}
	}
	if cmd.Type == "addCue" {
		if cmd.Cue == nil {
			return errors.New("缺少字幕")
		}
		for _, c := range p.Cues {
			if c.ID == cmd.Cue.ID {
				return nil
			}
		}
		if err := cueMutable(p, *cmd.Cue, cmd.OverrideLock); err != nil {
			return err
		}
		p.Cues = append(p.Cues, *cmd.Cue)
		return nil
	}
	if cmd.Type == "updateCue" || cmd.Type == "deleteCue" {
		for i := range p.Cues {
			c := &p.Cues[i]
			if c.ID != cmd.CueID {
				continue
			}
			if err := cueMutable(p, *c, cmd.OverrideLock); err != nil {
				return err
			}
			if cmd.Type == "deleteCue" {
				p.Cues = append(p.Cues[:i], p.Cues[i+1:]...)
				return nil
			}
			if cmd.Text != nil {
				if *cmd.Text != c.Text && c.Role == "source" {
					for j := range p.Cues {
						if p.Cues[j].GroupID == c.GroupID && p.Cues[j].ID != c.ID {
							p.Cues[j].Stale = true
						}
					}
				}
				c.Text = *cmd.Text
			}
			if cmd.OffsetMS != nil {
				c.OffsetMS = *cmd.OffsetMS
			}
			if cmd.DurationMS != nil {
				c.DurationMS = *cmd.DurationMS
			}
			if cmd.ManualProof != nil {
				c.ManualProof = *cmd.ManualProof
				if c.ManualProof {
					c.Stale = false
				}
			}
			if cmd.Style != nil {
				c.Style = cmd.Style
			}
			return nil
		}
		return errors.New("找不到字幕")
	}
	if cmd.Type == "closeGaps" || cmd.Type == "replaceTrackClips" {
		if cmd.Track != "video" && cmd.Track != "audio" {
			return errors.New("轨道必须为 video 或 audio")
		}
		if cmd.Type == "closeGaps" {
			return closeGaps(p, cmd.Track, cmd.OverrideLock)
		}
		return replaceTrackClips(p, cmd.Track, cmd.Clips, cmd.OverrideLock)
	}
	if cmd.Type == "addClip" {
		if cmd.Clip == nil {
			return errors.New("缺少片段")
		}
		for _, c := range p.Clips {
			if c.ID == cmd.Clip.ID {
				return nil
			}
		}
		c := *cmd.Clip
		if (c.VideoLayer != 0 || c.Box != nil) && !VideoLayersEnabled() {
			return errors.New("画面叠加尚未启用，请先更新兼容版本")
		}
		if c.TimelineInMS < 0 {
			c.TimelineInMS = 0
			for _, other := range p.Clips {
				if other.Track == c.Track && other.layer() == c.layer() {
					c.TimelineInMS = math.Max(c.TimelineInMS, other.TimelineInMS+other.Duration())
				}
			}
		}
		if cmd.Ripple == nil || *cmd.Ripple {
			if err := shift(p, c.Track, c.layer(), c.TimelineInMS, c.Duration(), ""); err != nil {
				return err
			}
		}
		p.Clips = append(p.Clips, c)
		return nil
	}
	i, err := index(p, cmd.ClipID)
	if err != nil {
		return err
	}
	c := p.Clips[i]
	if cmd.Type != "setLock" {
		if err = mutable(c, cmd.OverrideLock); err != nil {
			return err
		}
	}
	switch cmd.Type {
	case "setLock":
		if cmd.Locked != nil {
			p.Clips[i].Locked = *cmd.Locked
		}
		if cmd.MustKeep != nil {
			p.Clips[i].MustKeep = *cmd.MustKeep
		}
	case "setVolume":
		if cmd.Volume == nil || *cmd.Volume < 0 || *cmd.Volume > 2 {
			return errors.New("音量必须为 0～200%")
		}
		p.Clips[i].Volume = *cmd.Volume
	case "setAudioFades":
		if cmd.FadeInMS == nil || cmd.FadeOutMS == nil || *cmd.FadeInMS < 0 || *cmd.FadeOutMS < 0 || *cmd.FadeInMS+*cmd.FadeOutMS > c.Duration() {
			return errors.New("声音淡入与淡出时长之和不能超过片段时长")
		}
		p.Clips[i].AudioFadeInMS = *cmd.FadeInMS
		p.Clips[i].AudioFadeOutMS = *cmd.FadeOutMS
	case "setVideoLayout":
		if !VideoLayersEnabled() {
			return errors.New("画面叠加尚未启用，请先更新兼容版本")
		}
		if c.Track != "video" {
			return errors.New("声音片段不能设置画面布局")
		}
		if cmd.VideoLayer != nil {
			if *cmd.VideoLayer < 0 || *cmd.VideoLayer > 3 {
				return errors.New("最多支持4层画面")
			}
			p.Clips[i].VideoLayer = *cmd.VideoLayer
		}
		if cmd.Box != nil {
			box, err := decodeVideoBox(cmd.Box)
			if err != nil {
				return err
			}
			p.Clips[i].Box = box
		}

	case "setCrop":
		if cmd.CropX == nil || cmd.CropY == nil || *cmd.CropX < 0 || *cmd.CropX > 1 || *cmd.CropY < 0 || *cmd.CropY > 1 {
			return errors.New("画面焦点必须为 0～1")
		}
		p.Clips[i].CropX = *cmd.CropX
		p.Clips[i].CropY = *cmd.CropY
	case "setTransition":
		if cmd.Transition != nil && (cmd.Transition.Type != "fade" && cmd.Transition.Type != "flash" || cmd.Transition.DurationMS < 40 || cmd.Transition.DurationMS > 2000 || cmd.Transition.DurationMS > c.Duration()) {
			return errors.New("转场需为 fade 或 flash，时长 40～2000 毫秒")
		}
		p.Clips[i].TransitionIn = cmd.Transition
	case "setTransitionOut":
		if cmd.Transition != nil && (cmd.Transition.Type != "fade" || cmd.Transition.DurationMS < 40 || cmd.Transition.DurationMS > 2000 || cmd.Transition.DurationMS > c.Duration()) {
			return errors.New("淡出需为 40～2000 毫秒")
		}
		p.Clips[i].TransitionOut = cmd.Transition
	case "setSpeed":
		if cmd.Speed == nil || *cmd.Speed < 0.25 || *cmd.Speed > 4 {
			return errors.New("倍速需在 0.25x 到 4x 之间")
		}
		oldSpeed, oldDuration := c.SpeedValue(), c.Duration()
		newSpeed := math.Round(*cmd.Speed*100) / 100
		p.Clips[i].Speed = newSpeed
		newDuration := p.Clips[i].Duration()
		ratio := oldSpeed / newSpeed
		for j := range p.Cues {
			if p.Cues[j].ClipID == c.ID {
				p.Cues[j].OffsetMS = math.Round(p.Cues[j].OffsetMS * ratio)
				p.Cues[j].DurationMS = math.Max(40, math.Round(p.Cues[j].DurationMS*ratio))
			}
		}
		if err = shift(p, c.Track, c.layer(), c.TimelineInMS+oldDuration, newDuration-oldDuration, c.ID); err != nil {
			return err
		}
	case "setFilter":
		if cmd.Filter != nil {
			if err = validateFilter(*cmd.Filter); err != nil {
				return err
			}
		}
		p.Clips[i].Filter = cmd.Filter
	case "clearAudio":
		p.Clips[i].AudioStatus = "none"
		p.Clips[i].ImportedAudioAssetID = ""
	case "attachImportedAudio":
		found := false
		for _, a := range p.Assets {
			if a.ID == cmd.AssetID && a.HasAudio {
				found = true
			}
		}
		if !found {
			return errors.New("找不到可用音频素材")
		}
		p.Clips[i].AudioStatus = "imported"
		p.Clips[i].ImportedAudioAssetID = cmd.AssetID
	case "split":
		if cmd.RightID == "" {
			return errors.New("缺少右片段标识")
		}
		for _, other := range p.Clips {
			if other.ID == cmd.RightID {
				return nil
			}
		}
		var at float64
		if cmd.AtSourceMS != nil {
			at = c.TimelineInMS + *cmd.AtSourceMS - c.SourceInMS
		} else if cmd.AtMS != nil {
			at = *cmd.AtMS
		} else {
			return errors.New("缺少分割点")
		}
		offset := at - c.TimelineInMS
		if offset < 40 || c.Duration()-offset < 40 {
			return errors.New("分割点距离两端至少 40 毫秒")
		}
		if offset < c.AudioFadeInMS || c.Duration()-offset < c.AudioFadeOutMS {
			return errors.New("分割点位于声音淡入淡出区域，请先缩短声音淡入淡出时长")
		}
		right := c
		right.ID = cmd.RightID
		right.TimelineInMS = at
		right.SourceInMS = c.SourceInMS + offset
		right.AudioFadeInMS = 0
		p.Clips[i].AudioFadeOutMS = 0
		p.Clips[i].SourceOutMS = c.SourceInMS + offset
		groups := map[string]string{}
		extra := []Cue{}
		for j := range p.Cues {
			cue := &p.Cues[j]
			if cue.ClipID != c.ID {
				continue
			}
			end := cue.OffsetMS + cue.DurationMS
			if end <= offset {
				continue
			}
			group := groups[cue.GroupID]
			if group == "" {
				group = splitIdentity("grp", cue.GroupID, right.ID)
				groups[cue.GroupID] = group
			}
			if cue.OffsetMS >= offset {
				cue.ClipID = right.ID
				cue.GroupID = group
				cue.OffsetMS -= offset
			} else {
				other := *cue
				other.ID = splitIdentity("cue", cue.ID, right.ID)
				other.GroupID = group
				other.ClipID = right.ID
				other.OffsetMS = 0
				other.DurationMS = end - offset
				cue.DurationMS = offset - cue.OffsetMS
				extra = append(extra, other)
			}
		}
		p.Cues = append(p.Cues, extra...)
		p.Clips = append(p.Clips, right)
	case "trim":
		start, end := c.SourceInMS, c.SourceOutMS
		if cmd.SourceInMS != nil {
			start = *cmd.SourceInMS
		}
		if cmd.SourceOutMS != nil {
			end = *cmd.SourceOutMS
		}
		if start < 0 || end-start < 40 {
			return errors.New("裁切后至少保留 40 毫秒")
		}
		if c.AudioFadeInMS+c.AudioFadeOutMS > end-start {
			return errors.New("裁切后不足以容纳声音淡入淡出，请先缩短淡入淡出时长")
		}
		head := start - c.SourceInMS
		kept := []Cue{}
		for _, cue := range p.Cues {
			if cue.ClipID == c.ID {
				cue.OffsetMS -= head
				if cue.OffsetMS < 0 {
					cue.DurationMS += cue.OffsetMS
					cue.OffsetMS = 0
				}
				if cue.OffsetMS >= end-start || cue.DurationMS <= 0 {
					continue
				}
				cue.DurationMS = math.Min(cue.DurationMS, end-start-cue.OffsetMS)
			}
			kept = append(kept, cue)
		}
		p.Cues = kept
		p.Clips[i].SourceInMS = start
		p.Clips[i].SourceOutMS = end
		if cmd.Ripple == nil || *cmd.Ripple {
			if err = shift(p, c.Track, c.layer(), c.TimelineInMS+c.Duration(), end-start-c.Duration(), c.ID); err != nil {
				return err
			}
		}
	case "delete":
		if c.MustKeep && !cmd.ReleaseMustKeep {
			return errors.New("必留片段不能删除")
		}
		p.Clips = append(p.Clips[:i], p.Clips[i+1:]...)
		kept := []Cue{}
		for _, cue := range p.Cues {
			if cue.ClipID != c.ID {
				kept = append(kept, cue)
			}
		}
		p.Cues = kept
		if cmd.Ripple == nil || *cmd.Ripple {
			if err = shift(p, c.Track, c.layer(), c.TimelineInMS+c.Duration(), -c.Duration(), c.ID); err != nil {
				return err
			}
		}
	case "move":
		if cmd.VideoLayer != nil {
			if !VideoLayersEnabled() || c.Track != "video" || *cmd.VideoLayer < 0 || *cmd.VideoLayer > 3 || cmd.Ripple == nil || *cmd.Ripple {
				return errors.New("跨画面层移动需0～3层及非波纹模式")
			}
			p.Clips[i].VideoLayer = *cmd.VideoLayer
		}
		if cmd.Ripple != nil && !*cmd.Ripple {
			if cmd.TimelineInMS == nil || *cmd.TimelineInMS < 0 {
				return errors.New("缺少有效移动位置")
			}
			p.Clips[i].TimelineInMS = *cmd.TimelineInMS
			return nil
		}
		if cmd.TimelineInMS == nil {
			return errors.New("缺少移动位置")
		}
		p.Clips = append(p.Clips[:i], p.Clips[i+1:]...)
		if err = shift(p, c.Track, c.layer(), c.TimelineInMS+c.Duration(), -c.Duration(), ""); err != nil {
			return err
		}
		target := math.Max(0, *cmd.TimelineInMS)
		for _, other := range p.Clips {
			if other.Track == c.Track && other.layer() == c.layer() && target > other.TimelineInMS && target < other.TimelineInMS+other.Duration() {
				return errors.New("请移动到片段边界或空白处")
			}
		}
		if err = shift(p, c.Track, c.layer(), target, c.Duration(), ""); err != nil {
			return err
		}
		c.TimelineInMS = target
		p.Clips = append(p.Clips, c)
	default:
		return fmt.Errorf("不支持的原子操作 %s", cmd.Type)
	}
	return nil
}

func validateFilter(filter ClipFilter) error {
	switch filter.Preset {
	case "none", "cinema", "suspense", "warm", "cool", "bw":
	default:
		return errors.New("未知滤镜预设")
	}
	if filter.Brightness != nil && (*filter.Brightness < -1 || *filter.Brightness > 1) {
		return errors.New("亮度必须在 -1 到 1 之间")
	}
	if filter.Contrast != nil && (*filter.Contrast < 0 || *filter.Contrast > 3) {
		return errors.New("对比度必须在 0 到 3 之间")
	}
	if filter.Saturation != nil && (*filter.Saturation < 0 || *filter.Saturation > 3) {
		return errors.New("饱和度必须在 0 到 3 之间")
	}
	return nil
}

func closeGaps(p *Project, track string, override bool) error {
	lanes := map[int][]int{}
	for i := range p.Clips {
		if p.Clips[i].Track == track {
			lanes[p.Clips[i].layer()] = append(lanes[p.Clips[i].layer()], i)
		}
	}
	for _, indexes := range lanes {
		sort.SliceStable(indexes, func(i, j int) bool {
			return p.Clips[indexes[i]].TimelineInMS < p.Clips[indexes[j]].TimelineInMS
		})
		cursor := 0.0
		for _, index := range indexes {
			clip := &p.Clips[index]
			if math.Abs(clip.TimelineInMS-cursor) > 1 {
				if err := mutable(*clip, override); err != nil {
					return err
				}
				clip.TimelineInMS = cursor
			}
			cursor += clip.Duration()
		}
	}
	return nil
}

func replaceTrackClips(p *Project, track string, replacements []Clip, override bool) error {
	existing := []Clip{}
	for _, clip := range p.Clips {
		if clip.Track == track {
			existing = append(existing, clip)
			if err := mutable(clip, override); err != nil {
				return err
			}
		}
	}
	assets := map[string]Asset{}
	for _, asset := range p.Assets {
		assets[asset.ID] = asset
	}
	ids := map[string]bool{}
	for _, clip := range p.Clips {
		if clip.Track != track {
			ids[clip.ID] = true
		}
	}
	for _, clip := range replacements {
		if clip.ID == "" || ids[clip.ID] {
			return errors.New("重组片段标识重复")
		}
		ids[clip.ID] = true
		asset, ok := assets[clip.AssetID]
		if !ok {
			return fmt.Errorf("找不到素材 %s", clip.AssetID)
		}
		if math.IsNaN(clip.TimelineInMS) || math.IsInf(clip.TimelineInMS, 0) || clip.TimelineInMS < 0 ||
			math.IsNaN(clip.SourceInMS) || math.IsInf(clip.SourceInMS, 0) || clip.SourceInMS < 0 ||
			math.IsNaN(clip.SourceOutMS) || math.IsInf(clip.SourceOutMS, 0) ||
			clip.SourceOutMS-clip.SourceInMS < 40 ||
			(asset.Kind != "image" && clip.SourceOutMS > asset.DurationMS+20) ||
			clip.SpeedValue() < 0.25 || clip.SpeedValue() > 4 {
			return errors.New("重组片段时间范围无效")
		}
	}
	oldCues := []struct {
		cue                 Cue
		assetID             string
		sourceIn, sourceOut float64
	}{}
	for _, cue := range p.Cues {
		for _, clip := range existing {
			if cue.ClipID == clip.ID {
				spd := clip.SpeedValue()
				oldCues = append(oldCues, struct {
					cue                 Cue
					assetID             string
					sourceIn, sourceOut float64
				}{cue: cue, assetID: clip.AssetID, sourceIn: clip.SourceInMS + math.Round(cue.OffsetMS*spd), sourceOut: clip.SourceInMS + math.Round((cue.OffsetMS+cue.DurationMS)*spd)})
				break
			}
		}
	}
	oldIDs := map[string]bool{}
	for _, clip := range existing {
		oldIDs[clip.ID] = true
	}
	keptClips := p.Clips[:0]
	for _, clip := range p.Clips {
		if !oldIDs[clip.ID] {
			keptClips = append(keptClips, clip)
		}
	}
	p.Clips = keptClips
	keptCues := p.Cues[:0]
	for _, cue := range p.Cues {
		if cue.ClipID == "" || !oldIDs[cue.ClipID] {
			keptCues = append(keptCues, cue)
		}
	}
	p.Cues = keptCues
	placed := make([]Clip, 0, len(replacements))
	cursor := 0.0
	for _, raw := range replacements {
		next := raw
		next.Track = track
		next.TimelineInMS = cursor
		cursor += next.Duration()
		placed = append(placed, next)
		p.Clips = append(p.Clips, next)
	}
	groupRemap := map[string]string{}
	for _, clip := range placed {
		spd := clip.SpeedValue()
		for _, item := range oldCues {
			if item.assetID != clip.AssetID {
				continue
			}
			overlapIn := math.Max(clip.SourceInMS, item.sourceIn)
			overlapOut := math.Min(clip.SourceOutMS, item.sourceOut)
			if overlapOut-overlapIn < 120 {
				continue
			}
			key := clip.ID + ":" + item.cue.GroupID
			if groupRemap[key] == "" {
				groupRemap[key] = id("grp")
			}
			rebound := item.cue
			rebound.ID = id("cue")
			rebound.GroupID = groupRemap[key]
			rebound.ClipID = clip.ID
			rebound.OffsetMS = math.Round((overlapIn - clip.SourceInMS) / spd)
			rebound.DurationMS = math.Max(40, math.Round((overlapOut-overlapIn)/spd))
			rebound.AbsoluteMS = nil
			p.Cues = append(p.Cues, rebound)
		}
	}
	return nil
}

func affected(a, b State) (State, State) {
	before, after := State{[]Clip{}, []Cue{}}, State{[]Clip{}, []Cue{}}
	for _, c := range a.Clips {
		found := false
		for _, d := range b.Clips {
			if c.ID == d.ID && reflect.DeepEqual(c, d) {
				found = true
			}
		}
		if !found {
			before.Clips = append(before.Clips, c)
		}
	}
	for _, c := range b.Clips {
		found := false
		for _, d := range a.Clips {
			if c.ID == d.ID && reflect.DeepEqual(c, d) {
				found = true
			}
		}
		if !found {
			after.Clips = append(after.Clips, c)
		}
	}
	for _, c := range a.Cues {
		found := false
		for _, d := range b.Cues {
			if c.ID == d.ID && reflect.DeepEqual(c, d) {
				found = true
			}
		}
		if !found {
			before.Cues = append(before.Cues, c)
		}
	}
	for _, c := range b.Cues {
		found := false
		for _, d := range a.Cues {
			if c.ID == d.ID && reflect.DeepEqual(c, d) {
				found = true
			}
		}
		if !found {
			after.Cues = append(after.Cues, c)
		}
	}
	return before, after
}
func (s *Store) Edit(projectID, label string, commands []Command) (Preview, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Preview{}, errors.New("找不到工程")
	}
	if _, busy := s.running[projectID]; busy {
		return Preview{}, errors.New("任务进行中，请等待或取消")
	}
	result, err := ApplyCommands(p, commands)
	if err != nil {
		return Preview{}, err
	}
	return s.prepare(p, result.Project, "edit", label, result.Operations, nil)
}

// CommandResult is detached: the caller must still stage, review and confirm
// through the existing operation protocol before saving/publishing anything.
type CommandResult struct {
	Project    Project        `json:"project"`
	Operations []AtomicRecord `json:"operations"`
}

func ApplyCommands(p Project, commands []Command) (CommandResult, error) {
	if len(commands) == 0 || len(commands) > 200 {
		return CommandResult{}, errors.New("编辑批次需为 1～200 个操作")
	}
	return applyCompiled(p, len(commands), func(_ Project, i int) (Command, error) { return commands[i], nil })
}

func commandTarget(cmd Command) string {
	if cmd.Cue != nil {
		return cmd.Cue.ID
	}
	if cmd.Clip != nil {
		return cmd.Clip.ID
	}
	if cmd.ClipID != "" {
		return cmd.ClipID
	}
	return cmd.CueID
}

func applyCompiled(p Project, count int, compile func(Project, int) (Command, error)) (CommandResult, error) {
	next, err := clone(p)
	if err != nil {
		return CommandResult{}, err
	}
	records := []AtomicRecord{}
	for i := 0; i < count; i++ {
		cmd, err := compile(next, i)
		if err != nil {
			return CommandResult{}, err
		}
		old, err := clone(next)
		if err != nil {
			return CommandResult{}, err
		}
		if err = apply(&next, cmd); err != nil {
			return CommandResult{}, err
		}
		before, after := affected(State{old.Clips, old.Cues}, State{next.Clips, next.Cues})
		params, err := json.Marshal(cmd)
		if err != nil {
			return CommandResult{}, err
		}
		records = append(records, AtomicRecord{id("operation"), cmd.Type, p.ID, p.Revision, commandTarget(cmd), params, before, after})
	}
	if _, err := protocol(next); err != nil {
		return CommandResult{}, err
	}
	return CommandResult{next, records}, nil
}
func (s *Store) UndoRedo(projectID string, redo bool) (Preview, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Preview{}, errors.New("找不到工程")
	}
	next, err := RestoreHistory(p, redo)
	if err != nil {
		return Preview{}, err
	}
	action, label := "undo", "撤销"
	if redo {
		action, label = "redo", "重做"
	}
	return s.prepare(p, next, action, label, []AtomicRecord{}, nil)
}

// RestoreHistory applies the existing snapshot contract without owning a Store.
// Remote tasks, generated media and spent budgets are facts, never undoable.
func RestoreHistory(p Project, redo bool) (Project, error) {
	stack := p.Undo
	if redo {
		stack = p.Redo
	}
	if len(stack) == 0 {
		return Project{}, errors.New("没有可恢复的操作")
	}
	current, err := snapshot(p)
	if err != nil {
		return Project{}, err
	}
	next, err := restore(p, stack[len(stack)-1])
	if err != nil {
		return Project{}, err
	}
	if redo {
		next.Redo = next.Redo[:len(stack)-1]
		next.Undo = append(next.Undo, current)
	} else {
		next.Undo = next.Undo[:len(stack)-1]
		next.Redo = append(next.Redo, current)
	}
	if err = preserveRemoteEffects(p, &next); err != nil {
		return Project{}, err
	}
	if err = invalidateRecoveredPlan(&next); err != nil {
		return Project{}, err
	}
	if err = checkProfile(next.Name, next.Aspect); err != nil {
		return Project{}, err
	}
	if _, err = protocol(next); err != nil {
		return Project{}, err
	}
	return next, nil
}
func (s *Store) Profile(projectID, name, aspect string) (Preview, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Preview{}, errors.New("找不到工程")
	}
	if err := checkProfile(name, aspect); err != nil {
		return Preview{}, err
	}
	next, err := clone(p)
	if err != nil {
		return Preview{}, err
	}
	next.Name = name
	next.Aspect = aspect
	return s.prepare(p, next, "profile", "修改工程设置", []AtomicRecord{}, nil)
}

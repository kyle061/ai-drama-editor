package editor

import (
	"auto-studio/backend/internal/edl"
	"encoding/json"
	"errors"
	"fmt"
	"math"
)

const ticksPerSecond int64 = 35280000

func ticks(ms float64) int64 { return int64(math.Round(ms * float64(ticksPerSecond) / 1000)) }
func millis(t int64) float64 { return float64(t) * 1000 / float64(ticksPerSecond) }
func resolution(aspect string) (int64, int64) {
	switch aspect {
	case "16:9":
		return 1920, 1080
	case "1:1":
		return 1080, 1080
	default:
		return 1080, 1920
	}
}
func rational(fps float64) edl.EdlFrameRate {
	for _, n := range []int64{24000, 30000, 60000} {
		if math.Abs(fps-float64(n)/1001) < 0.0001 {
			return edl.EdlFrameRate{Numerator: n, Denominator: 1001}
		}
	}
	n, d := int64(math.Round(fps*1000)), int64(1000)
	a, b := n, d
	for b != 0 {
		a, b = b, a%b
	}
	if a == 0 {
		return edl.EdlFrameRate{}
	}
	return edl.EdlFrameRate{Numerator: n / a, Denominator: d / a}
}
func protocol(p Project) (edl.Edl, error) {
	w, h := resolution(p.Aspect)
	doc := edl.Edl{SchemaVersion: "2.0.0", Project: edl.EdlProject{Id: p.ID, Name: p.Name, Revision: p.Revision, FrameRate: rational(p.FPS), Resolution: edl.EdlResolution{Width: w, Height: h}, Timebase: edl.EdlTimebase{TicksPerSecond: ticksPerSecond}}, Assets: []edl.EdlAsset{}, Tracks: []edl.EdlTrack{}, Subtitles: []edl.EdlSubtitle{}, Render: edl.EdlRender{Format: "mp4", VideoCodec: "h264", AudioCodec: "aac"}}
	for _, a := range p.Assets {
		doc.Assets = append(doc.Assets, edl.EdlAsset{Id: a.ID, Type: a.Kind, Uri: "asset://" + a.ID, Name: a.Name, DurationTicks: ticks(a.DurationMS), HasAudio: a.HasAudio, Status: a.Status})
	}
	maxVideo, maxAudio := 0, 0
	for _, c := range p.Clips {
		if c.VideoLayer < 0 || c.VideoLayer > 3 || c.Track != "video" && (c.VideoLayer != 0 || c.Box != nil) {
			return doc, errors.New("画面层需为0～3，声音轨不能设置画面布局")
		}
		if c.AudioLayer < 0 || c.AudioLayer > 1 || c.Track != "audio" && c.AudioLayer != 0 {
			return doc, errors.New("音频层需为0～1，且仅可用于音频片段")
		}
		maxVideo = max(maxVideo, c.VideoLayer)
		maxAudio = max(maxAudio, c.AudioLayer)
	}
	for order := 0; order <= maxVideo+maxAudio+1; order++ {
		kind, layer, prefix := "video", order, "V"
		if order > maxVideo {
			kind, layer, prefix = "audio", order-maxVideo-1, "A"
		}
		trackID := "track-" + kind
		if layer > 0 {
			trackID = fmt.Sprintf("%s-%d", trackID, layer)
		}
		track := edl.EdlTrack{Id: trackID, Type: kind, Name: fmt.Sprintf("%s%d", prefix, layer+1), Order: int64(order), Clips: []edl.EdlClip{}}
		for _, c := range p.Clips {
			if c.Track != kind || c.layer() != layer {
				continue
			}
			speed := c.SpeedValue()
			clip := edl.EdlClip{Id: c.ID, AssetId: c.AssetID, TimelineStart: ticks(c.TimelineInMS), TimelineDuration: ticks(c.Duration()), SourceStart: ticks(c.SourceInMS), SourceDuration: ticks(c.SourceOutMS) - ticks(c.SourceInMS), Speed: speed, Volume: c.Volume, CropX: c.CropX, CropY: c.CropY, Locked: c.Locked, MustKeep: c.MustKeep, AudioStatus: c.AudioStatus}
			if c.Box != nil {
				clip.Box = &edl.EdlBox{X: c.Box.X, Y: c.Box.Y, W: c.Box.W, H: c.Box.H}
			}
			if c.ImportedAudioAssetID != "" {
				v := c.ImportedAudioAssetID
				clip.ImportedAudioAssetId = &v
			}
			if c.AudioFadeInMS != 0 {
				v := ticks(c.AudioFadeInMS)
				clip.AudioFadeInTicks = &v
			}
			if c.AudioFadeOutMS != 0 {
				v := ticks(c.AudioFadeOutMS)
				clip.AudioFadeOutTicks = &v
			}
			if c.ShotID != "" {
				v := c.ShotID
				clip.ShotId = &v
			}
			if c.TransitionIn != nil {
				clip.TransitionIn = &edl.EdlTransition{Type: c.TransitionIn.Type, DurationTicks: ticks(c.TransitionIn.DurationMS)}
			}
			if c.TransitionOut != nil {
				clip.TransitionOut = &edl.EdlTransitionOut{Type: "fade", DurationTicks: ticks(c.TransitionOut.DurationMS)}
			}
			if c.Filter != nil {
				clip.Filter = &edl.EdlClipFilter{Preset: c.Filter.Preset, Brightness: c.Filter.Brightness, Contrast: c.Filter.Contrast, Saturation: c.Filter.Saturation}
			}
			track.Clips = append(track.Clips, clip)
		}
		doc.Tracks = append(doc.Tracks, track)
	}
	for _, c := range p.Cues {
		cue := edl.EdlSubtitle{Id: c.ID, GroupId: c.GroupID, OffsetTicks: ticks(c.OffsetMS), DurationTicks: ticks(c.DurationMS), Language: c.Language, Role: c.Role, Text: c.Text, ManualProof: c.ManualProof, Stale: c.Stale, Uncertain: c.Uncertain, Origin: c.Origin, Quality: c.Quality}
		if c.ClipID != "" {
			v := c.ClipID
			cue.ClipId = &v
		}
		if c.AbsoluteMS != nil {
			v := ticks(*c.AbsoluteMS)
			cue.AbsoluteStart = &v
		}
		if len(c.Style) > 0 && string(c.Style) != "null" {
			var style edl.EdlCueStyle
			if err := json.Unmarshal(c.Style, &style); err != nil {
				return doc, err
			}
			if isVisualCue(&style) || style.TechFlow != nil {
				if err := validateCueStyle(style); err != nil {
					return doc, err
				}
			}
			if isTechFlow(&style) && !isFlowLine(c.Text, 60) {
				return doc, errors.New("科技流程图标题需为 1–60 个字符的单行文字")
			}
			cue.Style = &style
		}
		doc.Subtitles = append(doc.Subtitles, cue)
	}
	data, err := edl.Serialize(doc)
	if err != nil {
		return doc, err
	}
	return edl.Validate(data)
}

// ProjectEDL validates a detached snapshot without opening another project Store.
func ProjectEDL(p Project) (edl.Edl, error) { return protocol(p) }

func (s *Store) EDL(projectID string) (edl.Edl, error) {
	p, err := s.Get(projectID)
	if err != nil {
		return edl.Edl{}, err
	}
	return protocol(p)
}
func (s *Store) RestoreEDL(projectID string, data []byte) (Preview, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Preview{}, errors.New("找不到工程")
	}
	next, err := RestoreTimeline(p, data)
	if err != nil {
		return Preview{}, err
	}
	return s.prepare(p, next, "restore-edl", "恢复 EDL", []AtomicRecord{}, nil)
}

// RestoreTimeline shares the validated recovery path with the desktop adapter;
// it neither reads nor writes Project files and keeps the caller's revision.
func RestoreTimeline(p Project, data []byte) (Project, error) {
	doc, err := recoveryDocument(data)
	if err != nil {
		return Project{}, err
	}
	if doc.Project.Id != p.ID {
		return Project{}, errors.New("仅支持同一工程的 EDL 恢复")
	}
	next, err := projectFromEDL(p, doc)
	if err != nil {
		return Project{}, err
	}
	if err = invalidateRecoveredPlan(&next); err != nil {
		return Project{}, err
	}
	if _, err = protocol(next); err != nil {
		return Project{}, err
	}
	return next, nil
}

func recoveryDocument(data []byte) (edl.Edl, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return edl.Edl{}, err
	}
	if _, ok := fields["schemaVersion"]; ok {
		return edl.Validate(data)
	}
	if err := requiredRecoveryFields(fields, []string{"schema", "projectId", "revision", "durationMs", "aspect", "fps", "assets", "clips", "cues"}); err != nil {
		return edl.Edl{}, err
	}
	for key, required := range map[string][]string{
		"assets": {"id", "name", "kind", "durationMs", "status"},
		"clips":  {"id", "assetId", "track", "timelineInMs", "sourceInMs", "sourceOutMs", "volume", "cropX", "cropY", "locked", "mustKeep", "audioStatus"},
		"cues":   {"id", "groupId", "language", "role", "text", "offsetInClipMs", "durationMs", "manualProof", "stale", "uncertain", "origin", "quality"},
	} {
		items, err := objects(fields[key])
		if err != nil {
			return edl.Edl{}, err
		}
		for _, item := range items {
			if err = requiredRecoveryFields(item, required); err != nil {
				return edl.Edl{}, err
			}
		}
	}
	var legacy View
	if err := json.Unmarshal(data, &legacy); err != nil {
		return edl.Edl{}, err
	}
	if legacy.Schema != "ai-auto-studio/edl@1" || legacy.ProjectID == "" || legacy.Revision < 0 || legacy.DurationMS < 0 || legacy.Clips == nil || legacy.Cues == nil || legacy.Assets == nil {
		return edl.Edl{}, errors.New("无效的旧版 EDL")
	}
	if err := checkProfile(legacy.ProjectID, legacy.Aspect); err != nil {
		return edl.Edl{}, err
	}
	p := Project{ID: legacy.ProjectID, Name: legacy.ProjectID, Aspect: legacy.Aspect, FPS: legacy.FPS, Revision: legacy.Revision, Clips: legacy.Clips, Cues: legacy.Cues, Assets: []Asset{}}
	for _, asset := range legacy.Assets {
		hasAudio := asset.Kind == "audio"
		for _, clip := range legacy.Clips {
			if clip.AssetID == asset.ID && clip.AudioStatus == "native" {
				hasAudio = true
			}
		}
		p.Assets = append(p.Assets, Asset{ID: asset.ID, Name: asset.Name, Kind: asset.Kind, DurationMS: asset.DurationMS, Status: asset.Status, HasAudio: hasAudio})
	}
	return protocol(p)
}

func requiredRecoveryFields(fields map[string]json.RawMessage, required []string) error {
	for _, key := range required {
		if value, ok := fields[key]; !ok || string(value) == "null" {
			return errors.New("旧版 EDL 缺少字段: " + key)
		}
	}
	return nil
}

// projectFromEDL is shared by restoration and detached export snapshots. It
// resolves only registered assets and never opens or saves a project Store.
func projectFromEDL(p Project, doc edl.Edl) (Project, error) {
	if doc.Project.Timebase.TicksPerSecond != ticksPerSecond {
		return Project{}, errors.New("不支持此 EDL 时基")
	}
	next, err := clone(p)
	if err != nil {
		return Project{}, err
	}
	assets := map[string]Asset{}
	for _, a := range p.Assets {
		assets[a.ID] = a
	}
	for _, a := range doc.Assets {
		if current, ok := assets[a.Id]; !ok || current.Kind != a.Type || ticks(current.DurationMS) != a.DurationTicks {
			return Project{}, errors.New("素材登记不匹配，不能仅凭 EDL 导入媒体")
		}
	}
	next.Name = doc.Project.Name
	next.FPS = float64(doc.Project.FrameRate.Numerator) / float64(doc.Project.FrameRate.Denominator)
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	switch {
	case w == 1920 && h == 1080:
		next.Aspect = "16:9"
	case w == 1080 && h == 1920:
		next.Aspect = "9:16"
	case w == 1080 && h == 1080:
		next.Aspect = "1:1"
	default:
		return Project{}, errors.New("不支持此输出分辨率")
	}
	next.Clips = []Clip{}
	oldClips := map[string]Clip{}
	for _, clip := range p.Clips {
		oldClips[clip.ID] = clip
	}
	seen := map[string]bool{}
	for _, track := range doc.Tracks {
		key := track.Type
		layer := 0
		if track.Type == "video" {
			layer = int(track.Order)
			key = fmt.Sprintf("video-%d", layer)
			expected := "track-video"
			if layer > 0 {
				expected = fmt.Sprintf("track-video-%d", layer)
			}
			if layer < 0 || layer > 3 || layer > 0 && track.Id != expected {
				return Project{}, errors.New("画面轨需使用规范轨道ID及0～3层级")
			}
		}
		if track.Type == "audio" && track.Id == "track-audio-1" {
			layer, key = 1, "audio-1"
		}
		if seen[key] || track.Muted || track.Locked {
			return Project{}, errors.New("不支持重复通道或轨道级状态")
		}
		seen[key] = true
		for _, c := range track.Clips {
			if c.Speed < 0.25 || c.Speed > 4 || math.IsNaN(c.Speed) || math.IsInf(c.Speed, 0) {
				return Project{}, errors.New("速度需在 0.25x 到 4x 之间")
			}
			speed := c.Speed
			if speed == 1 && oldClips[c.Id].Speed == 0 {
				speed = 0
			}
			clip := Clip{ID: c.Id, AssetID: c.AssetId, Track: track.Type, TimelineInMS: millis(c.TimelineStart), SourceInMS: millis(c.SourceStart), SourceOutMS: millis(c.SourceStart + c.SourceDuration), Speed: speed, Locked: c.Locked, MustKeep: c.MustKeep, Volume: c.Volume, CropX: c.CropX, CropY: c.CropY, AudioStatus: c.AudioStatus}
			if track.Type == "audio" {
				clip.AudioLayer = layer
			} else {
				clip.VideoLayer = layer
			}
			if c.Box != nil {
				clip.Box = &VideoBox{X: c.Box.X, Y: c.Box.Y, W: c.Box.W, H: c.Box.H}
			}
			if c.ImportedAudioAssetId != nil {
				clip.ImportedAudioAssetID = *c.ImportedAudioAssetId
			}
			if c.AudioFadeInTicks != nil {
				clip.AudioFadeInMS = millis(*c.AudioFadeInTicks)
			}
			if c.AudioFadeOutTicks != nil {
				clip.AudioFadeOutMS = millis(*c.AudioFadeOutTicks)
			}
			if c.ShotId != nil {
				clip.ShotID = *c.ShotId
			} else {
				clip.ShotID = oldClips[c.Id].ShotID
			}
			if c.TransitionIn != nil {
				clip.TransitionIn = &Transition{Type: c.TransitionIn.Type, DurationMS: millis(c.TransitionIn.DurationTicks)}
			}
			if c.TransitionOut != nil {
				clip.TransitionOut = &Transition{Type: "fade", DurationMS: millis(c.TransitionOut.DurationTicks)}
			}
			if c.Filter != nil {
				if err := validateFilter(ClipFilter{Preset: c.Filter.Preset, Brightness: c.Filter.Brightness, Contrast: c.Filter.Contrast, Saturation: c.Filter.Saturation}); err != nil {
					return Project{}, err
				}
				clip.Filter = &ClipFilter{Preset: c.Filter.Preset, Brightness: c.Filter.Brightness, Contrast: c.Filter.Contrast, Saturation: c.Filter.Saturation}
			}
			next.Clips = append(next.Clips, clip)
		}
	}
	next.Cues = []Cue{}
	for _, c := range doc.Subtitles {
		cue := Cue{ID: c.Id, GroupID: c.GroupId, Language: c.Language, Role: c.Role, Text: c.Text, OffsetMS: millis(c.OffsetTicks), DurationMS: millis(c.DurationTicks), ManualProof: c.ManualProof, Stale: c.Stale, Uncertain: c.Uncertain, Origin: c.Origin, Quality: c.Quality}
		if c.ClipId != nil {
			cue.ClipID = *c.ClipId
		}
		if c.AbsoluteStart != nil {
			v := millis(*c.AbsoluteStart)
			cue.AbsoluteMS = &v
		}
		if c.Style != nil {
			cue.Style, err = json.Marshal(c.Style)
			if err != nil {
				return Project{}, err
			}
		}
		next.Cues = append(next.Cues, cue)
	}
	return next, nil
}

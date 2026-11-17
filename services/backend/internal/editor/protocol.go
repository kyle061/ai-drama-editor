package editor

import (
	"auto-studio/backend/internal/edl"
	"encoding/json"
	"errors"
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
	for order, kind := range []string{"video", "audio"} {
		track := edl.EdlTrack{Id: "track-" + kind, Type: kind, Name: map[string]string{"video": "V1", "audio": "A1"}[kind], Order: int64(order), Clips: []edl.EdlClip{}}
		for _, c := range p.Clips {
			if c.Track != kind {
				continue
			}
			clip := edl.EdlClip{Id: c.ID, AssetId: c.AssetID, TimelineStart: ticks(c.TimelineInMS), TimelineDuration: ticks(c.SourceOutMS) - ticks(c.SourceInMS), SourceStart: ticks(c.SourceInMS), SourceDuration: ticks(c.SourceOutMS) - ticks(c.SourceInMS), Speed: 1, Volume: c.Volume, CropX: c.CropX, CropY: c.CropY, Locked: c.Locked, MustKeep: c.MustKeep, AudioStatus: c.AudioStatus}
			if c.ImportedAudioAssetID != "" {
				v := c.ImportedAudioAssetID
				clip.ImportedAudioAssetId = &v
			}
			if c.ShotID != "" {
				v := c.ShotID
				clip.ShotId = &v
			}
			if c.TransitionIn != nil {
				clip.TransitionIn = &edl.EdlTransition{Type: "fade", DurationTicks: ticks(c.TransitionIn.DurationMS)}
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
	doc, err := edl.Validate(data)
	if err != nil {
		return Preview{}, err
	}
	if doc.Project.Id != p.ID {
		return Preview{}, errors.New("仅支持同一工程的 EDL 恢复")
	}
	next, err := projectFromEDL(p, doc)
	if err != nil {
		return Preview{}, err
	}
	return s.prepare(p, next, "restore-edl", "恢复 EDL", []AtomicRecord{}, nil)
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
	seen := map[string]bool{}
	for _, track := range doc.Tracks {
		if seen[track.Type] || track.Muted || track.Locked {
			return Project{}, errors.New("当前编辑器暂不支持额外通道或轨道级状态")
		}
		seen[track.Type] = true
		for _, c := range track.Clips {
			if c.Speed != 1 {
				return Project{}, errors.New("暂不支持速度映射")
			}
			clip := Clip{ID: c.Id, AssetID: c.AssetId, Track: track.Type, TimelineInMS: millis(c.TimelineStart), SourceInMS: millis(c.SourceStart), SourceOutMS: millis(c.SourceStart + c.SourceDuration), Locked: c.Locked, MustKeep: c.MustKeep, Volume: c.Volume, CropX: c.CropX, CropY: c.CropY, AudioStatus: c.AudioStatus}
			if c.ImportedAudioAssetId != nil {
				clip.ImportedAudioAssetID = *c.ImportedAudioAssetId
			}
			if c.ShotId != nil {
				clip.ShotID = *c.ShotId
			}
			if c.TransitionIn != nil {
				clip.TransitionIn = &Transition{Type: "fade", DurationMS: millis(c.TransitionIn.DurationTicks)}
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

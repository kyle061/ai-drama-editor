package editor

import (
	"auto-studio/backend/internal/edl"
	"bytes"
	"container/list"
	"context"
	"crypto/sha256"
	byteorder "encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

const (
	maxPhotoBytes      = 16 << 20
	maxPhotoInputBytes = 256 << 20
	maxPhotoCacheBytes = 96 << 20
	maxPhotoCacheShots = 256
)

// Copied from FFmpeg's completed video-only parts. Memory is owned by the Go
// service and scoped by project inside the cache key.
type photoSegmentCache struct {
	mu      sync.Mutex
	recent  list.List
	entries map[[32]byte]*list.Element
	bytes   int
}

type cachedPhotoSegment struct {
	key  [32]byte
	data []byte
}

func (c *photoSegmentCache) get(key [32]byte) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry := c.entries[key]
	if entry == nil {
		return nil
	}
	c.recent.MoveToFront(entry)
	return entry.Value.(cachedPhotoSegment).data
}

func (c *photoSegmentCache) save(key [32]byte, path string) {
	data, err := readBoundedPhotoFile(path, maxPhotoCacheBytes)
	if err != nil || len(data) == 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[[32]byte]*list.Element)
	}
	if c.entries[key] != nil {
		return
	}
	for len(c.entries) >= maxPhotoCacheShots || c.bytes+len(data) > maxPhotoCacheBytes {
		entry := c.recent.Back()
		old := entry.Value.(cachedPhotoSegment)
		c.bytes -= len(old.data)
		delete(c.entries, old.key)
		c.recent.Remove(entry)
	}
	c.entries[key] = c.recent.PushFront(cachedPhotoSegment{key, data})
	c.bytes += len(data)
}

type photoRenderSession struct {
	cache          *photoSegmentCache
	checkedArticle bool
	reused, drawn  int
}

func (s *photoRenderSession) summary() string {
	return fmt.Sprintf("复用 %d 段 · 重绘 %d 段", s.reused, s.drawn)
}

type photoShot struct {
	clip          edl.EdlClip
	first, frames int64
}

// Using the first frame at or after each EDL cut gives adjacent shots a
// continuous frame clock even when the narration cuts between frames.
func photoShotPlan(doc edl.Edl, assets map[string]Asset) []photoShot {
	rate := doc.Project.FrameRate
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	if rate.Numerator < rate.Denominator || rate.Numerator > rate.Denominator*120 ||
		w%2 != 0 || h%2 != 0 {
		return nil
	}
	var video []edl.EdlClip
	var audioEnd int64
	for _, track := range doc.Tracks {
		if track.Type == "audio" {
			for _, c := range track.Clips {
				audioEnd = max(audioEnd, c.TimelineStart+c.TimelineDuration)
			}
			continue
		}
		video = append(video, track.Clips...)
	}
	sort.Slice(video, func(i, j int) bool { return video[i].TimelineStart < video[j].TimelineStart })
	frame := func(ticks int64) int64 {
		divisor := ticksPerSecond * rate.Denominator
		return (ticks*rate.Numerator + divisor - 1) / divisor
	}
	var end int64
	shots := make([]photoShot, 0, len(video))
	for _, c := range video {
		a := assets[c.AssetId]
		stop := c.TimelineStart + c.TimelineDuration
		if c.TimelineStart != end || stop > 4*3600*ticksPerSecond ||
			a.Kind != "image" || a.Status != "ready" || a.HasAudio ||
			c.AudioStatus == "imported" || c.ImportedAudioAssetId != nil {
			return nil
		}
		first := frame(end)
		count := frame(stop) - first
		if count == 0 {
			return nil
		}
		shots = append(shots, photoShot{c, first, count})
		end = stop
	}
	if audioEnd > end {
		return nil
	}
	return shots
}

func readBoundedPhotoFile(path string, limit int64) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > limit {
		return nil, errors.New("图片或派生片段超出复用范围")
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || int64(len(data)) != info.Size() {
		return nil, errors.New("无法读取完整媒体文件")
	}
	return data, nil
}

func stillPhotoExt(data []byte) string {
	if bytes.HasPrefix(data, []byte{0xff, 0xd8, 0xff}) {
		return ".jpg"
	}
	if !bytes.HasPrefix(data, []byte("\x89PNG\r\n\x1a\n")) {
		return ""
	}
	for off := 8; off <= len(data)-12; {
		size := int64(byteorder.BigEndian.Uint32(data[off:]))
		chunk := string(data[off+4 : off+8])
		if size > int64(len(data)-off-12) || chunk == "acTL" {
			return ""
		}
		if chunk == "IEND" {
			return ".png"
		}
		off += int(size) + 12
	}
	return ""
}

type pinnedPhoto struct {
	path   string
	digest [32]byte
}

func pinPhotos(ctx context.Context, temp string, shots []photoShot, assets map[string]Asset, article bool) (map[string]pinnedPhoto, error) {
	pinned := map[string]pinnedPhoto{}
	total := 0
	for _, shot := range shots {
		assetID := shot.clip.AssetId
		if _, exists := pinned[assetID]; exists {
			continue
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		a := assets[assetID]
		data, err := readBoundedPhotoFile(a.Path, maxPhotoBytes)
		if err != nil || total+len(data) > maxPhotoInputBytes {
			return nil, nil
		}
		digest := sha256.Sum256(data)
		if article && fmt.Sprintf("%x", digest) != a.ContentSHA256 {
			return nil, errors.New("文章成片的素材摘要已变化，请核对素材")
		}
		ext := stillPhotoExt(data)
		if ext == "" {
			return nil, nil
		}
		path := filepath.Join(temp, fmt.Sprintf("photo-%d%s", len(pinned), ext))
		if err := os.WriteFile(path, data, 0600); err != nil {
			return nil, err
		}
		total += len(data)
		pinned[assetID] = pinnedPhoto{path, digest}
	}
	return pinned, nil
}

// libass can retain caption positions across overlapping dialogue events.
// Such timelines continue to use the continuous full-frame renderer.
func overlappingASSCaptions(cues []timedASSCue) bool {
	normal := make([]timedASSCue, 0, len(cues))
	for _, cue := range cues {
		if !isVisualCue(cue.Style) {
			normal = append(normal, cue)
		}
	}
	sort.Slice(normal, func(i, j int) bool { return normal[i].start < normal[j].start })
	var end int64
	for _, cue := range normal {
		if assTime(cue.start) < end {
			return true
		}
		end = assTime(cue.stop)
	}
	return false
}

func renderPhotoTimeline(ctx context.Context, p Project, doc edl.Edl, assets map[string]Asset, clips []Clip,
	temp, output string, progress func(float64, string), session *photoRenderSession) (bool, error) {
	shots := photoShotPlan(doc, assets)
	if len(shots) == 0 {
		return false, nil
	}
	doc.Subtitles = exportSubtitleCues(doc)
	cues, err := timedASSCues(doc)
	if err != nil || overlappingASSCaptions(cues) {
		return false, err
	}
	photos, err := pinPhotos(ctx, temp, shots, assets, session.checkedArticle)
	if err != nil || photos == nil {
		return false, err
	}
	rate := doc.Project.FrameRate
	fps := fmt.Sprintf("%d/%d", rate.Numerator, rate.Denominator)
	timebase := float64(rate.Denominator) / float64(rate.Numerator)
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	timescale := fmt.Sprint(rate.Numerator)
	assLayer := assCaptionLayer(doc)
	var manifest strings.Builder
	totalFrames := shots[len(shots)-1].first + shots[len(shots)-1].frames
	for i, shot := range shots {
		if err := ctx.Err(); err != nil {
			return true, err
		}
		firstCS := int64(float64(shot.first)*timebase*1000) / 10
		lastCS := int64(float64(shot.first+shot.frames-1)*timebase*1000) / 10
		var visible []timedASSCue
		for _, cue := range cues {
			if assTime(cue.stop) > firstCS && assTime(cue.start) <= lastCS {
				visible = append(visible, cue)
			}
		}
		var ass, assClock string
		if len(visible) > 0 {
			ass, err = formatSubtitleASS(doc, visible, assLayer)
			if err != nil {
				return true, err
			}
			assClock = fmt.Sprintf("setpts=PTS+%d", shot.first)
		}
		photo := photos[shot.clip.AssetId]
		effectClip := Clip{SourceOutMS: millis(shot.clip.TimelineDuration)}
		if shot.clip.Filter != nil {
			effectClip.Filter = &ClipFilter{Preset: shot.clip.Filter.Preset, Brightness: shot.clip.Filter.Brightness, Contrast: shot.clip.Filter.Contrast, Saturation: shot.clip.Filter.Saturation}
		}
		if shot.clip.TransitionIn != nil {
			effectClip.TransitionIn = &Transition{Type: shot.clip.TransitionIn.Type, DurationMS: millis(shot.clip.TransitionIn.DurationTicks)}
		}
		if shot.clip.TransitionOut != nil {
			effectClip.TransitionOut = &Transition{Type: "fade", DurationMS: millis(shot.clip.TransitionOut.DurationTicks)}
		}
		filter := coverVideoFilter(w, h, shot.clip.CropX, shot.clip.CropY) + ",format=yuv420p"
		if effect := videoFilter(effectClip); effect != "" {
			filter += "," + effect
		}
		if fade := shot.clip.TransitionIn; fade != nil {
			color := "black"
			if fade.Type == "flash" {
				color = "white"
			}
			filter += ",fade=t=in:color=" + color + ":d=" + f(millis(fade.DurationTicks)/1000)
		}
		if fade := effectClip.TransitionOut; fade != nil {
			filter += ",fade=t=out:st=" + f((effectClip.Duration()-fade.DurationMS)/1000) + ":d=" + f(fade.DurationMS/1000)
		}
		key := sha256.Sum256([]byte(fmt.Sprintf("%s\n%x\n%s\n%d\n%s\n%s\n%s", p.ID, photo.digest, fps, shot.frames, filter, assClock, ass)))
		part := filepath.Join(temp, fmt.Sprintf("photo-part-%d.mp4", i))
		if data := session.cache.get(key); data != nil {
			if err := os.WriteFile(part, data, 0600); err != nil {
				return true, err
			}
			session.reused++
		} else {
			if assClock != "" {
				subtitles, err := writeASSFilter(ass, temp)
				if err != nil {
					return true, err
				}
				filter += "," + assClock + "," + subtitles + ",setpts=PTS-STARTPTS"
			}
			if _, err := run(ctx, "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
				"-f", "image2", "-loop", "1", "-framerate", fps, "-i", photo.path, "-vf", filter,
				"-r", fps, "-frames:v", fmt.Sprint(shot.frames), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
				// Keep decode and presentation timestamps identical when independently encoded shots are joined.
				"-bf", "0",
				"-pix_fmt", "yuv420p", "-video_track_timescale", timescale, part); err != nil {
				return true, err
			}
			session.cache.save(key, part)
			session.drawn++
		}
		// Round absolute boundaries before subtraction. Repeated concat durations
		// must not accumulate rounding error at fractional frame rates.
		firstUS := math.Round(float64(shot.first) * timebase * 1e6)
		nextUS := math.Round(float64(shot.first+shot.frames) * timebase * 1e6)
		fmt.Fprintf(&manifest, "file '%s'\nduration %s\n", strings.ReplaceAll(part, "'", "'\\''"), f((nextUS-firstUS)/1e6))
		progress(80*float64(shot.first+shot.frames)/float64(totalFrames), "处理图片镜头 · "+session.summary())
	}
	listFile := filepath.Join(temp, "photo-list.txt")
	if err := os.WriteFile(listFile, []byte(manifest.String()), 0600); err != nil {
		return true, err
	}
	progress(85, "混音并封装成片 · "+session.summary())
	args := []string{"-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile,
		"-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"}
	args, _, err = mixIndependentAudio(args, clips, assets, 1, "aac")
	if err != nil {
		return true, err
	}
	_, err = run(ctx, "ffmpeg", append(args, "-c:v", "copy", "-video_track_timescale", timescale,
		"-b:a", "160k", "-ar", "48000", "-ac", "2", "-t", f(float64(totalFrames)*timebase),
		"-movflags", "+faststart", output)...)
	return true, err
}

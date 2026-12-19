package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Every segment and still uses this compositor. Bounds are checked by EDL;
// paths have already been resolved against this project's asset registry.
func layerVisual(p Project, at, length float64, w, h int64, still bool) ([]string, []string, string, bool, error) {
	cw, ch := resolution(p.Aspect)
	rate := fmt.Sprintf("%d/%d", rational(p.FPS).Numerator, rational(p.FPS).Denominator)
	args := []string{"-hide_banner", "-loglevel", "error", "-y", "-filter_complex_threads", "1", "-f", "lavfi", "-i", fmt.Sprintf("color=c=black:s=%dx%d:r=%s", w, h, rate)}
	filters := []string{"[0:v]setsar=1[base0]"}
	active := []Clip{}
	for _, c := range p.Clips {
		if c.Track == "video" && at >= c.TimelineInMS && at < c.TimelineInMS+c.Duration() {
			active = append(active, c)
		}
	}
	sort.SliceStable(active, func(i, j int) bool { return active[i].VideoLayer < active[j].VideoLayer })
	assets := map[string]Asset{}
	for _, a := range p.Assets {
		assets[a.ID] = a
	}
	label := "base0"
	for i, c := range active {
		a, ok := assets[c.AssetID]
		if !ok || a.Status != "ready" {
			return nil, nil, "", false, errors.New("叠加素材缺失")
		}
		local := at - c.TimelineInMS
		if a.Kind == "image" {
			args = append(args, "-loop", "1")
		} else {
			args = append(args, "-ss", f((c.SourceInMS+local*c.SpeedValue())/1000))
		}
		inputLength := length
		if a.Kind != "image" {
			inputLength *= c.SpeedValue()
		}
		args = append(args, "-t", f(inputLength/1000), "-i", a.Path)
		x, y, bw, bh := 0., 0., float64(cw), float64(ch)
		if c.Box != nil {
			x, y, bw, bh = c.Box.X, c.Box.Y, c.Box.W, c.Box.H
		}
		// Keep even output dimensions for chroma subsampling and scale preview
		// coordinates from the same full-resolution canvas, never the source media.
		sw := max(int64(2), int64(math.Round(bw*float64(w)/float64(cw)/2))*2)
		sh := max(int64(2), int64(math.Round(bh*float64(h)/float64(ch)/2))*2)
		filter := fmt.Sprintf("[%d:v]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d:(iw-ow)*%s:(ih-oh)*%s,setsar=1,format=rgba,setpts=PTS-STARTPTS", i+1, sw, sh, sw, sh, f(c.CropX), f(c.CropY))
		if c.SpeedValue() != 1 {
			filter += ",setpts=PTS/" + f(c.SpeedValue())
		}
		if effect := videoFilter(c); effect != "" {
			filter += "," + effect
		}
		filter += ",trim=duration=" + f(length/1000) + ",setpts=PTS-STARTPTS"
		if still {
			if c.TransitionIn != nil {
				gain := min(1., local/c.TransitionIn.DurationMS)
				filter += fmt.Sprintf(",colorchannelmixer=aa=%s", f(gain))
			}
		} else if c.TransitionIn != nil || c.TransitionOut != nil {
			// The segment is decoded from its local source position, so move its
			// PTS onto the clip clock once before applying either transition.
			filter += fmt.Sprintf(",setpts=PTS-STARTPTS+%s/TB", f(local/1000))
			if c.TransitionIn != nil {
				color := "black"
				if c.TransitionIn.Type == "flash" {
					color = "white"
				}
				filter += fmt.Sprintf(",fade=t=in:color=%s:d=%s:alpha=1", color, f(c.TransitionIn.DurationMS/1000))
			}
			if c.TransitionOut != nil {
				filter += fmt.Sprintf(",fade=t=out:st=%s:d=%s", f((c.Duration()-c.TransitionOut.DurationMS)/1000), f(c.TransitionOut.DurationMS/1000))
			}
			filter += ",setpts=PTS-STARTPTS"
		}
		filter += fmt.Sprintf("[layer%d]", i)
		filters = append(filters, filter, fmt.Sprintf("[%s][layer%d]overlay=x=%s:y=%s:shortest=0:eof_action=pass:repeatlast=0[base%d]", label, i, f(x*float64(w)/float64(cw)), f(y*float64(h)/float64(ch)), i+1))
		label = fmt.Sprintf("base%d", i+1)
	}
	return args, filters, label, len(active) > 0, nil
}

func (s *Renderer) previewLayers(ctx context.Context, p Project, doc edl.Edl, request RenderPreviewRequest, temp string, w, h int64) (RenderPreview, error) {
	args, filters, label, found, err := layerVisual(p, request.AtMS, 1000, w, h, true)
	if err != nil {
		return RenderPreview{}, err
	}
	if request.Mode == "operation" {
		doc.Render.SubtitleMode = nil
	}
	subtitles, err := subtitleFilter(doc, temp)
	if err != nil {
		return RenderPreview{}, err
	}
	if subtitles != "" {
		filters = append(filters, fmt.Sprintf("[%s]setpts=PTS-STARTPTS+%s/TB,%s[captioned]", label, f(request.AtMS/1000), subtitles))
		label = "captioned"
	}
	codec, mime := "png", "image/png"
	if request.Mode == "operation" {
		codec, mime = "mjpeg", "image/jpeg"
	}
	args = append(args, "-filter_complex", strings.Join(filters, ";"), "-map", "["+label+"]", "-frames:v", "1", "-an", "-c:v", codec, "-f", "image2pipe", "pipe:1")
	data, err := run(ctx, "ffmpeg", args...)
	if err != nil {
		return RenderPreview{}, err
	}
	captions := []string{}
	for _, cue := range p.Cues {
		start, ok := cueStart(p, cue)
		if ok && request.AtMS >= start && request.AtMS < start+cue.DurationMS && !visualProjectCue(cue) {
			captions = append(captions, cue.Text)
		}
	}
	return RenderPreview{Image: "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data), AtMS: request.AtMS, Width: w, Height: h, Empty: !found, Captions: captions}, nil
}

func cueStart(p Project, cue Cue) (float64, bool) {
	if cue.ClipID != "" {
		for _, c := range p.Clips {
			if c.ID == cue.ClipID {
				return c.TimelineInMS + cue.OffsetMS, true
			}
		}
	} else if cue.AbsoluteMS != nil {
		return *cue.AbsoluteMS, true
	}
	return 0, false
}

func renderLayers(ctx context.Context, p Project, doc edl.Edl, progress func(float64, string)) (string, error) {
	// Split only at actual clip boundaries; each interval has <=4 pictures and
	// existing audio channels. Memory/input handles do not grow with clip count.
	boundaries := []float64{0}
	end := duration(p)
	hasVideo := false
	for _, c := range p.Clips {
		boundaries = append(boundaries, c.TimelineInMS, c.TimelineInMS+c.Duration())
		hasVideo = hasVideo || c.Track == "video"
	}
	if !hasVideo {
		return "", errors.New("时间线上没有视频或图片")
	}
	sort.Float64s(boundaries)
	unique := []float64{}
	for _, b := range boundaries {
		if len(unique) == 0 || b > unique[len(unique)-1]+.001 {
			unique = append(unique, b)
		}
	}
	temp, err := os.MkdirTemp(p.Directory, ".render-layers-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(temp)
	outDir := filepath.Join(p.Directory, "exports")
	if err = os.MkdirAll(outDir, 0700); err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(outDir)
	root, rootErr := filepath.EvalSymlinks(p.Directory)
	if err != nil || rootErr != nil || !within(root, real) {
		return "", errors.New("导出目录不属于当前工程")
	}
	output := filepath.Join(real, "成片-"+id("export")+".mp4")
	complete := false
	defer func() {
		if !complete {
			os.Remove(output)
			os.Remove(strings.TrimSuffix(output, ".mp4") + ".srt")
		}
	}()
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	assets := map[string]Asset{}
	for _, a := range p.Assets {
		assets[a.ID] = a
	}
	var list strings.Builder
	for k := 0; k+1 < len(unique); k++ {
		at, length := unique[k], unique[k+1]-unique[k]
		args, filters, label, _, err := layerVisual(p, at, length, w, h, false)
		if err != nil {
			return "", err
		}
		// Number of -i flags is the next FFmpeg input index.
		input := 0
		for _, arg := range args {
			if arg == "-i" {
				input++
			}
		}
		audioLabels := []string{}
		for _, c := range p.Clips {
			if at < c.TimelineInMS || at >= c.TimelineInMS+c.Duration() || c.AudioStatus == "none" {
				continue
			}
			a, ok := assets[c.AssetID]
			if c.AudioStatus == "imported" {
				a, ok = assets[c.ImportedAudioAssetID]
			}
			if !ok || a.Status != "ready" {
				return "", errors.New("混音素材缺失")
			}
			if !a.HasAudio {
				continue
			}
			local := at - c.TimelineInMS
			// Decode from the clip's source in, so fades keep their original clock
			// even when another layer splits this rendering interval.
			args = append(args, "-ss", f(c.SourceInMS/1000), "-t", f((local+length)/1000), "-i", a.Path)
			al := fmt.Sprintf("audio%d", input)
			filters = append(filters, fmt.Sprintf("[%d:a]%s,atrim=start=%s:duration=%s,asetpts=PTS-STARTPTS,apad[%s]", input, audioFilter(c), f(local/1000), f(length/1000), al))
			audioLabels = append(audioLabels, "["+al+"]")
			input++
		}
		if len(audioLabels) == 0 {
			filters = append(filters, "anullsrc=r=48000:cl=stereo[mix]")
		} else {
			filters = append(filters, strings.Join(audioLabels, "")+fmt.Sprintf("amix=inputs=%d:normalize=0:duration=longest[mix]", len(audioLabels)))
		}
		part := filepath.Join(temp, fmt.Sprintf("part-%d.mp4", k))
		args = append(args, "-filter_complex", strings.Join(filters, ";"), "-map", "["+label+"]", "-map", "[mix]", "-t", f(length/1000), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", part)
		if _, err = run(ctx, "ffmpeg", args...); err != nil {
			return "", err
		}
		list.WriteString("file '" + strings.ReplaceAll(part, "'", "'\\''") + "'\n")
		progress(90*(at+length)/math.Max(1, end), "合成实际图层与混音")
	}
	listFile := filepath.Join(temp, "list.txt")
	if err = os.WriteFile(listFile, []byte(list.String()), 0600); err != nil {
		return "", err
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile}
	subtitles, err := subtitleFilter(doc, temp)
	if err != nil {
		return "", err
	}
	if subtitles != "" {
		args = append(args, "-vf", subtitles, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "copy")
	} else {
		args = append(args, "-c", "copy")
	}
	args = append(args, "-movflags", "+faststart", output)
	if _, err = run(ctx, "ffmpeg", args...); err != nil {
		return "", err
	}
	if err = os.WriteFile(strings.TrimSuffix(output, ".mp4")+".srt", []byte(SRT(p)), 0600); err != nil {
		return "", err
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	complete = true
	progress(100, "完成图层封装")
	return output, nil
}

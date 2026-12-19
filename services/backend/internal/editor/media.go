package editor

import (
	"auto-studio/backend/internal/edl"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

func binary(name string) string {
	if file := os.Getenv("AUTO_STUDIO_" + strings.ToUpper(name)); file != "" {
		return file
	}
	return name
}
func run(ctx context.Context, name string, args ...string) ([]byte, error) {
	command := exec.CommandContext(ctx, binary(name), args...)
	var stdout, stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	if err := command.Run(); err != nil {
		message := stderr.String()
		if message == "" {
			message = err.Error()
		}
		if len(message) > 600 {
			message = message[len(message)-600:]
		}
		if ctx.Err() != nil {
			return nil, errors.New("媒体任务已取消")
		}
		return nil, fmt.Errorf("媒体处理失败: %s", message)
	}
	return stdout.Bytes(), nil
}
func probe(ctx context.Context, file, name string) (Asset, error) {
	return probeWithInputOptions(ctx, file, name)
}

func probeWithInputOptions(ctx context.Context, file, name string, inputOptions ...string) (Asset, error) {
	args := []string{"-v", "error", "-show_format", "-show_streams", "-of", "json"}
	args = append(args, inputOptions...)
	data, err := run(ctx, "ffprobe", append(args, file)...)
	if err != nil {
		return Asset{}, err
	}
	var result struct {
		Streams []struct {
			Type       string            `json:"codec_type"`
			Codec      string            `json:"codec_name"`
			Width      int               `json:"width"`
			Height     int               `json:"height"`
			Rate       string            `json:"avg_frame_rate"`
			Duration   string            `json:"duration"`
			SampleRate string            `json:"sample_rate"`
			Tags       map[string]string `json:"tags"`
		} `json:"streams"`
		Format struct {
			Bitrate  string            `json:"bit_rate"`
			Tags     map[string]string `json:"tags"`
			Duration string            `json:"duration"`
		} `json:"format"`
	}
	if err = json.Unmarshal(data, &result); err != nil {
		return Asset{}, err
	}
	a := Asset{ID: id("asset"), Name: name, Path: file, Origin: "import", Kind: "audio", Status: "ready", AnalysisStatus: "none"}
	seconds, _ := strconv.ParseFloat(result.Format.Duration, 64)
	a.Bitrate, _ = strconv.ParseInt(result.Format.Bitrate, 10, 64)
	a.MediaCreatedAt = result.Format.Tags["creation_time"]
	for _, stream := range result.Streams {
		if stream.Type == "video" {
			a.Kind = "video"
			a.Width = stream.Width
			a.Height = stream.Height
			a.VideoCodec = stream.Codec
			var n, d float64
			if _, err := fmt.Sscanf(stream.Rate, "%f/%f", &n, &d); err == nil && d != 0 {
				a.FPS = n / d
			}
			if seconds == 0 {
				seconds, _ = strconv.ParseFloat(stream.Duration, 64)
			}
		}
		if stream.Type == "audio" {
			a.HasAudio = true
			a.AudioCodec = stream.Codec
			a.SampleRate, _ = strconv.Atoi(stream.SampleRate)
		}
	}
	ext := strings.ToLower(filepath.Ext(name))
	if ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp" {
		a.Kind = "image"
		seconds = 5
	}
	if seconds <= 0 || math.IsNaN(seconds) || math.IsInf(seconds, 0) || (!a.HasAudio && a.Width == 0) {
		return Asset{}, errors.New("无法读取有效视频或音频")
	}
	a.DurationMS = math.Round(seconds * 1000)
	stat, err := os.Stat(file)
	if err != nil {
		return Asset{}, err
	}
	a.Fingerprint, err = json.Marshal(map[string]any{"size": stat.Size(), "mtimeMs": float64(stat.ModTime().UnixNano()) / 1e6})
	return a, err
}

// ProbePortableMedia inspects a staged package asset with local, container-only
// demuxers and translates the existing probe to the Motion asset record.
func ProbePortableMedia(ctx context.Context, file, kind string) (json.RawMessage, error) {
	format := map[string]string{
		".mp4": "mov", ".mov": "mov", ".m4a": "mov", ".mkv": "matroska,webm", ".webm": "matroska,webm",
		".avi": "avi", ".wav": "wav", ".mp3": "mp3", ".aac": "aac", ".ogg": "ogg", ".flac": "flac",
		".png": "png_pipe", ".jpg": "jpeg_pipe", ".jpeg": "jpeg_pipe", ".webp": "webp_pipe",
	}[filepath.Ext(file)]
	if format == "" {
		return nil, errors.New("工程包素材格式不受支持")
	}
	asset, err := probeWithInputOptions(ctx, file, filepath.Base(file),
		"-protocol_whitelist", "file", "-format_whitelist", format)
	if err != nil || (kind == "audio" && !asset.HasAudio) ||
		(kind != "audio" && (asset.Width <= 0 || asset.Height <= 0 || asset.Kind != kind)) {
		return nil, errors.New("素材内容与声明的媒体格式不一致或无法读取")
	}
	info, err := os.Stat(file)
	if err != nil {
		return nil, err
	}
	duration := asset.DurationMS / 1000
	if kind == "image" {
		duration = 0
	}
	return json.Marshal(map[string]any{
		"ok": true, "sizeBytes": info.Size(), "formatName": format, "durationSec": duration,
		"width": asset.Width, "height": asset.Height, "fps": asset.FPS,
		"videoCodec": strings.ToUpper(asset.VideoCodec), "audioCodec": strings.ToUpper(asset.AudioCodec),
		"hasVideo": asset.Width > 0, "hasAudio": asset.HasAudio, "sampleRate": asset.SampleRate, "channels": 0,
	})
}

func (s *Store) Import(projectID, file string) (Preview, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Preview{}, errors.New("找不到工程")
	}
	if _, busy := s.running[projectID]; busy {
		return Preview{}, errors.New("任务进行中")
	}
	source, err := os.Open(file)
	if err != nil {
		return Preview{}, err
	}
	defer source.Close()
	stat, err := source.Stat()
	if err != nil {
		return Preview{}, err
	}
	if !stat.Mode().IsRegular() || stat.Size() > 1<<30 {
		return Preview{}, errors.New("请选择不超过 1GB 的媒体文件")
	}
	directory := filepath.Join(p.Directory, "imports")
	if err = os.MkdirAll(directory, 0700); err != nil {
		return Preview{}, err
	}
	target := filepath.Join(directory, id("import")+filepath.Ext(file))
	out, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return Preview{}, err
	}
	n, copyErr := io.Copy(out, io.LimitReader(source, (1<<30)+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil || n > 1<<30 {
		os.Remove(target)
		return Preview{}, errors.New("复制媒体失败或文件超出限制")
	}
	keep := false
	defer func() {
		if !keep {
			os.Remove(target)
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	renderer, err := NewRenderer(s.directory)
	if err != nil {
		return Preview{}, err
	}
	defer renderer.Close()
	result, err := renderer.PrepareImport(ctx, ImportRequest{Project: p, Path: target, Name: filepath.Base(file)})
	if err != nil {
		return Preview{}, err
	}
	copies := []string{target}
	for _, asset := range result.Project.Assets[len(p.Assets):] {
		if asset.Kind != "audio" {
			copies = append(copies, filepath.Join(p.Directory, "thumbnails", asset.ID+".jpg"))
		}
	}
	preview, err := s.prepare(p, result.Project, "import", "导入素材或字幕", result.Operations, copies)
	if err != nil {
		for _, file := range copies[1:] {
			_ = os.Remove(file)
		}
		return Preview{}, err
	}
	keep = true
	return preview, nil
}
func f(value float64) string { return strconv.FormatFloat(value, 'f', 6, 64) }
func (s *Store) StartExport(projectID string) (Job, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.projects[projectID]
	if !ok {
		return Job{}, errors.New("找不到工程")
	}
	if _, busy := s.running[projectID]; busy {
		return Job{}, errors.New("已有任务进行中")
	}
	doc, err := protocol(p)
	if err != nil {
		return Job{}, err
	}
	hasVideo := false
	for _, track := range doc.Tracks {
		if track.Type == "video" && len(track.Clips) > 0 {
			hasVideo = true
		}
	}
	if !hasVideo {
		return Job{}, errors.New("时间线上没有视频或图片")
	}
	snapshot, err := clone(p)
	if err != nil {
		return Job{}, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	job := Job{ID: id("job"), Kind: "export", State: "running", Phase: "校验 EDL 与素材", CreatedAt: now(), UpdatedAt: now()}
	p.Jobs = append(p.Jobs, job)
	if err = s.save(p); err != nil {
		cancel()
		return Job{}, err
	}
	s.running[projectID] = cancel
	go func() {
		output, err := render(ctx, snapshot, func(progress float64, phase string) {
			s.updateJob(projectID, job.ID, func(j *Job) { j.Progress = &progress; j.Phase = phase })
		})
		s.mu.Lock()
		defer s.mu.Unlock()
		defer cancel()
		delete(s.running, projectID)
		current := s.projects[projectID]
		for i := range current.Jobs {
			j := &current.Jobs[i]
			if j.ID != job.ID {
				continue
			}
			j.UpdatedAt = now()
			if err != nil {
				j.State = "failed"
				if ctx.Err() != nil {
					j.State = "cancelled"
				}
				j.Error = err.Error()
				j.Phase = "任务停止"
			} else {
				progress := 100.0
				j.Progress = &progress
				j.State = "completed"
				j.Phase = "导出完成"
				j.OutputPath = output
				var deliverables []json.RawMessage
				if raw := current.Extra["deliverables"]; raw != nil {
					_ = json.Unmarshal(raw, &deliverables)
				}
				entry, marshalErr := json.Marshal(map[string]any{"id": id("deliverable"), "kind": "mp4", "path": output, "createdAt": now(), "complete": true})
				if marshalErr == nil {
					deliverables = append(deliverables, entry)
					if encoded, marshalErr := json.Marshal(deliverables); marshalErr == nil {
						current.Extra["deliverables"] = encoded
					}
				}
			}
		}
		if saveErr := s.save(current); saveErr != nil {
			for i := range current.Jobs {
				if current.Jobs[i].ID == job.ID {
					current.Jobs[i].State = "failed"
					current.Jobs[i].Error = saveErr.Error()
				}
			}
			s.projects[projectID] = current
		}
	}()
	return job, nil
}
func (s *Store) updateJob(projectID, jobID string, update func(*Job)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.projects[projectID]
	for i := range p.Jobs {
		if p.Jobs[i].ID == jobID {
			update(&p.Jobs[i])
			p.Jobs[i].UpdatedAt = now()
		}
	}
	if err := s.save(p); err != nil {
		if cancel := s.running[projectID]; cancel != nil {
			cancel()
		}
	}
}
func (s *Store) CancelExport(projectID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cancel := s.running[projectID]; cancel != nil {
		cancel()
	}
	return nil
}
func render(ctx context.Context, p Project, progress func(float64, string)) (string, error) {
	doc, err := protocol(p)
	if err != nil {
		return "", err
	}
	return renderDocument(ctx, p, doc, progress, nil)
}

func coverVideoFilter(w, h int64, cropX, cropY float64) string {
	return fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d:(iw-ow)*%s:(ih-oh)*%s,setsar=1", w, h, w, h, f(cropX), f(cropY))
}

func videoFilter(c Clip) string {
	if c.Filter == nil {
		return ""
	}
	brightness, contrast, saturation := 0.0, 1.0, 1.0
	switch c.Filter.Preset {
	case "cinema":
		brightness, contrast, saturation = -.04, 1.16, .9
	case "suspense":
		brightness, contrast, saturation = -.07, 1.28, .72
	case "warm":
		brightness, contrast, saturation = .04, 1.06, 1.22
	case "cool":
		brightness, contrast, saturation = -.02, 1.12, .82
	case "bw":
		brightness, contrast, saturation = 0, 1.22, 0
	case "none":
	default:
		return ""
	}
	if c.Filter.Brightness != nil {
		brightness = *c.Filter.Brightness
	}
	if c.Filter.Contrast != nil {
		contrast = *c.Filter.Contrast
	}
	if c.Filter.Saturation != nil {
		saturation = *c.Filter.Saturation
	}
	if math.Abs(brightness) < .005 && math.Abs(contrast-1) < .005 && math.Abs(saturation-1) < .005 && c.Filter.Preset == "none" {
		return ""
	}
	filter := fmt.Sprintf("eq=brightness=%.3f:contrast=%.3f:saturation=%.3f", brightness, contrast, saturation)
	if c.Filter.Preset == "warm" {
		filter += ",colorbalance=rs=0.06:gs=0.02:bs=-0.05"
	} else if c.Filter.Preset == "cool" {
		filter += ",colorbalance=rs=-0.04:gs=0.01:bs=0.06"
	}
	return filter
}

func renderDocument(ctx context.Context, p Project, doc edl.Edl, progress func(float64, string), photos *photoRenderSession) (string, error) {
	if hasVideoLayout(p) {
		return renderLayers(ctx, p, doc, progress)
	}
	assets := map[string]Asset{}
	for _, a := range p.Assets {
		assets[a.ID] = a
	}
	clips := []Clip{}
	for _, track := range doc.Tracks {
		for _, c := range track.Clips {
			clip := Clip{ID: c.Id, AssetID: c.AssetId, Track: track.Type, TimelineInMS: millis(c.TimelineStart), SourceInMS: millis(c.SourceStart), SourceOutMS: millis(c.SourceStart + c.SourceDuration), Speed: c.Speed, Volume: c.Volume, CropX: c.CropX, CropY: c.CropY, AudioStatus: c.AudioStatus}
			if c.TransitionIn != nil {
				clip.TransitionIn = &Transition{Type: c.TransitionIn.Type, DurationMS: millis(c.TransitionIn.DurationTicks)}
			}
			if c.TransitionOut != nil {
				clip.TransitionOut = &Transition{Type: "fade", DurationMS: millis(c.TransitionOut.DurationTicks)}
			}
			if c.Filter != nil {
				clip.Filter = &ClipFilter{Preset: c.Filter.Preset, Brightness: c.Filter.Brightness, Contrast: c.Filter.Contrast, Saturation: c.Filter.Saturation}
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
			clips = append(clips, clip)
		}
	}
	sort.Slice(clips, func(i, j int) bool { return clips[i].TimelineInMS < clips[j].TimelineInMS })
	if len(clips) == 0 {
		return "", errors.New("时间线上没有视频或图片")
	}
	temp, err := os.MkdirTemp(p.Directory, ".render-native-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(temp)
	outDir := filepath.Join(p.Directory, "exports")
	if err = os.MkdirAll(outDir, 0700); err != nil {
		return "", err
	}
	absoluteOutDir, err := filepath.Abs(outDir)
	if err != nil {
		return "", err
	}
	realOutDir, err := filepath.EvalSymlinks(absoluteOutDir)
	realProjectDir, projectErr := filepath.EvalSymlinks(p.Directory)
	if err != nil || projectErr != nil || !within(realProjectDir, realOutDir) {
		return "", errors.New("导出目录不属于当前工程")
	}
	outDir = realOutDir
	output := filepath.Join(outDir, "成片-"+id("export")+".mp4")
	completed := false
	defer func() {
		if !completed {
			os.Remove(output)
			os.Remove(strings.TrimSuffix(output, ".mp4") + ".srt")
		}
	}()
	if photos != nil {
		used, err := renderPhotoTimeline(ctx, p, doc, assets, clips, temp, output, progress, photos)
		if err != nil {
			return "", err
		}
		if used {
			if err := finishRender(ctx, p, output); err != nil {
				return "", err
			}
			completed = true
			progress(100, "完成成片封装 · "+photos.summary())
			return output, nil
		}
	}
	subtitles, err := subtitleFilter(doc, temp)
	if err != nil {
		return "", err
	}
	w, h := doc.Project.Resolution.Width, doc.Project.Resolution.Height
	rate := fmt.Sprintf("%d/%d", doc.Project.FrameRate.Numerator, doc.Project.FrameRate.Denominator)
	encode := []string{"-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", rate, "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2"}
	parts := []string{}
	cursor := 0.0
	for _, c := range clips {
		if c.Track != "video" {
			continue
		}
		a, ok := assets[c.AssetID]
		if !ok || a.Status != "ready" {
			return "", errors.New("素材缺失，无法导出")
		}
		if c.TimelineInMS < cursor-1 {
			return "", errors.New("视频片段存在重叠")
		}
		if c.TimelineInMS > cursor+1 {
			gap := filepath.Join(temp, fmt.Sprintf("gap-%d.mp4", len(parts)))
			args := []string{"-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", fmt.Sprintf("color=c=black:s=%dx%d:r=%s", w, h, rate), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f((c.TimelineInMS - cursor) / 1000)}
			args = append(args, encode...)
			args = append(args, "-shortest", gap)
			if _, err = run(ctx, "ffmpeg", args...); err != nil {
				return "", err
			}
			parts = append(parts, gap)
		}
		part := filepath.Join(temp, fmt.Sprintf("part-%d.mp4", len(parts)))
		args := []string{"-hide_banner", "-loglevel", "error", "-y"}
		if a.Kind == "image" {
			args = append(args, "-loop", "1")
		} else {
			args = append(args, "-ss", f(c.SourceInMS/1000))
		}
		args = append(args, "-i", a.Path)
		native := c.AudioStatus == "native" && a.HasAudio
		imported := c.AudioStatus == "imported"
		if imported {
			audio, ok := assets[c.ImportedAudioAssetID]
			if !ok || audio.Status != "ready" {
				return "", errors.New("替换音频缺失")
			}
			args = append(args, "-ss", f(c.SourceInMS/1000), "-i", audio.Path)
		} else if !native {
			args = append(args, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo")
		}
		audioMap := "0:a:0"
		if imported || !native {
			audioMap = "1:a:0"
		}
		vf := coverVideoFilter(w, h, c.CropX, c.CropY)
		if c.SpeedValue() != 1 {
			vf += ",setpts=PTS/" + f(c.SpeedValue())
		}
		if effect := videoFilter(c); effect != "" {
			vf += "," + effect
		}
		if c.TransitionIn != nil {
			color := "black"
			if c.TransitionIn.Type == "flash" {
				color = "white"
			}
			vf += ",fade=t=in:color=" + color + ":d=" + f(c.TransitionIn.DurationMS/1000)
		}
		if c.TransitionOut != nil {
			vf += ",fade=t=out:st=" + f((c.Duration()-c.TransitionOut.DurationMS)/1000) + ":d=" + f(c.TransitionOut.DurationMS/1000)
		}
		args = append(args, "-t", f(c.Duration()/1000), "-map", "0:v:0", "-map", audioMap, "-vf", vf, "-af", audioFilter(c)+",apad")
		args = append(args, encode...)
		args = append(args, "-shortest", part)
		if _, err = run(ctx, "ffmpeg", args...); err != nil {
			return "", err
		}
		parts = append(parts, part)
		cursor = c.TimelineInMS + c.Duration()
		progress(80*cursor/math.Max(1, duration(p)), "渲染实际片段")
	}
	var list strings.Builder
	for _, part := range parts {
		list.WriteString("file '" + strings.ReplaceAll(part, "'", "'\\''") + "'\n")
	}
	listFile := filepath.Join(temp, "list.txt")
	if err = os.WriteFile(listFile, []byte(list.String()), 0600); err != nil {
		return "", err
	}
	joined := filepath.Join(temp, "joined.mp4")
	if _, err = run(ctx, "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", joined); err != nil {
		return "", err
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-y", "-i", joined}
	args, mixed, err := mixIndependentAudio(args, clips, assets, 0, "copy")
	if err != nil {
		return "", err
	}
	if subtitles != "" {
		args = append(args, "-vf", subtitles, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p")
	} else {
		args = append(args, "-c:v", "copy")
	}
	if mixed || subtitles != "" {
		args = append(args, "-movflags", "+faststart", output)
		if _, err = run(ctx, "ffmpeg", args...); err != nil {
			return "", err
		}
	} else if err = os.Rename(joined, output); err != nil {
		return "", err
	}
	if err = finishRender(ctx, p, output); err != nil {
		return "", err
	}
	progress(100, "完成实际媒体封装")
	completed = true
	return output, nil
}

func finishRender(ctx context.Context, p Project, output string) error {
	if err := os.WriteFile(strings.TrimSuffix(output, ".mp4")+".srt", []byte(SRT(p)), 0600); err != nil {
		return err
	}
	return ctx.Err()
}

func mixIndependentAudio(args []string, clips []Clip, assets map[string]Asset, baseInput int, baseCodec string) ([]string, bool, error) {
	base := fmt.Sprintf("%d:a", baseInput)
	labels := []string{"[" + base + "]"}
	var filters []string
	for _, c := range clips {
		if c.Track != "audio" {
			continue
		}
		a, ok := assets[c.AssetID]
		if !ok || a.Status != "ready" {
			return nil, false, errors.New("背景音频缺失")
		}
		i := baseInput + len(labels)
		args = append(args, "-ss", f(c.SourceInMS/1000), "-t", f(c.Duration()/1000), "-i", a.Path)
		filters = append(filters, fmt.Sprintf("[%d:a]%s,adelay=%d:all=1[a%d]", i, audioFilter(c), int64(math.Round(c.TimelineInMS)), i))
		labels = append(labels, fmt.Sprintf("[a%d]", i))
	}
	if len(labels) == 1 {
		return append(args, "-map", "0:v", "-map", base, "-c:a", baseCodec), false, nil
	}
	filters = append(filters, strings.Join(labels, "")+fmt.Sprintf("amix=inputs=%d:duration=first:normalize=0[mix]", len(labels)))
	return append(args, "-filter_complex", strings.Join(filters, ";"), "-map", "0:v", "-map", "[mix]", "-c:a", "aac"), true, nil
}

func stamp(ms float64) string {
	n := int64(math.Round(ms))
	return fmt.Sprintf("%02d:%02d:%02d,%03d", n/3600000, (n/60000)%60, (n/1000)%60, n%1000)
}
func SRT(p Project) string {
	type row struct {
		start, end float64
		text       string
	}
	rows := []row{}
	for _, cue := range p.Cues {
		if visualProjectCue(cue) {
			continue
		}
		start, valid := cueStart(p, cue)
		if valid && cue.DurationMS > 0 {
			rows = append(rows, row{start, start + cue.DurationMS, cue.Text})
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].start < rows[j].start })
	var text strings.Builder
	for i, row := range rows {
		text.WriteString(fmt.Sprintf("%d\n%s --> %s\n%s\n\n", i+1, stamp(row.start), stamp(row.end), row.text))
	}
	return text.String()
}

package editor

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

type ImportRequest struct {
	Project   Project `json:"project"`
	Path      string  `json:"path"`
	Name      string  `json:"name"`
	AudioRole string  `json:"audioRole,omitempty"`
}

type ImportResult struct {
	Project    Project        `json:"project"`
	Operations []AtomicRecord `json:"operations"`
	Warnings   []string       `json:"warnings"`
}

// PrepareImport operates only on an owned upload and an immutable project
// snapshot. Publication, history and disk commit stay behind preview/confirm.
func (s *Renderer) PrepareImport(ctx context.Context, request ImportRequest) (ImportResult, error) {
	if request.AudioRole != "" && request.AudioRole != "narration" && request.AudioRole != "music" {
		return ImportResult{}, errors.New("无效的音频导入用途")
	}
	p := request.Project
	if p.FormatVersion != 1 || !renderIdentifier.MatchString(p.ID) || request.Name == "" || request.Name != filepath.Base(request.Name) || strings.ContainsAny(request.Name, "\\\x00") {
		return ImportResult{}, errors.New("无效的导入登记")
	}
	if _, err := protocol(p); err != nil {
		return ImportResult{}, err
	}
	directory := filepath.Join(s.directory, "projects", p.ID)
	realDirectory, err := filepath.EvalSymlinks(directory)
	if err != nil || realDirectory != directory {
		return ImportResult{}, errors.New("工程目录不可用")
	}
	file, err := filepath.Abs(request.Path)
	if err != nil {
		return ImportResult{}, err
	}
	file, err = filepath.EvalSymlinks(file)
	if err != nil || !within(filepath.Join(directory, "imports"), file) {
		return ImportResult{}, errors.New("导入副本不属于当前工程上传目录")
	}
	if err := ctx.Err(); err != nil {
		return ImportResult{}, err
	}
	ext := strings.ToLower(filepath.Ext(request.Name))
	if ext == ".srt" || ext == ".vtt" {
		if request.AudioRole != "" {
			return ImportResult{}, errors.New("指定的音频用途只能导入音频")
		}
		input, err := os.Open(file)
		if err != nil {
			return ImportResult{}, err
		}
		defer input.Close()
		info, err := input.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() > 8<<20 {
			return ImportResult{}, errors.New("请选择不超过 8MB 的 UTF-8 字幕文件")
		}
		data, err := io.ReadAll(io.LimitReader(input, (8<<20)+1))
		if err != nil {
			return ImportResult{}, err
		}
		if len(data) > 8<<20 {
			return ImportResult{}, errors.New("字幕文件超过 8MB")
		}
		segments, err := parseSubtitle(data, ext)
		if err != nil {
			return ImportResult{}, err
		}
		commands := []Command{}
		for _, segment := range segments {
			for _, cue := range mapSubtitle(p, segment) {
				value := cue
				commands = append(commands, Command{Type: "addCue", Cue: &value})
				if len(commands) > 5000 {
					return ImportResult{}, errors.New("映射后字幕超过 5000 条，请分批导入")
				}
			}
		}
		result, err := applyCommandBatches(p, commands)
		if err != nil {
			return ImportResult{}, err
		}
		if err := ctx.Err(); err != nil {
			return ImportResult{}, err
		}
		return ImportResult{result.Project, result.Operations, []string{}}, nil
	}
	inspection, err := s.Inspect(ctx, InspectRequest{ProjectID: p.ID, Path: file, Name: request.Name})
	if err != nil {
		return ImportResult{}, err
	}
	keep := false
	defer func() {
		if !keep && inspection.Asset.Kind != "audio" {
			_ = os.Remove(filepath.Join(directory, "thumbnails", inspection.Asset.ID+".jpg"))
		}
	}()
	if request.AudioRole != "" && inspection.Asset.Kind != "audio" {
		return ImportResult{}, errors.New("指定的音频用途只能导入音频")
	}
	next, err := clone(p)
	if err != nil {
		return ImportResult{}, err
	}
	next.Assets = append(next.Assets, inspection.Asset)
	track, volume, audio := "video", 1.0, "none"
	if inspection.Asset.Kind == "audio" {
		track, volume = "audio", 0.3
		if request.AudioRole == "narration" {
			volume = 1
		}
	}
	if inspection.Asset.HasAudio {
		audio = "native"
	}
	clip := Clip{ID: id("clip"), AssetID: inspection.Asset.ID, Track: track, SourceOutMS: inspection.Asset.DurationMS, Volume: volume, CropX: .5, CropY: .5, AudioStatus: audio}
	if request.AudioRole == "music" {
		clip.AudioLayer, clip.Volume = 1, .22
		clip.AudioFadeInMS = math.Min(500, math.Floor(clip.Duration()*.2))
		clip.AudioFadeOutMS = math.Min(900, math.Floor(clip.Duration()*.3))
	}
	for _, c := range p.Clips {
		if c.Track == track && c.AudioLayer == clip.AudioLayer {
			clip.TimelineInMS = math.Max(clip.TimelineInMS, c.TimelineInMS+c.Duration())
		}
	}
	result, err := ApplyCommands(next, []Command{{Type: "addClip", Clip: &clip}})
	if err != nil {
		return ImportResult{}, err
	}
	params, err := json.Marshal(map[string]string{"assetId": inspection.Asset.ID, "name": inspection.Asset.Name, "contentSha256": inspection.Asset.ContentSHA256})
	if err != nil {
		return ImportResult{}, err
	}
	registration := AtomicRecord{id("operation"), "registerAsset", p.ID, p.Revision, inspection.Asset.ID, params, State{[]Clip{}, []Cue{}}, State{[]Clip{}, []Cue{}}}
	if err := ctx.Err(); err != nil {
		return ImportResult{}, err
	}
	keep = true
	return ImportResult{result.Project, append([]AtomicRecord{registration}, result.Operations...), inspection.Warnings}, nil
}

type subtitleSegment struct {
	start, end float64
	text       string
}

var subtitleBlocks = regexp.MustCompile(`\n[\t ]*\n+`)
var subtitleTimestamp = regexp.MustCompile(`^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[,.](\d+)$`)
var subtitleMarkup = regexp.MustCompile(`<[^>]*>`)

func subtitleTime(value string, vtt bool) (float64, error) {
	m := subtitleTimestamp.FindStringSubmatch(value)
	if m == nil || (!vtt && m[1] == "") || (vtt && (len(m[4]) != 3 || strings.Contains(value, ","))) {
		return 0, errors.New("字幕时间格式无效")
	}
	hours := 0
	var err error
	if m[1] != "" {
		hours, err = strconv.Atoi(m[1])
		if err != nil || hours > 24 {
			return 0, errors.New("字幕时间超出 24 小时")
		}
	}
	minutes, _ := strconv.Atoi(m[2])
	seconds, _ := strconv.Atoi(m[3])
	// Preserve legacy SRT fractional-second normalization; WebVTT requires .mmm.
	fraction, _ := strconv.Atoi((m[4] + "000")[:3])
	return float64(((hours*60+minutes)*60+seconds)*1000 + fraction), nil
}

// Parse the complete file before applying any command. Malformed cues are never
// silently skipped. Unsupported WebVTT styling/placement is explicitly refused.
func parseSubtitle(data []byte, ext string) ([]subtitleSegment, error) {
	if !utf8.Valid(data) || strings.ContainsRune(string(data), 0) {
		return nil, errors.New("字幕编码无效，请另存为 UTF-8")
	}
	text := strings.TrimSpace(strings.TrimPrefix(string(data), "\ufeff"))
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	blocks := subtitleBlocks.Split(text, -1)
	vtt := ext == ".vtt"
	if vtt {
		if len(blocks) == 0 || !(blocks[0] == "WEBVTT" || strings.HasPrefix(blocks[0], "WEBVTT ") || strings.HasPrefix(blocks[0], "WEBVTT\t")) || strings.Contains(blocks[0], "\n") {
			return nil, errors.New("WebVTT 文件头无效或包含不支持的时间映射")
		}
		blocks = blocks[1:]
	}
	segments := []subtitleSegment{}
	for i, block := range blocks {
		block = strings.TrimSpace(block)
		if vtt && (block == "NOTE" || strings.HasPrefix(block, "NOTE ") || strings.HasPrefix(block, "NOTE\n") || strings.HasPrefix(block, "NOTE\t")) {
			continue
		}
		lines := strings.Split(block, "\n")
		timing := 0
		if !strings.Contains(lines[0], "-->") {
			timing = 1
		}
		if len(lines) <= timing+1 {
			return nil, fmt.Errorf("第 %d 个字幕块缺少时间或正文", i+1)
		}
		parts := strings.Split(lines[timing], "-->")
		if len(parts) != 2 {
			return nil, fmt.Errorf("第 %d 个字幕块时间无效；当前仅支持纯文本 WebVTT", i+1)
		}
		start, err := subtitleTime(strings.TrimSpace(parts[0]), vtt)
		if err != nil {
			return nil, fmt.Errorf("第 %d 个字幕块：%w", i+1, err)
		}
		end, err := subtitleTime(strings.TrimSpace(parts[1]), vtt)
		if err != nil || end <= start {
			return nil, fmt.Errorf("第 %d 个字幕块结束时间无效；不支持 WebVTT 位置参数", i+1)
		}
		body := strings.TrimSpace(strings.Join(lines[timing+1:], "\n"))
		if body == "" || len(body) > 60000 {
			return nil, fmt.Errorf("第 %d 个字幕块正文为空或过长", i+1)
		}
		if vtt && subtitleMarkup.MatchString(body) {
			return nil, errors.New("当前仅支持纯文本 WebVTT，请移除样式、说话人或卡拉 OK 标签")
		}
		if vtt {
			body = html.UnescapeString(body)
		}
		segments = append(segments, subtitleSegment{start, end, body})
		if len(segments) > 5000 {
			return nil, errors.New("字幕超过 5000 条，请分批导入")
		}
	}
	if len(segments) == 0 {
		return nil, errors.New("没有解析到有效字幕")
	}
	return segments, nil
}

// Imported files use timeline timestamps. Split at existing video boundaries so
// later trim/move/delete follows each clip; preserve gaps as absolute captions.
func mapSubtitle(p Project, segment subtitleSegment) []Cue {
	clips := []Clip{}
	for _, clip := range p.Clips {
		if clip.Track == "video" {
			clips = append(clips, clip)
		}
	}
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].TimelineInMS < clips[j].TimelineInMS })
	result := []Cue{}
	add := func(start, end float64, clip *Clip) {
		if end <= start {
			return
		}
		// Each fragment is an independent translation/proofreading unit, matching
		// the existing split operation's source/translation group contract.
		cue := Cue{ID: id("cue"), GroupID: id("grp"), Language: p.SourceLanguage, Role: "source", Text: segment.text, DurationMS: end - start, Origin: "import", Quality: "source"}
		if clip != nil {
			cue.ClipID = clip.ID
			cue.OffsetMS = start - clip.TimelineInMS
		} else {
			value := start
			cue.AbsoluteMS = &value
		}
		result = append(result, cue)
	}
	cursor := segment.start
	for _, clip := range clips {
		start, end := math.Max(segment.start, clip.TimelineInMS), math.Min(segment.end, clip.TimelineInMS+clip.Duration())
		if end <= start {
			continue
		}
		add(cursor, start, nil)
		add(start, end, &clip)
		cursor = end
	}
	add(cursor, segment.end, nil)
	return result
}

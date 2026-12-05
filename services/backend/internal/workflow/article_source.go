package workflow

import (
	"auto-studio/backend/internal/editor"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

func articleSourceParagraphs(source string) ([]string, error) {
	if utf8.RuneCountInString(source) > 3000 {
		return nil, errors.New("原稿配音最多支持 3000 字")
	}
	lines := strings.Split(strings.ReplaceAll(source, "\r\n", "\n"), "\n")
	paragraphs := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if utf8.RuneCountInString(line) > 2000 || spokenText(line) == "" {
			return nil, errors.New("每段须包含可朗读正文，单段最多 2000 字")
		}
		paragraphs = append(paragraphs, line)
	}
	if len(paragraphs) == 0 || len(paragraphs) > 20 {
		return nil, errors.New("请按行提供 1 至 20 段讲解原稿")
	}
	return paragraphs, nil
}

// Use the same script receipt shape as model-written scripts so the storyboard,
// validation and assembly nodes can consume either source.
func (e *Engine) articleSourceScript(projectName string, session *AgentSession) (json.RawMessage, error) {
	paragraphs, err := articleSourceParagraphs(session.Article)
	if err != nil {
		return nil, err
	}
	segments := make([]map[string]any, 0, len(paragraphs))
	weight := utf8.RuneCountInString(strings.Join(paragraphs, ""))
	for i, paragraph := range paragraphs {
		share := float64(utf8.RuneCountInString(paragraph)) / float64(weight)
		duration := max(1000, min(60000, int64(math.Round(float64(session.TargetSeconds*1000)*share))))
		segments = append(segments, map[string]any{
			"id": fmt.Sprintf("p%02d", i+1), "text": paragraph,
			"visual": "围绕本段讲解安排画面", "durationMs": duration,
		})
	}
	title := []rune(strings.TrimSpace(projectName))
	if len(title) == 0 {
		title = []rune("知识讲解")
	}
	if len(title) > 120 {
		title = title[:120]
	}
	receipt := map[string]any{
		"providerId": "", "model": "本地原稿", "usage": nil, "costUSD": nil,
		"result": map[string]any{
			"title": string(title), "summary": "按原稿段落编排",
			"narration": strings.Join(paragraphs, "\n"), "segments": segments,
		},
	}
	data, err := json.Marshal(receipt)
	var value any
	if err != nil || json.Unmarshal(data, &value) != nil || e.tools["generate_script"].output.Validate(value) != nil {
		return nil, errors.New("原稿分段不符合脚本格式")
	}
	return data, nil
}

// Map only observed ASR cue boundaries to the source. Keep all original
// punctuation and spelling in the resulting captions.
func articleSourceCaptions(source string, segments []editor.TranscriptSegment) ([]editor.TranscriptSegment, error) {
	boundaries := map[int]int{0: 0}
	var text strings.Builder
	var iterator norm.Iter
	iterator.InitString(norm.NFKC, source)
	for !iterator.Done() {
		text.WriteString(spokenText(string(iterator.Next())))
		boundaries[text.Len()] = iterator.Pos()
	}

	paragraphs, err := articleSourceParagraphs(source)
	if err != nil {
		return nil, err
	}
	cuts := make([]int, 0, len(paragraphs)-1)
	offset := 0
	for _, paragraph := range paragraphs[:len(paragraphs)-1] {
		offset += len(spokenText(paragraph))
		cuts = append(cuts, offset)
	}

	mismatch := errors.New("转写与讲解原稿不匹配，已保留配音。请检查音色和语言，或更换转写服务后重试")
	remaining := text.String()
	from, start, nextCut := 0, 0, 0
	cues := make([]editor.TranscriptSegment, 0, len(segments))
	appendCue := func(segment editor.TranscriptSegment, to int) error {
		end, found := boundaries[to]
		if !found || end <= start || segment.EndMS <= segment.StartMS {
			return mismatch
		}
		segment.Text = strings.TrimSpace(source[start:end])
		// The complete word receipt stays on the transcription step.
		segment.Words = nil
		cues = append(cues, segment)
		start = end
		return nil
	}
	for _, segment := range segments {
		part := spokenText(segment.Text)
		if part == "" || !strings.HasPrefix(remaining, part) {
			return nil, mismatch
		}
		remaining = remaining[len(part):]
		to := from + len(part)
		for nextCut < len(cuts) && cuts[nextCut] <= from {
			nextCut++
		}
		original := segment
		if nextCut < len(cuts) && cuts[nextCut] < to {
			for _, word := range verifiedArticleWords(original, part) {
				if nextCut >= len(cuts) || cuts[nextCut] >= to {
					break
				}
				if from+word.offset != cuts[nextCut] {
					continue
				}
				segment.EndMS = word.previousEnd
				if err := appendCue(segment, cuts[nextCut]); err != nil {
					return nil, err
				}
				segment.StartMS = word.start
				nextCut++
			}
		}
		if nextCut < len(cuts) && cuts[nextCut] < to {
			return nil, errors.New("转写句跨越原稿段落且缺少对应的词时间，请选择支持逐词时间的转写服务")
		}
		segment.EndMS = original.EndMS
		if err := appendCue(segment, to); err != nil {
			return nil, err
		}
		from = to
	}
	if remaining != "" || len(cues) == 0 {
		return nil, mismatch
	}
	return cues, nil
}

package workflow

import (
	"auto-studio/backend/internal/editor"
	"testing"
)

func TestOriginalNarrationSuppliesScriptAndCaptionText(t *testing.T) {
	source := "  第一段：ＡＩ 讲解。\r\n\r\n第二段，光线与声音！\n"
	registry, err := toolRegistry()
	if err != nil {
		t.Fatal(err)
	}
	e := Engine{tools: registry}
	raw, err := e.articleSourceScript("知识讲解工程", &AgentSession{Article: source, TargetSeconds: 40})
	if err != nil {
		t.Fatal(err)
	}
	script, err := checkedArticleScript(raw)
	if err != nil || script.Result.Narration != "第一段：ＡＩ 讲解。\n第二段，光线与声音！" {
		t.Fatalf("original paragraphs were rewritten: %+v, %v", script, err)
	}
	cues, err := articleSourceCaptions(source, []editor.TranscriptSegment{
		{Text: "第一段 ai 讲解", StartMS: 50, EndMS: 1900},
		{Text: "第二段 光线与声音", StartMS: 2400, EndMS: 5500},
	})
	if err != nil || len(cues) != 2 || cues[0].Text != script.Result.Segments[0].Text ||
		cues[1].Text != script.Result.Segments[1].Text || cues[1].StartMS != 2400 {
		t.Fatalf("source punctuation or observed timestamps lost: %+v, %v", cues, err)
	}
	if _, err := articleSourceCaptions(source, []editor.TranscriptSegment{{Text: "不一致的文案"}}); err == nil {
		t.Fatal("unrelated transcription accepted as matched original")
	}
}

func TestSourceCaptionSplitsSpanningReceiptAtMeasuredWords(t *testing.T) {
	segments := []editor.TranscriptSegment{{
		StartMS: 50, EndMS: 5000, Text: "first second",
		Words: []editor.TranscriptWord{
			{Text: "first", StartMS: 100, EndMS: 1200},
			{Text: "second", StartMS: 2450, EndMS: 4500},
		},
	}}
	cues, err := articleSourceCaptions("First!\n\nSecond.", segments)
	if err != nil || len(cues) != 2 || cues[0].Text != "First!" || cues[0].EndMS != 1200 ||
		cues[1].Text != "Second." || cues[1].StartMS != 2450 || cues[1].EndMS != 5000 {
		t.Fatalf("did not split source captions at measured boundaries: %+v, %v", cues, err)
	}
	segments[0].Words = nil
	if _, err := articleSourceCaptions("First!\n\nSecond.", segments); err == nil {
		t.Fatal("spanning utterance split without verified words")
	}
}

import io
import unittest
import wave

from app.media_pipeline import (
    align_subtitles_whisperx,
    make_silence_wav,
    plan_voiceover_sentences,
    stitch_wav_with_pauses,
)


class MediaPipelineTests(unittest.TestCase):
    def test_whisperx_word_alignment_glossary_and_bilingual_export(self):
        res = align_subtitles_whisperx(
            [
                {"start": 0.0, "end": 2.4, "text": "欢迎来到阿度导演"},
                {"start": 2.4, "end": 5.0, "text": "今天聊聊模版下载量破万"},
            ],
            glossary_terms=["ClipForge", "模板下载量"],
            bilingual_lang="en",
            ai_polish=True,
        )
        self.assertEqual(res["segmentCount"], 2)
        self.assertGreater(res["wordCount"], 6)
        self.assertIn("ClipForge", res["segments"][0]["text"])
        self.assertIn("模板下载量", res["segments"][1]["text"])
        self.assertIn("不完全一致", res["aiPolishWarning"])
        self.assertIn("WEBVTT", res["vtt"])
        self.assertIn("[EN]", res["srt"])
        # Word-level timestamps stay strictly within parent segment bounds
        for seg in res["segments"]:
            for w in seg["words"]:
                self.assertGreaterEqual(w["startMs"], seg["startMs"])
                self.assertLessEqual(w["endMs"], seg["endMs"])

    def test_voiceover_sentence_plan_auto_slowdown_and_verbatim(self):
        script = "第一，代码式剪辑更快更准。第二，原片只读不上传。第三，每步修改可单步撤销。"
        plan = plan_voiceover_sentences(
            script,
            voice="steady-male",
            speech_rate=1.0,
            min_target_duration_sec=25.0,
        )
        self.assertEqual(plan["scriptVerbatim"], script)
        self.assertEqual(len(plan["sentences"]), 3)
        self.assertLess(plan["speechRate"], 1.0)
        self.assertEqual(plan["pauseMs"], 650)
        self.assertIn("WEBVTT", plan["vtt"])

    def test_stitch_wav_with_pauses_produces_valid_wav_and_exact_cues(self):
        clip1 = make_silence_wav(1000, sample_rate=24000)
        clip2 = make_silence_wav(1500, sample_rate=24000)
        stitched, cues = stitch_wav_with_pauses(
            [("第一句配音", clip1), ("第二句配音", clip2)],
            pause_ms=400,
        )
        self.assertEqual(len(cues), 2)
        self.assertEqual(cues[0]["startMs"], 0)
        self.assertEqual(cues[0]["endMs"], 1000)
        self.assertEqual(cues[1]["startMs"], 1400)
        self.assertEqual(cues[1]["endMs"], 2900)

        with wave.open(io.BytesIO(stitched), "rb") as wf:
            self.assertEqual(wf.getframerate(), 24000)
            total_ms = round((wf.getnframes() / wf.getframerate()) * 1000)
            self.assertEqual(total_ms, 2900)


if __name__ == "__main__":
    unittest.main()

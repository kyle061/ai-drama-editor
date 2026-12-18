import { expect, test, vi } from "vitest";
import { captionLanguageKey, prepareCaptionLanguage } from "../src/server/captionLanguage";

test("translates repeated text once without mixing corrected and untouched wording", async () => {
  const first = { text: "打开时间线", polish: false, translate: true };
  const second = { ...first, polish: true };
  const ask = vi.fn(async () => '```json\n{"rows":[{"index":1,"corrected":"打开时间线。","translation":"Open the timeline."},{"index":0,"translation":"Open the timeline"}]}\n```');
  const result = await prepareCaptionLanguage([first, first, second], "zh-CN", "en-US", ["ClipForge"], ask);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(result.get(captionLanguageKey(first))).toEqual({ index: 0, translation: "Open the timeline" });
  expect(result.get(captionLanguageKey(second))?.corrected).toBe("打开时间线。");
});

test.each([
  '{"rows":[{"index":0,"translation":"Only one row"}]}',
  '{"rows":[{"index":0,"translation":"A"},{"index":0,"translation":"B"}]}',
  '{"rows":[{"index":0,"translation":"A","corrected":"Unrequested edit"},{"index":1,"translation":"B"}]}',
  'Here is the result: {"rows":[{"index":0,"translation":"A"},{"index":1,"translation":"B"}]}',
])("rejects incomplete or unsolicited model output: %s", async (reply) => {
  const items = ["第一句", "第二句"].map((text) => ({ text, polish: false, translate: true }));
  await expect(prepareCaptionLanguage(items, "zh-CN", "en-US", [], async () => reply)).rejects.toThrow("字幕批次不完整");
});

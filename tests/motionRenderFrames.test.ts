import { afterEach, expect, test, vi } from "vitest";
import { motionFrameSignature, prepareRenderImages } from "../src/motion/renderFrames";
import { TimelineSchema } from "../src/motion/schema";
import { activeCaptionWord, captionWordSpans } from "../src/motion/captionWords";

afterEach(() => vi.unstubAllGlobals());

test("timed captions distinguish repeated words and reuse frames within the same visible word", () => {
  const timeline = TimelineSchema.parse({
    title: "逐词字幕", durationSec: 3, followCaptionWords: true,
    subtitleTrack: [{
      id: "line", start: 0, end: 2, text: "打开，打开！", translation: "Open again.",
      words: [{ text: "打开", start: .2, end: .6 }, { text: "打开", start: 1, end: 1.4 }],
    }],
  });
  const cue = timeline.subtitleTrack[0];
  const spans = captionWordSpans(cue);
  expect(activeCaptionWord(spans, .2)?.from).toBe(0);
  expect(activeCaptionWord(spans, .6)).toBeUndefined();
  expect(activeCaptionWord(spans, 1)?.from).toBe(3);
  const key = (time: number) => motionFrameSignature(timeline, time, new Map());
  expect(key(.2)).toBe(key(.59));
  expect(key(.2)).not.toBe(key(1));
  expect(key(.6)).not.toBe(key(1));

  expect(captionWordSpans({ ...cue, text: "打开，结束！" })).toEqual([]);
  expect(captionWordSpans({ ...cue, words: [{ text: "打开", start: .2, end: .6 }] })).toEqual([]);
  timeline.burnInSubtitles = false;
  expect(key(.2)).toBe(key(1));
  expect(key(.2)).toBe(key(2.5));
});

test("visual changes invalidate only frames where the edited layers are shown", () => {
  vi.stubGlobal("CSS", { supports: () => true });
  const timeline = TimelineSchema.parse({
    title: "知识讲解",
    durationSec: 6,
    mediaTrack: [{ id: "photo", type: "image", src: "blob:photo", start: 0, end: 6 }],
    motionTrack: [{
      id: "page", component: "TitleHook", start: 0, end: 1, props: { title: "第一页" },
    }],
    subtitleTrack: [{ id: "line", start: 1, end: 2, text: "示例", translation: "Example" }],
    canvasOverlays: [{
      id: "badge", type: "image", imageSrc: "blob:badge", start: 2, end: 3, animation: "hold",
    }],
  });
  const digests = new Map([["blob:photo", "photo-digest"], ["blob:badge", "badge-digest"]]);
  const key = (time: number) => motionFrameSignature(timeline, time, digests);
  const [page, subtitle, badge, plain] = [0.5, 1.5, 2.5, 3].map(key);
  expect(key(0.75)).not.toBe(page);
  expect(key(4)).toBe(plain);

  timeline.subtitleTrack[0].translation = "Edited translation";
  digests.set("blob:badge", "new-badge-digest");
  expect(key(0.5)).toBe(page);
  expect(key(1.5)).not.toBe(subtitle);
  expect(key(2.5)).not.toBe(badge);
  expect(key(3)).toBe(plain);
  expect(key(5)).toBe(plain);

  digests.set("blob:photo", "new-photo-digest");
  expect(key(3)).not.toBe(plain);
  timeline.mediaTrack[0].type = "video";
  expect(key(3)).toBeNull();
});

test("only the visible translation affects rendered frame reuse", () => {
  const timeline = TimelineSchema.parse({
    title: "多语字幕", durationSec: 3, captionDisplayLanguage: "en-US",
    subtitleTrack: [{
      id: "line", start: 0, end: 2, text: "开始剪辑", translation: "既有译文",
      translations: { "en-US": { text: "Start editing" }, "es-ES": { text: "Empieza a editar" } },
    }],
  });
  const key = () => motionFrameSignature(timeline, 1, new Map());
  const english = key();
  timeline.subtitleTrack[0].translations!["es-ES"] = { text: "Ahora edita" };
  expect(key()).toBe(english);
  timeline.captionDisplayLanguage = "es-ES";
  expect(key()).not.toBe(english);
  timeline.showBilingualCaptions = false;
  const original = key();
  timeline.captionDisplayLanguage = "legacy";
  expect(key()).toBe(original);
});

test("only pinned still-image bytes can qualify a media frame for reuse", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  );
  const control = Buffer.concat([Buffer.alloc(4), Buffer.from("acTL"), Buffer.alloc(4)]);
  const animated = Buffer.concat([png.subarray(0, 8), control, png.subarray(8)]);
  const plainSrc = "/__motion/media/plain.png";
  const animatedSrc = "/__motion/media/animated.png";
  const fetchImage = vi.fn((src: string) => {
    const bytes = src === animatedSrc ? animated : png;
    return Promise.resolve(new Response(new Uint8Array(bytes), {
      headers: { "Content-Length": String(bytes.length) },
    }));
  });
  vi.stubGlobal("fetch", fetchImage);
  const original = TimelineSchema.parse({
    title: "照片",
    durationSec: 3,
    mediaTrack: [plainSrc, animatedSrc, "https://example.invalid/other.png"].map((src, i) => ({
      id: String(i), type: "image", src, start: i, end: i + 1,
    })),
  });
  const { timeline, digests } = await prepareRenderImages(original);
  const pinned = timeline.mediaTrack[0].src;
  try {
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(original.mediaTrack[0].src).toBe(plainSrc);
    expect(digests.get(pinned)).toMatch(/^[a-f0-9]{64}$/);
    expect(motionFrameSignature(timeline, 0, digests)).not.toBeNull();
    expect(motionFrameSignature(timeline, 1, digests)).toBeNull();
    expect(motionFrameSignature(timeline, 2, digests)).toBeNull();
  } finally {
    URL.revokeObjectURL(pinned);
  }
});

test("repeated use of the same still only shares frames with the same effective fit", () => {
  const timeline = TimelineSchema.parse({
    title: "Still fit fixture", durationSec: 4, aspectFitMode: "contain",
    mediaTrack: ["cover", "blur", undefined, "contain"].map((aspectFitMode, index) => ({
      id: String(index), type: "image", src: "blob:photo", start: index, end: index + 1, aspectFitMode,
    })),
  });
  const digests = new Map([["blob:photo", "same-image"]]);
  const keys = [0, 1, 2, 3].map((t) => motionFrameSignature(timeline, t, digests));
  expect(keys[0]).not.toBeNull();
  expect(new Set(keys).size).toBe(3);
  expect(keys[3]).toBe(keys[2]);
});

test("gallery frames depend on camera time and the displayed neighbor photo", () => {
  const timeline = TimelineSchema.parse({
    title: "照片画廊", durationSec: 3,
    mediaTrack: ["first", "second", "third"].map((src, start) => ({
      id: src, src, type: "image", start, end: start + 1, photoMotion: "gallery",
    })),
  });
  const digests = new Map(timeline.mediaTrack.map(({ src }) => [src, src]));
  const key = (time: number) => motionFrameSignature(timeline, time, digests);
  const first = key(0.2);
  expect(first).not.toBeNull();
  expect(first).not.toBe(key(0.6));
  digests.set("third", "updated");
  expect(first).toBe(key(0.2));
  digests.set("second", "updated");
  expect(first).not.toBe(key(0.2));
  digests.delete("second");
  expect(key(0.2)).toBeNull();
});

test("frame reuse follows actual motion code output and switches at its frame boundary", () => {
  vi.stubGlobal("CSS", { supports: () => true });
  const timeline = TimelineSchema.parse({
    title: "代码片头", durationSec: 3,
    canvasOverlays: [{
      id: "intro", type: "customCode", start: 0, end: 2,
      code: "return { x: t < 1 ? 20 : 70, text: params.text };",
    }],
  });
  const key = (t: number) => motionFrameSignature(timeline, t, new Map());
  const earlier = key(.25);
  const later = key(1.25);
  const plain = key(2.5);
  expect(earlier).not.toBeNull();
  expect(later).not.toBe(earlier);
  expect(key(.75)).toBe(earlier);
  timeline.canvasOverlays![0].code = "return { x: t < 1 ? 20 : 85 };";
  expect(key(.25)).toBe(earlier);
  expect(key(1.25)).not.toBe(later);
  expect(key(2.5)).toBe(plain);
  timeline.canvasOverlays![0].code = "return { x: Math.random() };";
  expect(key(.25)).toBeNull();
});

test("caption appearance changes invalidate only frames with visible captions", () => {
  const timeline = TimelineSchema.parse({
    title: "字幕样式",
    durationSec: 2,
    subtitleTrack: [{ id: "cue", start: 0, end: 1, text: "字幕" }],
  });
  const frames = (sample: typeof timeline) => [0.5, 1.5].map((time) =>
    motionFrameSignature(sample, time, new Map()));
  const baseline = frames(timeline);
  const styled = { ...timeline, captionStyle: { preset: "warm" as const, x: 42, y: 62 } };
  const changed = frames(styled);
  expect(changed[0]).not.toBe(baseline[0]);
  expect(changed[1]).toBe(baseline[1]);
  expect(frames({ ...styled, burnInSubtitles: false })).toEqual([baseline[1], baseline[1]]);
});

import { describe, expect, it } from "vitest";
import { TimelineSchema, validateTimeline } from "../src/motion/schema";
import {
  MOTION_TEMPLATES,
  createTemplateProject,
  inspectTemplateEmptySlots,
  instantiateStyleTemplate,
  instantiateTemplate,
  parseMotionBundle,
  prepareTalkingHeadDraft,
  previewTemplate,
  saveTimelineAsTemplate,
} from "../src/shared/motionTemplates";

function privateProject() {
  return TimelineSchema.parse({
    title: "Private production",
    width: 1920,
    height: 1080,
    durationSec: 45,
    theme: "editorial-light",
    terminology: ["private-glossary"],
    audioTracks: [
      {
        id: "private-voice",
        role: "voice",
        src: "/__motion/media/private-voice.wav",
        start: 0,
        end: 42,
      },
      {
        id: "private-music",
        role: "bgm",
        src: "/__motion/media/private-music.mp3",
        start: 0,
        end: 42,
      },
    ],
    mediaTrack: [
      {
        id: "tpl_tc_01",
        type: "video",
        src: "/__motion/media/private-video.mp4",
        start: 0,
        end: 42,
      },
    ],
    subtitleTrack: [
      { id: "private-subtitle", text: "private-caption", start: 40, end: 42 },
    ],
    motionTrack: [
      {
        id: "private-motion",
        component: "PipOverlay",
        label: "private-label",
        start: 0,
        end: 9,
        sfx: { name: "ding", src: "/__motion/media/private-ding.wav" },
        props: {
          title: "private-title",
          caption: "private-motion-caption",
          mediaSrc: "/__motion/media/private-picture.png",
          mediaType: "image",
          accentColor: "#abc123",
          fontFamily: "serif",
          animationSpeed: 1.8,
        },
      },
    ],
    canvasOverlays: [
      {
        id: "private-overlay",
        type: "image",
        imageSrc: "/__motion/media/private-overlay.png",
        label: "private-overlay-label",
        text: "private-overlay-content",
        start: 0,
        end: 41,
      },
      {
        id: "private-code",
        type: "customCode",
        code: 'return { text: "private-code-content" }',
        start: 0,
        end: 2,
      },
    ],
  });
}

describe("template gallery", () => {
  it("uses an episode's title and actual timed words when applying the talking-head template", () => {
    const first = TimelineSchema.parse({
      title: "海边灯塔", durationSec: 8,
      subtitleTrack: [{
        id: "line_1", text: "看灯塔亮起", start: 1, end: 3, highlightWords: ["灯塔"],
        words: [
          { text: "看", start: 1, end: 1.25 },
          { text: "灯塔", start: 1.5, end: 2 },
          { text: "亮起", start: 2, end: 3 },
        ],
      }],
    });
    const second = TimelineSchema.parse({ title: "城市夜游", durationSec: 2, subtitleTrack: [] });
    const applied = instantiateTemplate(first, "viral-talking-head", undefined, false);
    expect(applied.durationSec).toBe(8);
    expect(applied.subtitleTrack).toEqual(first.subtitleTrack);
    expect(applied.motionTrack).toEqual([
      expect.objectContaining({ end: 1.5, props: expect.objectContaining({ title: "海边灯塔", badge: "", subtitle: "" }) }),
      expect.objectContaining({ start: 1.5, end: 3, props: expect.objectContaining({ title: "灯塔" }),
        wordAnchor: { cueId: "line_1", phrase: "灯塔", offsetSec: 0, status: "word" } }),
    ]);
    expect(validateTimeline(applied).valid).toBe(true);
    const next = instantiateTemplate(second, "viral-talking-head", undefined, false);
    expect(next.durationSec).toBe(2);
    expect(next.subtitleTrack).toEqual([]);
    expect(next.motionTrack).toEqual([
      expect.objectContaining({ end: 2, props: expect.objectContaining({ title: "城市夜游" }) }),
    ]);
    expect(JSON.stringify(next)).not.toMatch(/海边灯塔|黄金开场|返工成本/);
  });

  it("plays a standalone template then preserves the project when applied", () => {
    const base = privateProject();
    const before = structuredClone(base);
    const demo = previewTemplate("tech-circuit-explainer", "预览主题");
    expect(demo.durationSec).toBe(16.5);
    expect(demo.motionTrack[0].props).toMatchObject({ title: "预览主题" });
    expect(demo.subtitleTrack.length).toBeGreaterThan(0);
    expect(demo.mediaTrack).toEqual([]);
    expect(demo.audioTracks).toEqual([]);
    expect(demo.canvasOverlays).toEqual([]);

    const applied = instantiateTemplate(
      base,
      "tech-circuit-explainer",
      "预览主题",
      true,
    );
    expect(applied.durationSec).toBe(45);
    expect(applied.title).toBe(base.title);
    expect(applied.width).toBe(1080);
    expect(applied.theme).toBe("midnight-cyan");
    expect(applied.mediaTrack).toEqual(before.mediaTrack);
    expect(applied.subtitleTrack).toEqual(before.subtitleTrack);
    expect(applied.audioTracks).toEqual(before.audioTracks);
    expect(applied.canvasOverlays).toEqual(before.canvasOverlays);
    expect(applied.motionTrack[0].id).not.toBe(applied.mediaTrack[0].id);
    expect(validateTimeline(applied)).toEqual({ valid: true, issues: [] });
    expect(base).toEqual(before);
  });

  it("binds catalog effects to each project without publishing demo content", () => {
    const sample = TimelineSchema.parse({
      title: "潮汐监测", durationSec: 16.5,
      mediaTrack: [{ id: "camera", type: "video", src: "/__motion/media/camera.mp4",
        start: 0, end: 16.5, sourceStart: 1.5 }],
      subtitleTrack: [
        { id: "setup", text: "探头放到水面", start: 3.5, end: 5 },
        { id: "verify", text: "核对采样值", start: 5.5, end: 8.5 },
        { id: "timing", text: "响应时间 2.75 秒", start: 9.5, end: 11 },
        { id: "ending", text: "记录来自潮汐站", start: 13.2, end: 15.5, highlightWords: ["潮汐站"] },
      ],
    });
    const tech = instantiateTemplate(sample, "tech-circuit-explainer", undefined, false);
    expect(tech.motionTrack).toEqual([
      expect.objectContaining({ component: "TitleHook", props: expect.objectContaining({ title: "潮汐监测", badge: "", subtitle: "" }) }),
      expect.objectContaining({ component: "TechFlowDiagram", props: expect.objectContaining({ headline: "潮汐监测", nodes: [
        expect.objectContaining({ title: "探头放到水面" }), expect.objectContaining({ title: "核对采样值" }),
      ] }) }),
      expect.objectContaining({ component: "DataCounter", props: expect.objectContaining({ metrics: [
        expect.objectContaining({ to: 2.75, unit: "秒", decimals: 2 }),
      ] }) }),
      expect.objectContaining({ component: "HighlightQuote", props: expect.objectContaining({ quote: "记录来自潮汐站", speaker: "" }) }),
    ]);
    const recording = instantiateTemplate(sample, "tutorial-pip-walkthrough", undefined, false);
    const picture = recording.motionTrack.find((clip) => clip.component === "PipOverlay");
    expect(picture?.props).toMatchObject({ mediaSrc: sample.mediaTrack[0].src, mediaType: "video", caption: "" });
    expect(picture?.props.mediaInSec).toBe((picture?.start ?? 0) + 1.5);
    const comparison = instantiateTemplate(sample, "pain-point-conversion", undefined, false);
    expect(comparison.motionTrack.find((clip) => clip.component === "SplitCompare")?.props).toMatchObject({
      before: { title: "探头放到水面", points: [] }, after: { title: "核对采样值", points: [] },
    });
    for (const result of [tech, recording, comparison]) {
      expect(validateTimeline(result).valid).toBe(true);
      expect(TimelineSchema.safeParse(result).success).toBe(true);
      expect(result.mediaTrack).toEqual(sample.mediaTrack);
      expect(result.subtitleTrack).toEqual(sample.subtitleTrack);
      expect(result.durationSec).toBe(sample.durationSec);
      expect(JSON.stringify(result.motionTrack)).not.toMatch(/AI WORKFLOW|TECH ARCHITECTURE|ClipForge|5\.5/);
    }
  });

  it("preserves the length of a short project and omits effects without source content", () => {
    const empty = TimelineSchema.parse({ title: "新工程", durationSec: 0.8 });
    for (const id of ["tech-circuit-explainer", "keynote-product-launch", "pain-point-conversion", "tutorial-pip-walkthrough", "photo-beat-story"]) {
      const applied = instantiateTemplate(empty, id);
      expect(applied.durationSec).toBe(0.8);
      expect(applied.subtitleTrack).toEqual([]);
      expect(applied.audioTracks).toEqual([]);
      expect(applied.motionTrack).toEqual([
        expect.objectContaining({ component: "TitleHook", props: expect.objectContaining({ title: "新工程" }) }),
      ]);
    }
  });

  it("leaves the subtitle lane empty and only adds optional music when allowed", () => {
    const base = privateProject();
    const voice = base.audioTracks[0];
    const baseNoBgm = { ...base, audioTracks: [voice], subtitleTrack: [] };
    const noMusic = instantiateTemplate(
      baseNoBgm,
      "tech-circuit-explainer",
      undefined,
      false,
    );
    expect(noMusic.subtitleTrack).toEqual([]);
    expect(noMusic.audioTracks).toEqual([voice]);
    const withMusic = instantiateTemplate(baseNoBgm, "tech-circuit-explainer");
    expect(withMusic.audioTracks).toEqual([
      voice,
      expect.objectContaining({ role: "bgm", end: 16.5 }),
    ]);

    const locked = {
      motion: false,
      media: false,
      audio: true,
      subtitle: false,
    };
    expect(
      instantiateTemplate(
        { ...baseNoBgm, lockedTracks: locked },
        "tech-circuit-explainer",
      ).audioTracks,
    ).toEqual([voice]);
    expect(() =>
      instantiateTemplate(
        { ...base, lockedTracks: { ...locked, motion: true } },
        "tech-circuit-explainer",
      ),
    ).toThrow("动效轨已锁定");
  });

  it("creates each catalog project with timed, editable slots and the source format", () => {
    for (const template of MOTION_TEMPLATES) {
      const demo = previewTemplate(template.id);
      const project = createTemplateProject(template, "新的一期");
      expect([project.width, project.height, project.fps, project.durationSec]).toEqual(
        [demo.width, demo.height, demo.fps, demo.durationSec],
      );
      expect(project.motionTrack.map(({ start, end, component }) => ({ start, end, component }))).toEqual(
        demo.motionTrack.map(({ start, end, component }) => ({ start, end, component })),
      );
      expect(project.motionTrack.find(({ component }) => component === "TitleHook")?.props).toMatchObject({ title: "新的一期" });
      expect(project.subtitleTrack).toEqual([]);
      expect(project.mediaTrack).toEqual([]);
      expect(project.audioTracks).toEqual([expect.objectContaining({ role: "bgm" })]);
      expect(validateTimeline(project).valid).toBe(true);
    }
  });

  it.each(["万", "萬"])("replaces stock talking-head slots with data keyed to 破%s", (digit) => {
    const preset = MOTION_TEMPLATES.find(({ id }) => id === "viral-talking-head")!;
    const draft = createTemplateProject(preset, "工程标题");
    const styled = {
      ...draft,
      motionTrack: draft.motionTrack.map((clip) => clip.component === "DataCounter"
        ? { ...clip, props: { ...clip.props, accentColor: "#30d158" } } : clip),
    };
    const prepared = prepareTalkingHeadDraft(styled);
    expect(prepared.timeline.motionTrack).toEqual([]);
    expect(prepared.music?.id).toBe("bgm_cyber-drift");
    expect(prepareTalkingHeadDraft({ ...styled, talkingHeadDraft: undefined }).slots).toHaveLength(4);
    const readied = TimelineSchema.parse({
      ...prepared.timeline, durationSec: 6,
      subtitleTrack: [{
        id: "cue-data", start: 1, end: 3, text: `模板下载量破${digit}。`,
        words: [
          { text: "模板下载量", start: 1.2, end: 1.6 },
          { text: "破", start: 1.8, end: 2.1 },
          { text: digit, start: 2.1, end: 2.4 },
        ],
      }],
    });
    const result = instantiateTemplate(readied, preset.id, undefined, false, prepared.slots);
    expect(result.motionTrack).toHaveLength(2);
    expect(result.motionTrack[1]).toMatchObject({
      component: "DataCounter", start: 1.8, wordAnchor: { phrase: `破${digit}`, status: "word" },
      props: { headline: "模板下载量", accentColor: "#30d158", metrics: [{ to: 10000, unit: "+", groupDigits: true, milestoneStamp: true }] },
    });
    const untimed = { ...readied, subtitleTrack: readied.subtitleTrack.map((cue) => ({ ...cue, words: undefined })) };
    expect(instantiateTemplate(untimed, preset.id, undefined, false, prepared.slots).motionTrack).toHaveLength(1);
  });

  it("anchors a talking-head card to a readable clause when ASR splits the words", () => {
    const draft = TimelineSchema.parse({
      title: "字幕校对", durationSec: 6,
      subtitleTrack: [{
        id: "spoken", text: "點開一句，能改開始和結束時間。", start: 1, end: 4,
        words: [
          { text: "點", start: 1, end: 1.2 },
          { text: "開", start: 1.2, end: 1.45 },
          { text: "一句", start: 1.45, end: 1.65 },
          { text: "能改", start: 1.9, end: 2.2 },
          { text: "開始", start: 2.2, end: 2.6 },
          { text: "和", start: 2.6, end: 2.8 },
          { text: "結束", start: 2.8, end: 3.3 },
          { text: "時間", start: 3.3, end: 4 },
        ],
      }],
    });
    const card = (project: typeof draft) =>
      instantiateTemplate(project, "viral-talking-head").motionTrack.find(({ component }) => component === "KeyPointCard");
    expect(card(draft)).toMatchObject({
      start: 1.9,
      props: { title: "能改開始和結束時間" },
      wordAnchor: { phrase: "能改開始和結束時間", status: "word", cueId: "spoken" },
    });
    expect(card({ ...draft, subtitleTrack: [{ ...draft.subtitleTrack[0], highlightWords: ["開始"] }] }))
      .toMatchObject({ start: 2.2, props: { title: "開始" }, wordAnchor: { phrase: "開始" } });
  });

  it("clears private content from new projects made from local style files", () => {
    const style = privateProject();
    const before = JSON.stringify(style);
    const project = createTemplateProject(style, "独立教学");
    expect(JSON.stringify(style)).toBe(before);
    expect(JSON.stringify(project)).not.toMatch(/private-|Private production|\/__motion\/media\//);
    expect(project.audioTracks).toEqual([]);
    expect(inspectTemplateEmptySlots(project).map(({ id }) => id)).toEqual(expect.arrayContaining([
      "slot_main_media", "slot_pip_tpl_slot_1", "slot_overlay_tpl_overlay_1", "slot_subtitles",
    ]));
  });

  it("saves only reusable style data and applies it without overwriting another project's tracks", () => {
    const base = privateProject();
    const style = saveTimelineAsTemplate(base, "科技色板", 3);
    const parsed = parseMotionBundle(style.bundleJson);
    expect(parsed.ok && parsed.kind).toBe("style");
    expect(style.bundleJson).not.toMatch(
      /private-|Private production|\/__motion\/media\//,
    );
    expect(parsed.timeline?.motionTrack[0].props).toMatchObject({
      accentColor: "#abc123",
      mediaType: "demo",
      mediaSrc: "",
    });
    expect(parsed.timeline?.canvasOverlays).toHaveLength(1);
    expect(parsed.timeline?.audioTracks).toEqual([]);

    if (!parsed.timeline) throw new Error(parsed.error);
    const anotherProject = { ...base, title: "第二期", durationSec: 60 };
    const applied = instantiateStyleTemplate(anotherProject, parsed.timeline);
    expect(applied.title).toBe("第二期");
    expect(applied.durationSec).toBe(60);
    expect(applied.subtitleTrack).toEqual(base.subtitleTrack);
    expect(applied.mediaTrack).toEqual(base.mediaTrack);
    expect(applied.audioTracks).toEqual(base.audioTracks);
    expect(applied.motionTrack[0].props).toMatchObject({
      title: "第二期", mediaType: "video", mediaSrc: base.mediaTrack[0].src,
      accentColor: "#abc123", fontFamily: "serif", animationSpeed: 1.8,
    });
    expect(applied.canvasOverlays).toHaveLength(3);
    expect(validateTimeline(applied)).toEqual({ valid: true, issues: [] });
  });
});

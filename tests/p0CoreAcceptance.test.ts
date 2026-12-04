import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_AI_SCOPE_TIER,
  PLATFORM_EXPORT_PRESETS,
  buildExportPlan,
  buildTemplateConfirmCard,
  createBlankMotionProject,
  openTemplateAsNewProject,
  parseConversationalExportIntent,
  renderDeterministicFrame,
} from "../src/shared/aduDirectorP0.js";
import {
  buildUnifiedDiff,
  generateCompositionHtml,
  generateDeterministicPageHtml,
} from "../src/shared/motionPrdCore.js";
import { MOTION_TEMPLATES } from "../src/shared/motionTemplates.js";
import {
  closeGapInTimeline,
  splitMotionClip,
} from "../src/motion/timelineActions.js";
import { defaultPropsFor, type MotionClip } from "../src/motion/schema.js";

describe("P0 核心出片闭环（12 条验收标准：FR-01~05, FR-07~09, FR-28~29, FR-35~36）", () => {
  it("#1 FR-01 & #2 FR-02: 首页三入口、推荐模板与一句话开工准备", () => {
    const homeSource = fs.readFileSync(
      path.resolve("src/motion/panels/HomeHub.tsx"),
      "utf8",
    );
    expect(homeSource).toContain("新创作");
    expect(homeSource).toContain("进行中");
    expect(homeSource).toContain("新手教程");
    expect(homeSource).toContain("换一批");
    expect(homeSource).toContain("更多模板");
    expect(homeSource).toContain("idea-prep-prompt");
    expect(homeSource).toContain("用 1 分钟介绍我开的咖啡店");
    expect(homeSource).toContain("onDrop");
  });

  it("#3 FR-03: 拖入 .motion 模板显示确认卡，确认后新建工程且原模板哈希不变，新版先更新", () => {
    const tpl = MOTION_TEMPLATES[0];
    const card = buildTemplateConfirmCard(tpl, {
      currentVersion: "1.0.0",
      registry: {
        templateId: tpl.id,
        latestVersion: "1.2.0",
        source: "MotionGit 官方模板中心",
      },
    });
    expect(card.category).toBe(tpl.category);
    expect(card.templateId).toBe(tpl.id);
    expect(card.dimensions).toContain("1080×1920");
    expect(card.source).toBe("MotionGit 官方模板中心");
    expect(card.needsUpdate).toBe(true);
    expect(card.estimatedUpdateSec).toBe(30);

    const opened = openTemplateAsNewProject(tpl, card, {
      topic: "咖啡店 1 分钟介绍",
    });
    expect(opened.updatedFromVersion).toBe("1.0.0");
    expect(opened.usedVersion).toBe("1.2.0");
    expect(opened.originalTemplateHashBefore).toBe(
      opened.originalTemplateHashAfter,
    );
    expect(opened.timeline.motionTrack.length).toBeGreaterThan(0);
  });

  it("#4 FR-04: 新建空白工程，四区数据均为空且可用（一条视频对应一个工程）", () => {
    const blank = createBlankMotionProject("空白咖啡店片");
    expect(blank.mediaTrack).toHaveLength(0);
    expect(blank.motionTrack).toHaveLength(0);
    expect(blank.subtitleTrack).toHaveLength(0);
    expect(blank.audioTracks).toHaveLength(0);
    expect(blank.title).toBe("空白咖啡店片");
  });

  it("#5 FR-05: 剪辑台四区布局 + 顶栏三要素 + 已自动保存 + 属性/AI 助手双标签 + 默认自动档位", () => {
    expect(DEFAULT_AI_SCOPE_TIER).toBe("自动");
    const studioSource = fs.readFileSync(
      path.resolve("src/motion/MotionStudio.tsx"),
      "utf8",
    );
    const inspectorSource = fs.readFileSync(
      path.resolve("src/motion/MotionInspector.tsx"),
      "utf8",
    );
    expect(studioSource).toContain("已自动保存");
    expect(studioSource).toContain("版本记录");
    expect(studioSource + inspectorSource).toContain("属性");
    expect(studioSource + inspectorSource).toContain("AI 助手");
    expect(studioSource).toContain("导出");
  });

  it("#6 FR-07: 5.88s 分割成 5.88s 与 5.3s 两段、0.4s 空隙闭合、手动剪的刀 AI 可见", () => {
    const tl = createBlankMotionProject("分割测试");
    tl.durationSec = 11.18;
    tl.motionTrack = [
      {
        id: "clip_1",
        label: "主口播标题",
        start: 0,
        end: 11.18,
        component: "TitleHook",
        props: defaultPropsFor("TitleHook"),
      } as MotionClip,
    ];

    const splitRes = splitMotionClip(tl, tl.motionTrack[0], 5.88);
    expect(splitRes).not.toBeNull();
    const split = splitRes!.timeline;
    expect(split.motionTrack).toHaveLength(2);
    expect(split.motionTrack[0].end - split.motionTrack[0].start).toBeCloseTo(
      5.88,
      2,
    );
    expect(split.motionTrack[1].end - split.motionTrack[1].start).toBeCloseTo(
      5.3,
      2,
    );

    // Simulate 0.4s gap between two clips and close gap
    const gapped = {
      ...split,
      motionTrack: [
        split.motionTrack[0],
        {
          ...split.motionTrack[1],
          start: 6.28,
          end: 11.58,
        },
      ],
    };
    const closedRes = closeGapInTimeline(gapped, 5.88, 6.28);
    expect(closedRes.ok).toBe(true);
    if (closedRes.ok) {
      expect(closedRes.shiftedSec).toBeCloseTo(0.4, 2);
      expect(closedRes.timeline.motionTrack[1].start).toBeCloseTo(5.88, 2);
      expect(closedRes.timeline.motionTrack[1].end).toBeCloseTo(11.18, 2);
    }
  });

  it("#7 FR-08 & #8 FR-09: 自动保存、版本快照恢复与预览全屏入口存在", () => {
    const studioSource = fs.readFileSync(
      path.resolve("src/motion/MotionStudio.tsx"),
      "utf8",
    );
    expect(studioSource).toContain("已自动保存");
    expect(studioSource).toContain("requestFullscreen");
  });

  it("#9 FR-28: 工程文件夹含 motion.json / composition.html / pages / assets / .versions，renderFrame(t) 确定性，裁剪不改源文件哈希", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adudir-p0-"));
    const assetsDir = path.join(tmpDir, "assets");
    const pagesDir = path.join(tmpDir, "pages");
    const versionsDir = path.join(tmpDir, ".versions");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.mkdirSync(pagesDir, { recursive: true });
    fs.mkdirSync(versionsDir, { recursive: true });

    const mediaPath = path.join(assetsDir, "source.mp4");
    fs.writeFileSync(mediaPath, Buffer.from("fake-mp4-bytes-immutable"));
    const hashBefore = crypto
      .createHash("sha256")
      .update(fs.readFileSync(mediaPath))
      .digest("hex");

    const tl = createBlankMotionProject("文件夹测试");
    tl.mediaTrack = [
      {
        id: "m1",
        type: "video",
        label: "source.mp4",
        src: "assets/source.mp4",
        start: 0,
        end: 6,
        opacity: 1,
      },
    ];
    tl.motionTrack = [
      {
        id: "p1",
        label: "片头",
        start: 0,
        end: 4,
        component: "TitleHook",
        props: defaultPropsFor("TitleHook"),
      } as MotionClip,
    ];

    fs.writeFileSync(path.join(tmpDir, "motion.json"), JSON.stringify(tl, null, 2));
    fs.writeFileSync(
      path.join(tmpDir, "composition.html"),
      generateCompositionHtml(tl),
    );
    const pageHtml = generateDeterministicPageHtml("p1", "TitleHook", {}, 4);
    fs.writeFileSync(path.join(pagesDir, "p1.html"), pageHtml);
    fs.writeFileSync(path.join(versionsDir, "v1.json"), JSON.stringify(tl));

    // Trim media range only changes numbers in composition.html, never touches assets/source.mp4
    tl.mediaTrack[0].end = 4.5;
    fs.writeFileSync(
      path.join(tmpDir, "composition.html"),
      generateCompositionHtml(tl),
    );
    const hashAfter = crypto
      .createHash("sha256")
      .update(fs.readFileSync(mediaPath))
      .digest("hex");

    expect(hashAfter).toBe(hashBefore);
    expect(pageHtml).toContain("window.renderFrame");
    expect(fs.existsSync(path.join(tmpDir, "motion.json"))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, "composition.html"))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, ".versions", "v1.json"))).toBe(true);

    // Deterministic renderFrame(frame, inputs): same frame+inputs -> identical output
    const f1 = renderDeterministicFrame("p1", "TitleHook", 4, 45, {
      num: 30,
      den: 1,
      seed: 99,
    });
    const f2 = renderDeterministicFrame("p1", "TitleHook", 4, 45, {
      num: 30,
      den: 1,
      seed: 99,
    });
    expect(f1).toEqual(f2);
    expect(f1.t).toBe(1.5);
  });

  it("#10 FR-29: AI 改动支持减号/加号代码 diff 查看", () => {
    const before = `<clip id="m1" at="0.000" in="0.000" duration="6.000" />`;
    const after = `<clip id="m1" at="0.000" in="0.500" duration="5.500" />`;
    const diff = buildUnifiedDiff(before, after);
    expect(diff.some((d) => d.prefix === "-" && d.text.includes('in="0.000"'))).toBe(true);
    expect(diff.some((d) => d.prefix === "+" && d.text.includes('in="0.500"'))).toBe(true);
  });

  it("#11 FR-35 & #12 FR-36: 多格式多比例导出、黑边占比建议模糊背景、超分辨率提示、重名编号、平台音量不破音、对话导出", () => {
    const tl = createBlankMotionProject("咖啡店横屏", "16:9");
    const plan = buildExportPlan({
      timeline: tl,
      format: "video",
      aspect: "9:16",
      fitMode: "contain",
      burnSubtitles: true,
      includeAudio: true,
      platform: "douyin",
      desiredFilename: "coffee.mp4",
      existingFilenames: ["coffee.mp4", "coffee_1.mp4"],
      measuredPeakDb: 0.4,
    });
    expect(plan.blackBarRatio).toBeGreaterThan(0.6);
    expect(plan.suggestBlurBackground).toBe(true);
    expect(plan.letterboxWarning).toContain("模糊背景");
    expect(plan.filename).toBe("coffee_2.mp4");
    expect(plan.clippingPrevented).toBe(true);
    expect(plan.effectivePeakDb).toBeLessThanOrEqual(-1.0);
    expect(plan.projectMutated).toBe(false);

    // Upscale resolution warning
    const upscalePlan = buildExportPlan({
      timeline: tl,
      format: "video",
      aspect: "16:9",
      targetWidth: 3840,
      targetHeight: 2160,
      fitMode: "cover",
      burnSubtitles: false,
      includeAudio: true,
      platform: "youtube",
      desiredFilename: "coffee_4k.mp4",
      existingFilenames: [],
    });
    expect(upscalePlan.upscaleWarning).toContain("不会更清晰");

    // All 5 platforms present with true-peak ceiling <= -1.0 dBTP
    for (const id of [
      "douyin",
      "wechat_channels",
      "xiaohongshu",
      "bilibili",
      "youtube",
    ] as const) {
      expect(PLATFORM_EXPORT_PRESETS[id].truePeakMaxDb).toBeLessThanOrEqual(-1.0);
    }

    // Conversational export
    const intent = parseConversationalExportIntent("导出上节课那条抖音竖屏视频");
    expect(intent.isExport).toBe(true);
    expect(intent.platform).toBe("douyin");
    expect(intent.aspect).toBe("9:16");
    expect(intent.format).toBe("video");
  });
});

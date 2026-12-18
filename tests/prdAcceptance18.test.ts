import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultPropsFor, type MotionTimeline } from "../src/motion/schema";
import { planDirectorPrompt } from "../src/shared/directorAgents";
import { applyMepBatch, undoSingleMepOp } from "../src/shared/mepProtocol";
import {
  analyzeUnifiedLoudness,
  buildUnifiedDiff,
  evaluateExportWarnings,
  generateCompositionHtml,
  generateDeterministicPageHtml,
  insertIntroAndShiftCues,
  resolveUniqueExportName,
  sanitizeAssistantBackup,
} from "../src/shared/motionPrdCore";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";

function makeTimeline(): MotionTimeline {
  return {
    version: "1.0",
    title: "ClipForge PRD 验收工程",
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: 12,
    theme: "apple-pro-dark",
    aspectFitMode: "contain",
    audioTracks: [
      {
        id: "aud_vo",
        src: "/media/vo.wav",
        label: "主口播",
        role: "voice",
        start: 0,
        end: 12,
        volume: 1,
        lufsTarget: -16,
      },
      {
        id: "aud_bgm",
        src: "/__motion/bgm/tech-pulse?duration=12",
        label: "科技脉动 BGM",
        role: "bgm",
        start: 0,
        end: 12,
        volume: 0.35,
        lufsTarget: -16,
      },
    ],
    mediaTrack: [
      {
        id: "med_1",
        type: "video",
        src: "/media/talk.mp4",
        label: "口播原片",
        start: 0,
        end: 12,
        opacity: 1,
      },
    ],
    subtitleTrack: [
      { id: "sub_1", start: 0, end: 3.5, text: "大家好，欢迎来到ClipForge" },
      { id: "sub_2", start: 4.5, end: 8.0, text: "模板下载量已经破万" },
    ],
    motionTrack: [
      {
        id: "shot_01",
        label: "爆款开场",
        start: 0,
        end: 4,
        component: "TitleHook",
        props: defaultPropsFor("TitleHook") as any,
      },
      {
        id: "shot_02",
        label: "核心卡片",
        start: 4,
        end: 8,
        component: "KeyPointCard",
        props: defaultPropsFor("KeyPointCard") as any,
      },
      {
        id: "shot_03",
        label: "金句收尾",
        start: 8,
        end: 12,
        component: "HighlightQuote",
        props: defaultPropsFor("HighlightQuote") as any,
      },
    ],
  };
}

describe("ClipForge PRD 18 Acceptance Criteria Verification", () => {
  it("#3 FR-11 & #4 FR-12: plan-first preview does not mutate timeline; single-op undo reverts only target op", () => {
    const tl = makeTimeline();
    const beforeStr = JSON.stringify(tl);
    const planned = planDirectorPrompt({
      timeline: tl,
      revision: 1,
      agentRole: "editor",
      prompt: "切换午夜青主题并把 BGM 音量调低",
    });
    expect(planned.batch).not.toBeNull();
    expect(planned.preview?.ok).toBe(true);
    // Original timeline must remain untouched before user confirms
    expect(JSON.stringify(tl)).toBe(beforeStr);

    // Apply batch and verify single-op undo leaves other ops intact
    const applied = applyMepBatch(tl, 1, planned.batch!);
    expect(applied.receipt).toBeDefined();
    expect(applied.preview.nextTimeline?.theme).toBe("midnight-cyan");
    const undone = undoSingleMepOp(
      applied.preview.nextTimeline!,
      applied.preview.nextRevision,
      [applied.receipt!],
      applied.receipt!.id,
      0,
    );
    expect(undone.ok).toBe(true);
    expect(undone.timeline?.theme).toBe("apple-pro-dark");
  });

  it("#7 FR-13: vague complaint without timepoint prompts user for timecode & expectation", () => {
    const res = planDirectorPrompt({
      timeline: makeTimeline(),
      revision: 1,
      agentRole: "editor",
      prompt: "感觉不太对",
    });
    expect(res.batch).toBeNull();
    expect(res.needsClarification).toBe(true);
    expect(res.reply).toContain("时间点");
  });

  it("#8 FR-16: workspace preference memory ('按我的偏好来改') applies saved styling", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "director-preferences-"));
    try {
      const service = new MotionWorkspaceService(root, undefined);
      const timeline = { ...makeTimeline(), stylePreferences: { accentColor: "#64d2ff" } };
      const result = await service.handleDirectorChat({ timeline, prompt: "按我的偏好来改" });
      expect(result).toMatchObject({
        ok: true, source: "local-planner", summary: expect.stringContaining("工程偏好"),
        preview: { nextTimeline: {
          motionTrack: [expect.objectContaining({ props: expect.objectContaining({ accentColor: "#64d2ff" }) }),
            expect.any(Object), expect.any(Object)],
          mediaTrack: timeline.mediaTrack,
        } },
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("#10 FR-20: unified loudness analyzer outputs per-track dB suggestions", () => {
    const suggestions = analyzeUnifiedLoudness(makeTimeline(), -16);
    expect(suggestions).toHaveLength(2);
    expect(suggestions.find((s) => s.role === "voice")).toBeDefined();
    expect(suggestions.find((s) => s.role === "bgm")).toBeDefined();
  });

  it("#11 FR-28 & #17 NFR-08: writes readable motion.json, composition.html, deterministic pages/*.html without altering source asset hash", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adudir-fr28-"));
    const sourceFile = path.join(tmp, "source_raw.mp4");
    fs.writeFileSync(sourceFile, "IMMUTABLE_RAW_VIDEO_BYTES_123456");
    const hashBefore = crypto
      .createHash("sha256")
      .update(fs.readFileSync(sourceFile))
      .digest("hex");

    const svc = new MotionWorkspaceService(tmp, path.join(tmp, "seed.json"));
    const tl = makeTimeline();
    tl.mediaTrack[0].src = sourceFile;
    await svc.writeTimeline(tl, "FR-28 测试写入");

    expect(fs.existsSync(path.join(svc.baseDir, "motion.json"))).toBe(true);
    const compHtml = fs.readFileSync(
      path.join(svc.baseDir, "composition.html"),
      "utf8",
    );
    expect(compHtml).toContain("<composition");
    expect(compHtml).toContain('readonly="true"');

    const pageHtml = fs.readFileSync(
      path.join(svc.baseDir, "pages", "shot_01.html"),
      "utf8",
    );
    expect(pageHtml).toContain("window.frame = function frame(t)");

    // Source file hash must remain bit-for-bit identical
    const hashAfter = crypto
      .createHash("sha256")
      .update(fs.readFileSync(sourceFile))
      .digest("hex");
    expect(hashAfter).toBe(hashBefore);

    // NFR-08: deterministic page HTML is identical on repeated generation
    const p1 = generateDeterministicPageHtml("shot_01", "TitleHook", { a: 1 }, 4);
    const p2 = generateDeterministicPageHtml("shot_01", "TitleHook", { a: 1 }, 4);
    expect(p1).toBe(p2);
  });

  it("#12 FR-29: unified diff marks before lines with '-' and after lines with '+'", () => {
    const tlA = makeTimeline();
    const tlB = { ...makeTimeline(), theme: "midnight-cyan" as const };
    const diff = buildUnifiedDiff(
      generateCompositionHtml(tlA),
      generateCompositionHtml(tlB),
    );
    const removed = diff.filter((l) => l.prefix === "-");
    const added = diff.filter((l) => l.prefix === "+");
    expect(removed.some((l) => l.text.includes("apple-pro-dark"))).toBe(true);
    expect(added.some((l) => l.text.includes("midnight-cyan"))).toBe(true);
  });

  it("#13 FR-30: inserting 4s intro shifts 3s cue point to 7s and keeps motion aligned", () => {
    const tl = makeTimeline();
    const cues = [{ id: "cue_1", name: "破万", word: "破万", atSec: 3.0 }];
    const intro = {
      id: "shot_intro",
      label: "4秒片头",
      start: 0,
      end: 4,
      component: "TitleHook" as const,
      props: defaultPropsFor("TitleHook") as any,
    };
    const shifted = insertIntroAndShiftCues(tl, cues, 4, intro);
    expect(shifted.cues[0].atSec).toBe(7);
    expect(shifted.timeline.motionTrack[1].start).toBe(4);
    expect(shifted.timeline.subtitleTrack[0].start).toBe(4);
  });

  it("#14 FR-31: assistant config backup strips all API keys/tokens/secrets", () => {
    const clean = sanitizeAssistantBackup({
      mcpServers: {
        adudir: {
          command: "node",
          apiKey: "sk-live-secret-123",
          authToken: "tok-999",
          nested: { password: "pw", safeField: "ok" },
        },
      },
    });
    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain("sk-live-secret-123");
    expect(serialized).not.toContain("tok-999");
    expect(serialized).not.toContain("pw");
    expect(serialized).toContain("safeField");
  });

  it("#15 FR-33: pre-export self-check with '先别改' only outputs diagnostic report without mutating", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "director-read-only-qc-"));
    try {
      const service = new MotionWorkspaceService(root, undefined);
      const timeline = await service.readTimeline();
      const result = await service.handleDirectorChat({ timeline: makeTimeline(), prompt: "出片前帮我把整条片子查一遍，先别改" });
      expect(result).toMatchObject({ ok: true, noOp: true, batch: null, summary: expect.stringContaining("出片自查") });
      expect((await service.readTimeline()).tag).toBe(timeline.tag);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("#16 FR-35: export warns on 16:9->9:16 letterbox ratio, upscale resolution, and auto-numbers duplicate filenames", () => {
    const warn = evaluateExportWarnings({
      projectWidth: 1920,
      projectHeight: 1080,
      targetWidth: 1080,
      targetHeight: 1920,
      fitMode: "contain",
    });
    expect(warn.blackBarRatio).toBeGreaterThan(0.6);
    expect(warn.suggestBlurBackground).toBe(true);
    expect(warn.letterboxWarning).toContain("模糊背景");

    const up = evaluateExportWarnings({
      projectWidth: 1920,
      projectHeight: 1080,
      targetWidth: 3840,
      targetHeight: 2160,
      fitMode: "cover",
    });
    expect(up.upscaleWarning).toContain("不会更清晰");

    const unique = resolveUniqueExportName(
      "video.mp4",
      new Set(["video.mp4", "video_1.mp4"]),
    );
    expect(unique).toBe("video_2.mp4");
  });
});

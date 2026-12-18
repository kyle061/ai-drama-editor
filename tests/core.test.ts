import { describe, it, expect } from "vitest";
import { createProjectData } from "../src/core/content.js";
import { applyCommands } from "../src/core/edit.js";
import {
  buildEditPlan,
  parseLocalInstruction,
  planFromAiOperations,
} from "../src/core/planner.js";
import { clipDurationMs } from "../src/core/time.js";
import {
  cueRange,
  ensureTranslations,
  toAss,
  toSrt,
} from "../src/core/subtitles.js";
import type { Project } from "../src/core/types.js";
function fixture(): Project {
  const p = createProjectData({
    name: "字幕联动",
    mode: "edit",
    aspect: "9:16",
    directory: "/tmp/test",
    now: "2026-11-17",
  });
  p.assets.push({
    id: "a",
    kind: "video",
    path: "/tmp/a.mp4",
    name: "a.mp4",
    durationMs: 10000,
    hasAudio: true,
    status: "ready",
    origin: "import",
    analysisStatus: "none",
    fingerprint: { size: 1, mtimeMs: 0 },
  });
  p.clips.push({
    id: "c",
    assetId: "a",
    track: "video",
    timelineInMs: 0,
    sourceInMs: 1000,
    sourceOutMs: 9000,
    locked: false,
    mustKeep: false,
    volume: 1,
    cropX: 0.5,
    cropY: 0.5,
    audioStatus: "native",
  });
  p.cues.push({
    id: "s",
    groupId: "g",
    clipId: "c",
    language: "zh",
    role: "source",
    text: "保留这句对白",
    offsetInClipMs: 2000,
    durationMs: 3000,
    origin: "manual",
    manualProof: true,
    stale: false,
    uncertain: false,
    quality: "source",
  });
  return p;
}
const input = {
  goal: "紧凑剪辑",
  targetDurationMs: 4000,
  languages: ["en"],
  budgetLimit: null,
};
describe("时间线与字幕", () => {
  it("按素材时间分割，跨边界字幕拆分并保留人工校对", () => {
    const original = fixture();
    const p = applyCommands(original, [
      { type: "split", clipId: "c", atSourceMs: 4000, rightId: "r" },
    ]).project;
    expect(p.clips.find((c) => c.id === "r")?.timelineInMs).toBe(3000);
    expect(p.cues).toHaveLength(2);
    expect(p.cues.every((c) => c.manualProof)).toBe(true);
    expect(p.cues.map((c) => cueRange(c, p.clips))).toEqual([
      { inMs: 2000, outMs: 3000 },
      { inMs: 3000, outMs: 5000 },
    ]);
    expect(original.clips).toHaveLength(1);
  });
  it("扩展片段头部后字幕仍指向同一素材位置", () => {
    const p = applyCommands(fixture(), [
      { type: "trim", clipId: "c", sourceInMs: 0 },
    ]).project;
    expect(p.cues[0].offsetInClipMs).toBe(3000);
  });
  it("锁定后续片段，拒绝波纹移动且保持原工程完整", () => {
    const p = fixture();
    p.clips.push({
      ...p.clips[0],
      id: "locked",
      timelineInMs: 8000,
      sourceInMs: 0,
      sourceOutMs: 1000,
      locked: true,
    });
    expect(() =>
      applyCommands(p, [{ type: "trim", clipId: "c", sourceOutMs: 5000 }]),
    ).toThrow(/锁定/);
    expect(p.clips[0].sourceOutMs).toBe(9000);
  });
  it("原文修改只把已有译文标为待更新，翻译保留人工结果", () => {
    const p = fixture();
    ensureTranslations(p, "en", () => "Keep this line");
    p.cues[1].manualProof = true;
    const n = applyCommands(p, [
      { type: "updateCue", cueId: "s", text: "新的对白", manualProof: true },
    ]).project;
    expect(n.cues[1].stale).toBe(true);
    ensureTranslations(n, "en", () => "overwritten");
    expect(n.cues[1].text).toBe("Keep this line");
    expect(toSrt(n)).toContain("00:00:02,000 --> 00:00:05,000");
  });
  it("非法数值被拒绝", () =>
    expect(() =>
      applyCommands(fixture(), [
        { type: "setVolume", clipId: "c", volume: NaN },
      ]),
    ).toThrow());
});
describe("规则规划与执行命令", () => {
  it("仅裁去达到目标所需的尾部，不会删除整段", () => {
    const p = fixture();
    const plan = buildEditPlan(p, input);
    const next = applyCommands(
      p,
      plan.steps.flatMap((s) => s.commands),
    ).project;
    expect(next.clips).toHaveLength(1);
    expect(next.clips[0].sourceOutMs - next.clips[0].sourceInMs).toBe(4000);
  });
  it("中间停顿先分割再删除，源时间命令在偏移片段上正确", () => {
    const p = fixture();
    p.analysis = {
      updatedAt: "",
      method: "test",
      limitation: "",
      language: "zh",
      uncertain: true,
      utterances: [],
      shots: [],
      beats: [
        {
          id: "b",
          kind: "pause",
          assetId: "a",
          sourceInMs: 4000,
          sourceOutMs: 5000,
          confidence: 1,
        },
      ],
    };
    const plan = buildEditPlan(p, { ...input, targetDurationMs: 10000 });
    const n = applyCommands(
      p,
      plan.steps.flatMap((s) => s.commands),
    ).project;
    expect(
      n.clips
        .sort((a, b) => a.timelineInMs - b.timelineInMs)
        .map((c) => [c.sourceInMs, c.sourceOutMs, c.timelineInMs]),
    ).toEqual([
      [1000, 4000, 0],
      [5000, 9000, 3000],
    ]);
  });
  it("完整静音区间会删除片段，不生成零时长裁切", () => {
    const p = fixture();
    p.analysis = {
      updatedAt: "",
      method: "test",
      limitation: "",
      language: "zh",
      uncertain: true,
      utterances: [],
      shots: [],
      beats: [
        {
          id: "b",
          kind: "pause",
          assetId: "a",
          sourceInMs: 1000,
          sourceOutMs: 9000,
          confidence: 1,
        },
      ],
    };
    const plan = buildEditPlan(p, input);
    expect(
      applyCommands(
        p,
        plan.steps.flatMap((s) => s.commands),
      ).project.clips,
    ).toHaveLength(0);
  });
  it("时长与必留冲突会显示阻塞", () => {
    const p = fixture();
    p.clips[0].mustKeep = true;
    const plan = buildEditPlan(p, input);
    expect(plan.conflict?.code).toBe("duration_must_keep");
  });
  it("变速、滤镜、淡出、拖动重排与清理空隙正确工作", () => {
    const p = fixture();
    p.clips.push({
      ...p.clips[0],
      id: "c2",
      timelineInMs: 10000,
      sourceInMs: 0,
      sourceOutMs: 2000,
    });
    // Close gap first
    let next = applyCommands(p, [{ type: "closeGaps", track: "video" }]).project;
    expect(next.clips.find((c) => c.id === "c2")?.timelineInMs).toBe(8000);
    // Speed 2x halves duration (8000 -> 4000) and shifts c2 to 4000, scales cue
    next = applyCommands(next, [{ type: "setSpeed", clipId: "c", speed: 2 }]).project;
    expect(clipDurationMs(next.clips.find((c) => c.id === "c")!)).toBe(4000);
    expect(next.clips.find((c) => c.id === "c2")?.timelineInMs).toBe(4000);
    expect(next.cues[0].offsetInClipMs).toBe(1000);
    expect(next.cues[0].durationMs).toBe(1500);
    // Moving c2 into middle of c cleanly snaps to boundary without throwing overlap error
    next = applyCommands(next, [{ type: "move", clipId: "c2", timelineInMs: 500 }]).project;
    expect(next.clips.find((c) => c.id === "c2")?.timelineInMs).toBe(0);
    expect(next.clips.find((c) => c.id === "c")?.timelineInMs).toBe(2000);
    // Filter + flash transition + fade out
    next = applyCommands(next, [
      { type: "setFilter", clipId: "c", filter: { preset: "cinema" } },
      { type: "setTransition", clipId: "c", transition: { type: "flash", durationMs: 250 } },
      { type: "setTransitionOut", clipId: "c", transition: { type: "fade", durationMs: 400 } },
    ]).project;
    const c = next.clips.find((x) => x.id === "c")!;
    expect(c.filter?.preset).toBe("cinema");
    expect(c.transitionIn?.type).toBe("flash");
    expect(c.transitionOut?.durationMs).toBe(400);
    expect(toAss(next, 1080, 1920, "bilingual")).toContain("保留这句对白");
  });
  it("爆款预告策略将高能镜头前置为闪白钩子并压低BGM", () => {
    const p = fixture();
    p.assets.push({
      id: "bgm",
      kind: "audio",
      path: "/tmp/bgm.mp3",
      name: "bgm.mp3",
      durationMs: 10000,
      hasAudio: true,
      status: "ready",
      origin: "import",
      analysisStatus: "none",
    });
    p.clips.push({
      id: "bgm_clip",
      assetId: "bgm",
      track: "audio",
      timelineInMs: 0,
      sourceInMs: 0,
      sourceOutMs: 10000,
      locked: false,
      mustKeep: false,
      volume: 0.6,
      cropX: 0.5,
      cropY: 0.5,
      audioStatus: "native",
    });
    p.analysis = {
      updatedAt: "",
      method: "test",
      limitation: "",
      language: "zh",
      uncertain: false,
      utterances: [
        {
          id: "u1",
          assetId: "a",
          sourceInMs: 5500,
          sourceOutMs: 8500,
          text: "凭什么！真相到底是什么？",
          language: "zh",
          confidence: 1,
          uncertain: false,
          mixed: false,
        },
      ],
      shots: [
        { id: "s1", assetId: "a", sourceInMs: 1000, sourceOutMs: 4500, label: "镜头 1", energy: 0.3 },
        { id: "s2", assetId: "a", sourceInMs: 4500, sourceOutMs: 9000, label: "镜头 2", energy: 0.92 },
      ],
      beats: [
        { id: "b1", kind: "conflict", assetId: "a", sourceInMs: 5500, sourceOutMs: 8500, confidence: 0.9, energy: 0.92 },
      ],
    };
    const plan = buildEditPlan(p, {
      ...input,
      goal: "剪成爆款预告，突出冲突钩子",
      targetDurationMs: 6000,
      strategy: "trailer",
    });
    const next = applyCommands(
      p,
      plan.steps.flatMap((s) => s.commands),
    ).project;
    const vids = next.clips
      .filter((c) => c.track === "video")
      .sort((a, b) => a.timelineInMs - b.timelineInMs);
    expect(vids.length).toBeGreaterThanOrEqual(2);
    expect(vids[0].sourceInMs).toBe(4500);
    expect(vids[0].transitionIn?.type).toBe("flash");
    expect(next.clips.find((c) => c.id === "bgm_clip")?.volume).toBe(0.22);
  });
  it("AI 导演高级操作（重组、变速、滤镜、保留真实剪辑原因）与本地自然语言指令", () => {
    const p = fixture();
    const aiPlan = planFromAiOperations(
      p,
      [
        {
          action: "assemble_segments",
          purpose: "高潮开场 + 铺垫收尾",
          segments: [
            {
              assetId: "a",
              sourceInMs: 5000,
              sourceOutMs: 7000,
              speed: 1,
              transitionIn: { type: "flash", durationMs: 250 },
              filter: "suspense",
              purpose: "悬疑开场钩子",
            },
            {
              assetId: "a",
              sourceInMs: 1000,
              sourceOutMs: 4000,
              speed: 1.5,
              purpose: "快节奏交代背景",
            },
          ],
        },
      ],
      input,
    );
    const assembled = applyCommands(
      p,
      aiPlan.steps.flatMap((s) => s.commands),
    ).project;
    expect(assembled.clips).toHaveLength(2);
    expect(assembled.clips[0].filter?.preset).toBe("suspense");
    expect(clipDurationMs(assembled.clips[1])).toBe(2000);
    // Local NL command parser
    const parsed = parseLocalInstruction(
      p,
      "整体1.25倍速，切换电影质感滤镜，加0.4秒淡入淡出",
    );
    expect(parsed?.operations.map((o) => o.action)).toEqual([
      "set_speed",
      "set_filter",
      "set_transition",
    ]);
  });
});

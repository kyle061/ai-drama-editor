import { describe, it, expect } from "vitest";
import { createProjectData } from "../src/core/content.js";
import { applyCommands } from "../src/core/edit.js";
import { buildEditPlan } from "../src/core/planner.js";
import { cueRange, ensureTranslations, toSrt } from "../src/core/subtitles.js";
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
});

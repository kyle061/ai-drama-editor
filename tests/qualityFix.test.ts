import { describe, expect, it } from "vitest";
import { applyCommands } from "../src/core/edit.js";
import {
  analyzeQuality,
  buildQualityFixCommands,
} from "../src/core/quality.js";
import {
  buildEditPlan,
  planFromAiOperations,
} from "../src/core/planner.js";
import { createProjectData } from "../src/core/content.js";
import type { Project } from "../src/core/types.js";

function projectFixture(): Project {
  const project = createProjectData({
    name: "自动修复",
    mode: "edit",
    aspect: "16:9",
    directory: "/tmp/quality-fix",
    now: "2026-12-21",
  });
  project.assets.push({
    id: "asset-a",
    kind: "video",
    path: "/tmp/a.mp4",
    origin: "import",
    name: "a.mp4",
    durationMs: 10000,
    hasAudio: true,
    status: "ready",
    analysisStatus: "none",
  });
  project.clips.push({
    id: "clip-a",
    assetId: "asset-a",
    track: "video",
    timelineInMs: 0,
    sourceInMs: 0,
    sourceOutMs: 3000,
    locked: false,
    mustKeep: false,
    volume: 1,
    cropX: 0.5,
    cropY: 0.5,
    audioStatus: "native",
  });
  return project;
}

describe("quality auto-fix commands", () => {
  it("closes gaps and clamps subtitles through undoable commands", () => {
    const project = projectFixture();
    project.clips.push(
      {
        ...project.clips[0],
        id: "clip-b",
        timelineInMs: 4000,
        sourceInMs: 3000,
        sourceOutMs: 5000,
      },
      {
        ...project.clips[0],
        id: "clip-c",
        timelineInMs: 8000,
        sourceInMs: 5000,
        sourceOutMs: 7000,
      },
    );
    project.cues.push({
      id: "cue-bad",
      groupId: "g",
      language: "zh",
      role: "source",
      text: "边界字幕",
      clipId: "clip-a",
      offsetInClipMs: 2900,
      durationMs: 500,
      manualProof: false,
      stale: false,
      uncertain: false,
      origin: "manual",
      quality: "source",
    });
    const original = structuredClone(project);
    const before = analyzeQuality(project);
    expect(before.issues.filter((item) => item.rule === "timeline-gap")).toHaveLength(2);
    expect(before.issues.some((item) => item.rule === "subtitle-out-of-bounds")).toBe(true);

    const fix = buildQualityFixCommands(project);
    expect(fix.commands.map((command) => command.type)).toEqual([
      "updateCue",
      "closeGaps",
    ]);
    const updated = applyCommands(project, fix.commands).project;
    const after = analyzeQuality(updated);
    expect(after.issues.some((item) => item.rule === "timeline-gap")).toBe(false);
    expect(after.issues.some((item) => item.rule === "subtitle-out-of-bounds")).toBe(false);
    expect(project).toEqual(original);
  });

  it("splits long Chinese text into two readable cues in bounds", () => {
    const project = projectFixture();
    project.cues.push({
      id: "cue-long",
      groupId: "group-long",
      language: "zh",
      role: "source",
      text: "这是一条三十二个字的中文字幕内容需要被拆成两段显示",
      clipId: "clip-a",
      offsetInClipMs: 400,
      durationMs: 1200,
      manualProof: true,
      stale: false,
      uncertain: false,
      origin: "manual",
      quality: "source",
    });
    const issue = analyzeQuality(project).issues.find(
      (item) => item.id === "subtitle-too-long:cue-long",
    );
    expect(issue?.fixable).toBe(true);
    const fix = buildQualityFixCommands(project, [issue!.id]);
    const updated = applyCommands(project, fix.commands).project;
    const cues = updated.cues.filter((cue) => cue.groupId === "group-long");
    expect(cues).toHaveLength(2);
    expect(cues.every((cue) => cue.text.length <= 18)).toBe(true);
    expect(cues.every((cue) => cue.durationMs >= 40)).toBe(true);
    expect(analyzeQuality(updated).issues.some((item) => item.rule === "subtitle-too-long")).toBe(false);
  });

  it("skips protected clips and preserves them in every AI strategy", () => {
    for (const strategy of ["tight", "trailer", "highlight", "dialogue"] as const) {
      const project = projectFixture();
      project.clips[0].locked = strategy === "tight" || strategy === "trailer";
      project.clips[0].mustKeep = strategy === "highlight" || strategy === "dialogue";
      project.clips.push({
        ...project.clips[0],
        id: "clip-flexible",
        timelineInMs: 3000,
        sourceInMs: 3000,
        sourceOutMs: 5000,
        locked: false,
        mustKeep: false,
      });
      const protectedBefore = structuredClone(project.clips[0]);
      const plan = buildEditPlan(project, {
        goal: "自动剪辑",
        targetDurationMs: 1000,
        languages: ["zh"],
        budgetLimit: null,
        strategy,
      });
      const updated = applyCommands(
        project,
        plan.steps.flatMap((step) => step.commands),
      ).project;
      expect(updated.clips.find((clip) => clip.id === protectedBefore.id)).toMatchObject({
        id: protectedBefore.id,
        sourceInMs: protectedBefore.sourceInMs,
        sourceOutMs: protectedBefore.sourceOutMs,
        locked: protectedBefore.locked,
        mustKeep: protectedBefore.mustKeep,
      });
    }
  });

  it("does not replace a track when an AI assembly includes protected video", () => {
    const project = projectFixture();
    project.clips[0].locked = true;
    const plan = planFromAiOperations(
      project,
      [
        {
          action: "assemble_segments",
          segments: [{ assetId: "asset-a", sourceInMs: 100, sourceOutMs: 900 }],
        },
      ],
      {
        goal: "重组",
        targetDurationMs: 1000,
        languages: [],
        budgetLimit: null,
      },
    );
    expect(plan.steps.flatMap((step) => step.commands)).toEqual([]);
    expect(plan.steps.some((step) => step.purpose.includes("锁定或必保"))).toBe(true);
  });

  it("keeps compound asset and subtitle fixes as one safe batch", () => {
    const missingAssetProject = projectFixture();
    missingAssetProject.assets[0].status = "missing";
    missingAssetProject.cues.push({
      id: "cue-broken-asset",
      groupId: "broken",
      language: "zh",
      role: "source",
      text: "这是一条失效素材上的超长字幕需要一起清理",
      clipId: "clip-a",
      offsetInClipMs: 2900,
      durationMs: 500,
      manualProof: false,
      stale: false,
      uncertain: false,
      origin: "manual",
      quality: "source",
    });
    const missingBatch = buildQualityFixCommands(missingAssetProject);
    expect(
      missingBatch.commands.some(
        (command) =>
          ("cueId" in command && command.cueId === "cue-broken-asset") ||
          (command.type === "addCue" && command.cue.id === "cue-broken-asset:2"),
      ),
    ).toBe(false);
    expect(() => applyCommands(missingAssetProject, missingBatch.commands)).not.toThrow();

    const compoundCueProject = projectFixture();
    compoundCueProject.cues.push({
      id: "cue-compound",
      groupId: "compound",
      language: "zh",
      role: "source",
      text: "这是一条同时超出边界和可读长度的字幕内容",
      clipId: "clip-a",
      offsetInClipMs: 2900,
      durationMs: 500,
      manualProof: false,
      stale: false,
      uncertain: false,
      origin: "manual",
      quality: "source",
    });
    const compoundBatch = buildQualityFixCommands(compoundCueProject);
    expect(() => applyCommands(compoundCueProject, compoundBatch.commands)).not.toThrow();
  });
});

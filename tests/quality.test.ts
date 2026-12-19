import { describe, expect, it } from "vitest";
import { createProjectData } from "../src/core/content.js";
import { buildEditPlan } from "../src/core/planner.js";
import { analyzeQuality } from "../src/core/quality.js";
import { AppError } from "../src/core/errors.js";
import { Engine } from "../src/server/engine.js";
import type { Store } from "../src/server/store.js";
import type { ModelGateway } from "../src/server/ai.js";
import type { Project } from "../src/core/types.js";

function fixture(): Project {
  const project = createProjectData({
    name: "质量检查",
    mode: "edit",
    aspect: "16:9",
    directory: "/tmp/quality",
    now: "2026-12-19",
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
    sourceOutMs: 5000,
    locked: false,
    mustKeep: false,
    volume: 1,
    cropX: 0.5,
    cropY: 0.5,
    audioStatus: "native",
  });
  return project;
}

describe("project quality rules", () => {
  it("blocks an empty timeline with a stable error", () => {
    const report = analyzeQuality(fixture());
    expect(report.canConfirm).toBe(true);
    const empty = fixture();
    empty.clips = [];
    const next = analyzeQuality(empty);
    expect(next.canConfirm).toBe(false);
    expect(next.issues.find((item) => item.id === "timeline:no-video")?.severity).toBe("error");
  });

  it("finds unavailable assets, overlap, gaps, and subtitle overflow", () => {
    const project = fixture();
    project.assets[0].status = "missing";
    project.clips.push({
      ...project.clips[0],
      id: "clip-b",
      timelineInMs: 4500,
      sourceInMs: 5000,
      sourceOutMs: 7000,
    });
    project.clips.push({
      ...project.clips[0],
      id: "clip-c",
      timelineInMs: 8000,
      sourceInMs: 7000,
      sourceOutMs: 9000,
    });
    project.cues.push({
      id: "cue-overflow",
      groupId: "group",
      clipId: "clip-a",
      language: "zh",
      role: "source",
      text: "这是一条明显超过可读范围的字幕文本内容",
      offsetInClipMs: 1000,
      durationMs: 1000,
      manualProof: false,
      stale: false,
      uncertain: false,
      origin: "manual",
      quality: "source",
    });
    const report = analyzeQuality(project);
    expect(report.issues.some((item) => item.id === "asset-unavailable:clip-a:missing")).toBe(true);
    expect(report.issues.some((item) => item.rule === "timeline-overlap")).toBe(true);
    expect(report.issues.some((item) => item.rule === "timeline-gap")).toBe(true);
    expect(report.issues.some((item) => item.id === "subtitle-too-long:cue-overflow")).toBe(true);
    expect(report.canConfirm).toBe(false);
  });
});

describe("planner quality and evidence", () => {
  it("attaches quality report and evidence without changing edit commands", () => {
    const project = fixture();
    project.analysis = {
      updatedAt: project.updatedAt,
      method: "test",
      limitation: "sampled",
      language: "zh",
      uncertain: false,
      utterances: [
        {
          id: "utterance-a",
          assetId: "asset-a",
          sourceInMs: 500,
          sourceOutMs: 1500,
          text: "保留这句",
          language: "zh",
          confidence: 0.95,
          uncertain: false,
          mixed: false,
        },
      ],
      shots: [],
      beats: [],
    };
    const plan = buildEditPlan(project, {
      goal: "紧凑剪辑",
      targetDurationMs: 3000,
      languages: ["en"],
      budgetLimit: null,
    });
    expect(plan.quality?.canConfirm).toBe(true);
    expect(plan.steps.some((step) => step.evidence?.length)).toBe(true);
    expect(plan.steps.every((step) => step.evidenceSummary)).toBe(true);
  });

  it("uses the running maximum end for nested overlaps", () => {
    const project = fixture();
    project.clips[0].sourceOutMs = 10000;
    project.clips.push(
      { ...project.clips[0], id: "clip-b", timelineInMs: 1000, sourceInMs: 0, sourceOutMs: 1000 },
      { ...project.clips[0], id: "clip-c", timelineInMs: 3000, sourceInMs: 0, sourceOutMs: 1000 },
    );
    const report = analyzeQuality(project);
    const overlaps = report.issues.filter((item) => item.rule === "timeline-overlap");
    expect(overlaps.map((item) => item.relatedIds)).toEqual(
      expect.arrayContaining([
        ["clip-a", "clip-b"],
        ["clip-a", "clip-c"],
      ]),
    );
    expect(report.issues.some((item) => item.rule === "timeline-gap" && item.relatedIds.includes("clip-b"))).toBe(false);
  });

  it("reports subtitle bounds and missing clip references", () => {
    const project = fixture();
    project.cues.push(
      {
        id: "cue-out", groupId: "g", clipId: "clip-a", language: "zh", role: "source",
        text: "超界", offsetInClipMs: 4500, durationMs: 1000, manualProof: false,
        stale: false, uncertain: false, origin: "manual", quality: "source",
      },
      {
        id: "cue-missing", groupId: "g", clipId: "missing", language: "zh", role: "source",
        text: "失效", offsetInClipMs: 0, durationMs: 500, manualProof: false,
        stale: false, uncertain: false, origin: "manual", quality: "source",
      },
    );
    const report = analyzeQuality(project);
    const out = report.issues.find((item) => item.id === "subtitle-out-of-bounds:cue-out");
    const missing = report.issues.find((item) => item.id === "subtitle-missing-clip:cue-missing");
    expect(out?.severity).toBe("error");
    expect(out?.relatedIds).toEqual(expect.arrayContaining(["cue-out", "clip-a"]));
    expect(missing?.severity).toBe("error");
    expect(missing?.relatedIds).toContain("cue-missing");
  });

  it("marks uncertain analysis and evidence fallback for manual review", () => {
    const project = fixture();
    project.analysis = {
      updatedAt: project.updatedAt,
      method: "test",
      limitation: "uncertain",
      language: "zh",
      uncertain: true,
      utterances: [],
      shots: [],
      beats: [],
    };
    const report = analyzeQuality(project);
    expect(report.issues.find((item) => item.id === "analysis:uncertain")?.severity).toBe("warning");
    const plan = buildEditPlan(project, {
      goal: "紧凑剪辑",
      targetDurationMs: 3000,
      languages: ["en"],
      budgetLimit: null,
    });
    expect(plan.steps.some((step) => step.evidenceSummary === "需要人工确认")).toBe(true);
    const withoutAnalysis = buildEditPlan(fixture(), {
      goal: "无分析依据",
      targetDurationMs: 3000,
      languages: [],
      budgetLimit: null,
    });
    expect(withoutAnalysis.steps.some((step) => step.evidenceSummary === "需要人工确认")).toBe(true);
  });

  it("refreshes edit quality at confirmation and keeps legacy plans compatible", async () => {
    const store = { save: async () => {}, settings: {} } as unknown as Store;
    const engine = new Engine(store, {} as ModelGateway);
    const warningProject = fixture();
    warningProject.analysis = {
      updatedAt: warningProject.updatedAt,
      method: "test",
      limitation: "uncertain",
      language: "zh",
      uncertain: true,
      utterances: [],
      shots: [],
      beats: [],
    };
    const warningPlan = buildEditPlan(warningProject, {
      goal: "保留",
      targetDurationMs: 1000,
      languages: [],
      budgetLimit: null,
    });
    warningPlan.steps = [];
    warningPlan.quality = undefined;
    warningProject.plans.push(warningPlan);
    warningProject.activePlanId = warningPlan.id;
    await expect(engine.start(warningProject)).resolves.toBe(warningProject);

    const errorProject = fixture();
    errorProject.clips = [];
    const errorPlan = structuredClone(warningPlan);
    errorPlan.id = "error-plan";
    errorPlan.goal = "空时间线";
    errorPlan.steps = [];
    errorPlan.quality = undefined;
    errorProject.plans.push(errorPlan);
    errorProject.activePlanId = errorPlan.id;
    await expect(engine.start(errorProject)).rejects.toMatchObject({ code: "quality" });
    expect(() => {
      throw new AppError("quality", "质量错误");
    }).toThrow(AppError);
  });
});

import { describe, expect, it } from "vitest";
import { activeWorkflowStep, WORKFLOW_STEPS } from "../src/ui/WorkflowStepper";
import {
  beatTimelinePositions,
  cycleTransition,
  findAdjacentBeat,
} from "../src/ui/Timeline";
import { deriveAiEngineLog } from "../src/ui/AiEngineLogPanel";
import type { Project } from "../src/core/types";

describe("P1 guided workbench", () => {
  it("maps the five guided steps to the primary tools", () => {
    expect(WORKFLOW_STEPS.map((step) => step.target)).toEqual([
      "trends",
      "editor",
      "captions",
      "music",
      "tasks",
    ]);
    expect(activeWorkflowStep("editor")).toBe("edit");
    expect(activeWorkflowStep("editor", "captions")).toBe("captions");
    expect(activeWorkflowStep("editor", "music")).toBe("music");
    expect(activeWorkflowStep("tasks")).toBe("export");
  });

  it("persists project drafts without mixing project ids", async () => {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => values.get(key) || null,
          setItem: (key: string, value: string) => values.set(key, value),
        },
      },
    });
    const state = await import("../src/ui/editorState");
    state.persistEditorDrafts({
      conversationDrafts: { projectA: "A draft" },
      productionDrafts: {
        projectB: { ...state.emptyProductionDraft, article: "B article" },
      },
    });
    expect(state.loadEditorDrafts()).toEqual({
      conversationDrafts: { projectA: "A draft" },
      productionDrafts: {
        projectB: { ...state.emptyProductionDraft, article: "B article" },
      },
    });
    expect(state.loadEditorDrafts().conversationDrafts.projectB).toBeUndefined();
  });

  it("finds adjacent analyzed beats in timeline time", () => {
    const clips = [
      {
        assetId: "asset",
        timelineInMs: 2000,
        sourceInMs: 1000,
        sourceOutMs: 5000,
        speed: 1,
      },
    ];
    const beats = [
      { sourceInMs: 1200, assetId: "asset" },
      { sourceInMs: 2200, assetId: "asset" },
    ];
    expect(findAdjacentBeat(beats, 2500, "previous", clips)).toBe(2200);
    expect(findAdjacentBeat(beats, 2500, "next", clips)).toBe(3200);
    expect(findAdjacentBeat([100, 200, 300], 200, "previous")).toBe(100);

    const fastClip = { ...clips[0], timelineInMs: 4000, speed: 2 };
    expect(
      beatTimelinePositions([{ sourceInMs: 1200, assetId: "asset" }], [fastClip]),
    ).toEqual([4100]);
    expect(
      beatTimelinePositions([{ sourceInMs: 5200, assetId: "asset" }], clips),
    ).toEqual([]);
    expect(
      beatTimelinePositions([{ sourceInMs: 0, assetId: "asset" }], [
        { ...clips[0], timelineInMs: 0, sourceInMs: 0 },
      ]),
    ).toEqual([0]);
  });

  it("cycles transition badges through none, fade, and flash", () => {
    expect(cycleTransition("none")).toBe("fade");
    expect(cycleTransition("fade")).toBe("flash");
    expect(cycleTransition("flash")).toBe("none");
    expect(cycleTransition(null)).toBe("fade");
    expect(cycleTransition(undefined)).toBe("fade");
  });

  it("derives engine logs only from project receipts and execution state", () => {
    const project = {
      updatedAt: "2026-12-21T10:00:00.000Z",
      plans: [
        {
          id: "plan-1",
          createdAt: "2026-12-21T09:00:00.000Z",
          summary: "保留对白",
          invalidated: false,
          steps: [],
          quality: {
            canConfirm: true,
            summary: "校验通过",
          },
        },
      ],
      history: [
        {
          id: "history-1",
          at: "2026-12-21T09:30:00.000Z",
          label: "剪辑已保存",
          impact: "1 个片段",
          operations: [],
        },
      ],
      jobs: [],
      saveError: undefined,
    } as unknown as Project;
    const entries = deriveAiEngineLog({ project });
    expect(entries.map((entry) => entry.message)).toEqual([
      "已生成剪辑方案",
      "方案校验完成",
      "剪辑已保存",
    ]);
    expect(deriveAiEngineLog({ project: { ...project, plans: [], history: [] } }).length).toBe(0);
  });
});


import { expect, it } from "vitest";
import { StepApprovalGate } from "../src/ui/stepApproval";
import {
  speechFailure,
  withoutSubtitlesRequest,
} from "../src/ui/conversationRecovery";

it("never approves before the full five seconds and consumes a version once", () => {
  let now = 0;
  const gate = new StepApprovalGate(() => now);
  expect(gate.arm("preview:1", 5)).toBe(true);
  now = 4999;
  expect(gate.consume("preview:1")).toBe(false);
  now = 5000;
  expect(gate.consume("preview:2")).toBe(false);
  expect(gate.consume("preview:1")).toBe(true);
  expect(gate.consume("preview:1")).toBe(false);
  expect(gate.consume("")).toBe(false);
});
it("veto/background stop invalidates the old deadline, and resume gets a full new wait", () => {
  let now = 0;
  const gate = new StepApprovalGate(() => now);
  gate.arm("v1", 5);
  now = 4900;
  gate.stop();
  now = 10000;
  expect(gate.consume("v1")).toBe(false);
  gate.arm("v2", 8);
  now = 17999;
  expect(gate.consume("v2")).toBe(false);
  now = 18000;
  expect(gate.consume("v2")).toBe(true);
});
it("changing a wait cannot fire the old version, and invalid waits fail closed", () => {
  let now = 0;
  const gate = new StepApprovalGate(() => now);
  gate.arm("v1", 1);
  now = 900;
  gate.arm("v2", 10);
  now = 1001;
  expect(gate.consume("v1")).toBe(false);
  expect(gate.remaining("v2")).toBe(9899);
  for (const seconds of [0, -1, NaN, Infinity, 61, 1.5]) {
    expect(gate.arm("bad", seconds)).toBe(false);
    now += 100000;
    expect(gate.consume("bad")).toBe(false);
  }
});
const task = {
  id: "failed-asr",
  state: "paused" as const,
  projectId: "project",
  input: {
    projectId: "project",
    projectSha256: "old-baseline",
    projectRevision: 1,
    editor: {
      conversation: true,
      inspectFrames: true,
      providerId: "old-text",
      providerModel: "old-text-model",
      transcription: { providerId: "old-asr", providerModel: "old-asr-model" },
      input: {
        autoCut: true,
        subtitles: true,
        goal: "去掉重复内容",
        durationMs: 20000,
        language: "zh",
      },
    },
  },
  steps: [{ nodeId: "asr_0", requiresRetry: true }],
};
it("explicit skip creates a fresh text-only task, preserving failed ASR and existing goals", () => {
  const before = JSON.stringify(task);
  const request = withoutSubtitlesRequest(
    task,
    { providerId: "current", model: "current-model" },
    "explicit-new",
    true,
  );
  expect(request).toMatchObject({
    projectId: "project",
    requestId: "explicit-new",
    parentTaskId: "failed-asr",
    providerId: "current",
    providerModel: "current-model",
    inspectFrames: true,
    input: { goal: "去掉重复内容", subtitles: false, durationMs: 20000 },
  });
  expect(request).not.toHaveProperty("transcription");
  expect(request).not.toHaveProperty("projectSha256");
  expect(JSON.stringify(task)).toBe(before);
  expect(
    withoutSubtitlesRequest(
      task,
      { providerId: "p", model: "m" },
      "no-frames",
      false,
    ).inspectFrames,
  ).toBe(false);
});
it("does not offer skip for a succeeded or non-ASR paused message", () => {
  expect(speechFailure({ ...task, state: "succeeded" })).toBe(false);
  expect(() =>
    withoutSubtitlesRequest(
      { ...task, steps: [{ nodeId: "plan", requiresRetry: true }] },
      { providerId: "p", model: "m" },
      "bad",
      true,
    ),
  ).toThrow();
});

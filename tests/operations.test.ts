import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Store } from "../src/server/store.js";
import { ModelGateway } from "../src/server/ai.js";
import { Engine, newClip } from "../src/server/engine.js";
import { OperationService } from "../src/server/operations.js";
import { startBackend } from "../src/server/backend.js";
import { contentSnapshot, restoreContent } from "../src/core/content.js";
import { cueRange } from "../src/core/subtitles.js";
import { toEdl, type OperationPreview } from "../src/core/edl.js";
import type { OperationExecution } from "../src/core/operationExecution.js";
import type { Project } from "../src/core/types.js";
import * as previewFrames from "../src/server/previewFrame.js";
import {
  needsOperationReview,
  resolveOperationResult,
} from "../src/ui/operationFlow.js";
import { OperationExecutionPanel } from "../src/ui/OperationExecutionPanel.js";
import { timelineReceiptMotion } from "../src/ui/timelineReceiptMotion.js";
let root: string,
  store: Store,
  gateway: ModelGateway,
  engine: Engine,
  operations: OperationService,
  p: Project;
let backend: Awaited<ReturnType<typeof startBackend>>;
const readSaved = () =>
  fs.readFile(path.join(p.directory, "project.json"), "utf8");
function renderExecution(preview: OperationPreview, view: OperationExecution) {
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(OperationExecutionPanel, {
      preview,
      initialView: view,
      busy: false,
      saveError: "",
      onProgress: noop,
      onCommit: noop,
      onDiscard: noop,
      onLocate: noop,
      options: { automatic: false, seconds: 5 },
      onOptions: noop,
      onRevise: async () => {},
      detailsHost: null,
    }),
  );
}
const split = {
  commands: [{ type: "split", clipId: "clip", atMs: 1500, rightId: "right" }],
  label: "分割片段",
};
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "auto-studio-operations-"));
  store = new Store(root);
  await store.init();
  gateway = new ModelGateway(store);
  engine = new Engine(store, gateway);
  backend = await startBackend(root);
  engine.importer = backend.prepareImport;
  operations = new OperationService(store, engine);
  p = await store.create("操作协议测试", "edit", "16:9");
  // Synthetic timeline fixture only; actual media probing/export lives in integration.test.ts.
  const asset = {
    id: "asset",
    name: "fixture.mp4",
    path: path.join(root, "fixture.mp4"),
    kind: "video" as const,
    durationMs: 3000,
    hasAudio: true,
    status: "ready" as const,
    origin: "import" as const,
    analysisStatus: "none" as const,
    fingerprint: { size: 1, mtimeMs: 0 },
  };
  p.assets.push(asset);
  p.clips.push({ ...newClip(p, asset), id: "clip" });
  p.cues.push({
    id: "cue",
    groupId: "group",
    clipId: "clip",
    language: "zh",
    role: "source",
    text: "测试字幕",
    offsetInClipMs: 500,
    durationMs: 2000,
    origin: "manual",
    manualProof: true,
    stale: false,
    uncertain: false,
    quality: "source",
  });
  await store.save(p);
});
afterEach(async () => {
  await operations.dispose();
  engine.shutdown();
  backend.stop();
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});
describe("EDL 与原子操作预览", () => {
  async function executionPreview(
    ops: object[] = [
      { op: "cut", clip: "clip", at: 1.5 },
      { op: "set", clip: "clip-cut1", field: "volume", value: 0.4 },
    ],
  ) {
    await operations.dispose();
    engine.commandExecutor = backend.applyCommands;
    engine.batchExecutor = backend.batchPrepare;
    operations = new OperationService(
      store,
      engine,
      undefined,
      undefined,
      backend.execution,
    );
    const context = (await backend.batchContext(p)) as { base: string };
    return operations.prepare(p, "batch-edit", {
      base: context.base,
      ops,
    });
  }
  it("发现原预览、运行/暂停/完成暂存均只读，保留原ID、真实进度和独立工程边界", async () => {
    const preview = await executionPreview();
    const baseline = await readSaved();
    const start = vi.spyOn(backend.execution, "start");
    const advance = vi.spyOn(backend.execution, "control");
    const model = vi.spyOn(gateway, "chat");
    const other = await store.create("其他工程", "edit", "16:9");
    expect(await operations.pendingOperation(other)).toBeNull();
    const discovered = await operations.pendingOperation(p);
    expect(discovered?.preview).toEqual(preview);
    expect(discovered?.execution).toBeUndefined();
    discovered!.preview.label = "客户端副本不能修改权威";
    expect((await operations.pendingOperation(p))?.preview.label).toBe(
      preview.label,
    );
    expect(start).not.toHaveBeenCalled();
    let state = await operations.executionControl(p, preview.id, "start");
    const waiting = renderExecution(preview, state);
    expect(waiting).toContain('aria-label="当前执行步骤"');
    expect(waiting).toContain(
      `data-execution-target="${preview.operations[0].operationId}"`,
    );
    expect(waiting).toContain("切割片段");
    expect(waiting).toContain("00:00:01.500");
    expect(waiting).not.toContain('aria-label="真实执行效果"');
    expect(state.last).toBeUndefined();
    state = await operations.executionControl(
      p,
      preview.id,
      "advance",
      state.version,
    );
    const splitReceipt = state.last;
    expect(splitReceipt?.operationId).toBe(preview.operations[0].operationId);
    expect(splitReceipt?.before.clips).toHaveLength(1);
    expect(splitReceipt?.after.clips).toHaveLength(2);
    expect(
      timelineReceiptMotion(splitReceipt!, { id: p.id, ...state.timeline })
        .clips,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "clip",
          kind: "resize",
          before: expect.objectContaining({ inMs: 0, outMs: 3000 }),
          after: expect.objectContaining({ inMs: 0, outMs: 1500 }),
        }),
        expect.objectContaining({
          id: "clip-cut1",
          kind: "split",
          after: expect.objectContaining({ inMs: 1500, outMs: 3000 }),
        }),
      ]),
    );
    const next = renderExecution(preview, state);
    expect(next).toContain('aria-label="当前执行步骤"');
    expect(next).toContain("调整音量");
    expect(next).toContain('aria-label="真实执行效果"');
    expect(next).toContain("切割片段");
    expect(next).toContain(
      `data-execution-result="${splitReceipt!.operationId}"`,
    );
    expect(next).not.toContain('data-animated="true"');
    for (let i = 0; i < 2; i++) {
      const recovered = await operations.pendingOperation(p);
      expect(recovered?.execution).toEqual(state);
      expect(recovered?.preview.id).toBe(preview.id);
    }
    state = await operations.executionControl(
      p,
      preview.id,
      "pause",
      state.version,
    );
    expect(state.last).toEqual(splitReceipt);
    expect(renderExecution(preview, state)).toContain("执行已暂停");
    expect((await operations.pendingOperation(p))?.execution).toEqual(state);
    state = await operations.executionControl(
      p,
      preview.id,
      "resume",
      state.version,
    );
    expect(state.last).toEqual(splitReceipt);
    state = await operations.executionControl(
      p,
      preview.id,
      "advance",
      state.version,
    );
    expect(state.state).toBe("ready");
    expect(state.last?.operationId).toBe(preview.operations[1].operationId);
    expect(
      timelineReceiptMotion(state.last!, { id: p.id, ...state.timeline }).clips,
    ).toEqual([
      expect.objectContaining({
        id: "clip-cut1",
        kind: "update",
        before: expect.objectContaining({ inMs: 1500, outMs: 3000 }),
        after: expect.objectContaining({ inMs: 1500, outMs: 3000 }),
      }),
    ]);
    const ready = renderExecution(preview, state);
    expect(ready).not.toContain('aria-label="当前执行步骤"');
    expect(ready).toContain('aria-label="真实执行效果"');
    expect(ready).toContain("调整音量");
    expect((await operations.pendingOperation(p))?.execution).toEqual(state);
    expect(await readSaved()).toBe(baseline);
    expect(store.get(p.id).history).toHaveLength(0);
    expect(start).toHaveBeenCalledTimes(1);
    expect(advance).toHaveBeenCalledTimes(4);
    expect(model).not.toHaveBeenCalled();
    const saved = await operations.confirm(p, preview.id);
    expect(saved.clips).toHaveLength(2);
    expect(saved.history).toHaveLength(1);
    expect(await operations.pendingOperation(saved)).toBeNull();
  });
  it("删除与波纹补位用真实回执的位置，随片字幕同步，跨工程回执不产生轨道动画", async () => {
    const preview = await executionPreview([
      { op: "cut", clip: "clip", at: 1.5 },
      { op: "remove", clip: "clip", ripple: true },
    ]);
    const started = await operations.executionControl(p, preview.id, "start");
    const split = await operations.executionControl(
      p,
      preview.id,
      "advance",
      started.version,
    );
    const removed = await operations.executionControl(
      p,
      preview.id,
      "advance",
      split.version,
    );
    expect(removed.last?.operationType).toBe("delete");
    const staged = { id: p.id, ...removed.timeline };
    const receipt = removed.last!;
    const motion = timelineReceiptMotion(receipt, staged);
    expect(motion.clips).toEqual([
      expect.objectContaining({
        id: "clip",
        kind: "remove",
        before: expect.objectContaining({ inMs: 0, outMs: 1500 }),
      }),
      expect.objectContaining({
        id: "clip-cut1",
        kind: "move",
        before: expect.objectContaining({ inMs: 1500, outMs: 3000 }),
        after: expect.objectContaining({ inMs: 0, outMs: 1500 }),
      }),
    ]);
    expect(motion.clips[0].after).toBeUndefined();
    expect(motion.cues).toEqual([
      expect.objectContaining({ id: "cue", kind: "remove" }),
      expect.objectContaining({
        kind: "move",
        before: expect.objectContaining({ inMs: 1500, outMs: 2500 }),
        after: expect.objectContaining({ inMs: 0, outMs: 1000 }),
      }),
    ]);
    expect(timelineReceiptMotion(receipt, { ...staged, id: "other" })).toEqual({
      clips: [],
      cues: [],
    });
  });
  it("失效基线提供明确放弃入口，显式放弃只清理暂存；重新预览原本就会替换旧批次", async () => {
    const preview = await executionPreview();
    await operations.executionControl(p, preview.id, "start");
    p.mutationGeneration++;
    await store.save(p);
    const baseline = await readSaved();
    const stale = await operations.pendingOperation(p);
    expect(stale?.preview.id).toBe(preview.id);
    expect(stale?.conflict).toMatch(/工程已变化/);
    expect(stale?.execution).toBeUndefined();
    await operations.discard(p.id, preview.id);
    expect(await operations.pendingOperation(p)).toBeNull();
    expect(await readSaved()).toBe(baseline);
    const first = await executionPreview();
    await operations.executionControl(p, first.id, "start");
    const next = await operations.prepare(p, "edit", split);
    expect((await operations.pendingOperation(p))?.preview.id).toBe(next.id);
    await expect(backend.execution.view(first.id, p.id)).rejects.toThrow();
    expect(await readSaved()).toBe(baseline);
  });
  it("Go暂存丢失不会重建或重放，仍可明确放弃后继续正常编辑", async () => {
    const preview = await executionPreview();
    await operations.executionControl(p, preview.id, "start");
    await backend.execution.discard(preview.id, p.id);
    const start = vi.spyOn(backend.execution, "start");
    const missing = await operations.pendingOperation(p);
    expect(missing?.executionError).toMatch(/不会重放/);
    expect(missing?.execution).toBeUndefined();
    expect(start).not.toHaveBeenCalled();
    await operations.discard(p.id, preview.id);
    expect(await operations.pendingOperation(p)).toBeNull();
    expect(store.get(p.id).history).toHaveLength(0);
  });
  it("过期批次发现返回空且清理；完整服务重建不恢复或重放临时执行", async () => {
    await operations.dispose();
    operations = new OperationService(store, engine, 1);
    await operations.prepare(p, "edit", split);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await operations.pendingOperation(p)).toBeNull();
    const preview = await executionPreview();
    await operations.executionControl(p, preview.id, "start");
    await operations.dispose();
    operations = new OperationService(
      store,
      engine,
      undefined,
      undefined,
      backend.execution,
    );
    expect(await operations.pendingOperation(p)).toBeNull();
    await expect(backend.execution.view(preview.id, p.id)).rejects.toThrow();
  });
  it("保存中发现提供忙碌状态，拒绝放弃；保存完成后不暴露旧批次", async () => {
    const preview = await operations.prepare(p, "edit", split);
    const original = store.save.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(store, "save").mockImplementation(async (next) => {
      await gate;
      await original(next);
    });
    const saving = operations.confirm(p, preview.id);
    try {
      expect((await operations.pendingOperation(p))?.committing).toBe(true);
      await expect(operations.discard(p.id, preview.id)).rejects.toThrow(
        /正在保存/,
      );
    } finally {
      release();
    }
    const saved = await saving;
    expect(await operations.pendingOperation(saved)).toBeNull();
  });
  it("较大旧历史超出逐项传输范围时仍可按原协议整体确认", async () => {
    p.history.push({
      id: "explicit-large-history-fixture",
      at: new Date().toISOString(),
      label: "x".repeat(1100000),
      impact: "明确的传输容量夹具",
    });
    await store.save(p);
    const preview = await executionPreview();
    expect(preview.executionAvailable).toBe(false);
    expect(preview.warnings.some((w) => /超出逐项执行支持范围/.test(w))).toBe(
      true,
    );
    const next = await operations.confirm(p, preview.id);
    expect(next.clips).toHaveLength(2);
    expect(next.history[0].label.length).toBe(1100000);
  });
  it("逐项执行完成才可保存，保存失败不发布半批，人工重试与确认幂等不重放", async () => {
    const baseline = await readSaved();
    const preview = await executionPreview();
    expect(preview.executionAvailable).toBe(true);
    let state = await operations.executionControl(p, preview.id, "start");
    state = await operations.executionControl(
      p,
      preview.id,
      "advance",
      state.version,
    );
    expect(state.timeline.clips).toHaveLength(2);
    await expect(operations.confirm(p, preview.id)).rejects.toThrow(/未完成/);
    expect(await readSaved()).toBe(baseline);
    state = await operations.executionControl(
      p,
      preview.id,
      "advance",
      state.version,
    );
    expect(state.state).toBe("ready");
    const save = vi
      .spyOn(store, "save")
      .mockRejectedValueOnce(new Error("明确的磁盘失败夹具"));
    await expect(operations.confirm(p, preview.id)).rejects.toThrow(/磁盘失败/);
    expect(await readSaved()).toBe(baseline);
    expect(store.get(p.id).clips).toHaveLength(1);
    const next = await operations.confirm(p, preview.id);
    expect(next.clips).toHaveLength(2);
    expect(next.cues).toHaveLength(2);
    expect(next.history.at(-1)?.operations).toEqual(preview.operations);
    expect(
      (await operations.confirm(store.get(p.id), preview.id))
        .mutationGeneration,
    ).toBe(next.mutationGeneration);
    expect(save).toHaveBeenCalledTimes(2);
  });
  it("执行期间工程基线变化就停止推进和提交，不保存任何暂存步骤", async () => {
    const preview = await executionPreview();
    let state = await operations.executionControl(p, preview.id, "start");
    state = await operations.executionControl(
      p,
      preview.id,
      "advance",
      state.version,
    );
    p.name = "外部操作者已修改的工程";
    p.mutationGeneration++;
    await store.save(p);
    const changed = await readSaved();
    await expect(
      operations.executionControl(p, preview.id, "advance", state.version),
    ).rejects.toThrow(/已变化/);
    await expect(operations.confirm(p, preview.id)).rejects.toThrow(/已变化/);
    expect(await readSaved()).toBe(changed);
    expect(store.get(p.id).clips).toHaveLength(1);
    expect(store.get(p.id).cues).toHaveLength(1);
  });
  it("手动分割直接保存原暂存 ID，撤销重做无需打开确认界面", async () => {
    const confirm = vi.fn(
      (preview: import("../src/core/edl.js").OperationPreview) =>
        operations.confirm(store.get(p.id), preview.id),
    );
    const frames = vi.spyOn(operations, "previewFrames");
    const preview = await operations.prepare(p, "edit", split);
    const next = await resolveOperationResult(preview, { confirm });
    expect(next?.clips).toHaveLength(2);
    expect(JSON.parse(await readSaved()).history[0].id).toBe(preview.id);
    expect(confirm).toHaveBeenCalledTimes(1);
    const undo = await operations.prepare(store.get(p.id), "undo", {});
    const undone = await resolveOperationResult(undo, { confirm });
    expect(undone?.clips).toHaveLength(1);
    const redo = await operations.prepare(store.get(p.id), "redo", {});
    const redone = await resolveOperationResult(redo, { confirm });
    expect(redone?.clips).toHaveLength(2);
    expect(JSON.parse(await readSaved()).clips).toHaveLength(2);
    expect(frames).not.toHaveBeenCalled();
  });
  it("保存失败不返回成功工程，不重新准备命令；同一 ID 仍可安全重试", async () => {
    const preview = await operations.prepare(p, "edit", split);
    const disk = await readSaved();
    const save = vi
      .spyOn(store, "save")
      .mockRejectedValueOnce(new Error("disk full"));
    const confirm = vi.fn(() =>
      operations.confirm(store.get(p.id), preview.id),
    );
    await expect(resolveOperationResult(preview, { confirm })).rejects.toThrow(
      "disk full",
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(store.get(p.id).clips).toHaveLength(1);
    expect(await readSaved()).toBe(disk);
    save.mockRestore();
    expect(
      (await resolveOperationResult(preview, { confirm }))?.clips,
    ).toHaveLength(2);
    expect(store.get(p.id).history).toHaveLength(1);
  });
  it("需要整体审阅时等待用户决定，取消不自动保存", async () => {
    const preview = await operations.prepare(p, "edit", split);
    const confirm = vi.fn(() =>
      operations.confirm(store.get(p.id), preview.id),
    );
    let decide!: (result: Project | undefined) => void;
    const review = vi.fn(
      () =>
        new Promise<Project | undefined>((resolve) => {
          decide = resolve;
        }),
    );
    const result = resolveOperationResult(preview, { confirm, review });
    expect(review).toHaveBeenCalledWith(preview);
    expect(confirm).not.toHaveBeenCalled();
    expect(store.get(p.id).clips).toHaveLength(1);
    await operations.discard(p.id, preview.id);
    decide(undefined);
    expect(await result).toBeUndefined();
    expect(store.get(p.id).history).toHaveLength(0);
    for (const route of ["restore-edl", "scene-split", "fit-music", "rough-cut"])
      expect(needsOperationReview(route)).toBe(true);
    for (const route of ["ai-edit", "saved-ai-edit", "translate", "transcribe", "production-captions", "production-assembly", "storyboard", "batch-edit", "edit"])
      expect(needsOperationReview(route)).toBe(false);
  });
  it("自动执行关闭只读预览且不写入工程", async () => {
    const preview = await operations.prepare(p, "edit", split);
    const discard = vi.fn(() => operations.discard(p.id, preview.id));
    const confirm = vi.fn();
    expect(await resolveOperationResult({ ...preview, readOnly: true }, { confirm, discard })).toBeUndefined();
    expect(discard).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    expect((await operations.pendingOperation(p))).toBeNull();
    expect(store.get(p.id).history).toHaveLength(0);
  });
  it("非编辑响应直接返回，不重复提交确认", async () => {
    const confirm = vi.fn();
    expect(await resolveOperationResult(p, { confirm })).toBe(p);
    expect(
      await resolveOperationResult(undefined, { confirm }),
    ).toBeUndefined();
    expect(confirm).not.toHaveBeenCalled();
  });
  it("一侧预览失败时等待另一侧写完再清理，避免残留临时画面", async () => {
    const files: string[] = [];
    const renderer = vi
      .fn<typeof previewFrames.renderPreviewFrame>()
      .mockRejectedValueOnce(new Error("source unavailable"))
      .mockImplementationOnce(async (_project, atMs, file) => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        files.push(file);
        await fs.writeFile(file, "test frame writer");
        return { atMs, width: 1, height: 1, empty: false, captions: [] };
      });
    await operations.dispose();
    operations = new OperationService(store, engine, undefined, renderer);
    const preview = await operations.prepare(p, "edit", split);
    await expect(operations.previewFrames(p, preview.id)).rejects.toThrow(
      "source unavailable",
    );
    expect(files).toHaveLength(1);
    await expect(fs.access(files[0])).rejects.toThrow();
    expect(p.clips).toHaveLength(1);
  });
  it("真实前后 EDL，不写入原工程；取消不修改磁盘或历史", async () => {
    const original = structuredClone(p),
      disk = await readSaved();
    const preview = await operations.prepare(p, "edit", split);
    expect(preview.before.clips).toHaveLength(1);
    expect(preview.after.clips).toHaveLength(2);
    expect(preview.after.cues).toHaveLength(2);
    expect(preview.changes.some((c) => c.target.startsWith("字幕"))).toBe(true);
    expect(p).toEqual(original);
    expect(await readSaved()).toBe(disk);
    await operations.discard(p.id, preview.id);
    await expect(operations.confirm(p, preview.id)).rejects.toMatchObject({
      code: "preview_missing",
    });
    expect(await readSaved()).toBe(disk);
  });
  it("确认只应用已预览内容；重复确认及重新打开后重试均幂等", async () => {
    const preview = await operations.prepare(p, "edit", split);
    preview.after.clips.length = 0; // Client data cannot alter server-staged commands.
    const next = await operations.confirm(p, preview.id);
    expect(next.clips).toHaveLength(2);
    expect(next.cues.map((c) => cueRange(c, next.clips))).toEqual([
      { inMs: 500, outMs: 1500 },
      { inMs: 1500, outMs: 2500 },
    ]);
    expect(next.history.filter((h) => h.id === preview.id)).toHaveLength(1);
    expect(next.history).toHaveLength(1);
    const record = next.history[0].operations![0];
    expect(record.operationType).toBe("split");
    expect(record.before.clips).toHaveLength(1);
    expect(record.after.clips).toHaveLength(2);
    expect(record.after.cues.map((c) => c.id)).toEqual(
      next.cues.map((c) => c.id),
    );
    expect(record.baseRevision).toBe(p.mutationGeneration);
    expect(await operations.confirm(next, preview.id)).toEqual(next);
    const reopened = new Store(root);
    await reopened.init();
    expect(await operations.confirm(reopened.get(p.id), preview.id)).toEqual(
      reopened.get(p.id),
    );
  });
  it("批内后续命令失败，前面的分割也不生效", async () => {
    const before = await readSaved();
    await expect(
      operations.prepare(p, "edit", {
        ...split,
        commands: [
          ...split.commands,
          { type: "trim", clipId: "right", sourceOutMs: 9000 },
        ],
      }),
    ).rejects.toThrow(/超出/);
    expect(p.clips).toHaveLength(1);
    expect(await readSaved()).toBe(before);
  });
  it("工程发生变化、预览被替换或跨工程确认都拒绝执行", async () => {
    const first = await operations.prepare(p, "edit", split);
    const second = await operations.prepare(p, "update", { aspect: "1:1" });
    await expect(operations.confirm(p, first.id)).rejects.toMatchObject({
      code: "preview_missing",
    });
    const other = await store.create("另一个工程", "edit", "16:9");
    await expect(operations.confirm(other, second.id)).rejects.toMatchObject({
      code: "preview_missing",
    });
    p.name = "外部修改";
    await store.save(p);
    await expect(operations.confirm(p, second.id)).rejects.toMatchObject({
      code: "preview_stale",
    });
    expect(store.get(p.id).aspect).toBe("16:9");
  });
  it("超过有效期拒绝确认", async () => {
    await operations.dispose();
    operations = new OperationService(store, engine, 20);
    const preview = await operations.prepare(p, "edit", split);
    await new Promise((r) => setTimeout(r, 35));
    await expect(operations.confirm(p, preview.id)).rejects.toMatchObject({
      code: expect.stringMatching(/^preview_(expired|missing)$/),
    });
    expect(p.clips).toHaveLength(1);
  });
  it("保存失败不发布半成品，原预览可重试", async () => {
    const before = await readSaved(),
      preview = await operations.prepare(p, "edit", split);
    vi.spyOn(store, "save").mockRejectedValueOnce(new Error("disk full"));
    await expect(operations.confirm(p, preview.id)).rejects.toThrow(
      "disk full",
    );
    expect(store.get(p.id)).toBe(p);
    expect(await readSaved()).toBe(before);
    expect((await operations.confirm(p, preview.id)).clips).toHaveLength(2);
  });
  it("并发确认只保存一次，保存过程中到期也不会删除待提交上传", async () => {
    await operations.dispose();
    operations = new OperationService(store, engine, 100);
    await fs.mkdir(path.join(p.directory, "imports"), { recursive: true });
    const file = path.join(p.directory, "imports", "import.srt");
    await fs.writeFile(file, "1\n00:00:00,100 --> 00:00:00,400\n暂存字幕\n");
    const preview = await operations.imported(p, file, "import.srt");
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const save = store.save.bind(store),
      spy = vi.spyOn(store, "save").mockImplementation(async (next) => {
        await gate;
        await save(next);
      });
    const a = operations.confirm(p, preview.id),
      b = operations.confirm(p, preview.id);
    try {
      await new Promise((r) => setTimeout(r, 130));
      await expect(operations.discard(p.id, preview.id)).rejects.toThrow(
        /正在保存/,
      );
      expect(await fs.readFile(file, "utf8")).toContain("暂存字幕");
    } finally {
      release();
    }
    expect(await a).toEqual(await b);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.get(p.id).cues).toHaveLength(2);
    expect(await fs.stat(file)).toBeDefined();
  });
  it("取消上传删除工程内暂存副本，原字幕保持不变", async () => {
    await fs.mkdir(path.join(p.directory, "imports"), { recursive: true });
    const file = path.join(p.directory, "imports", "staged.srt");
    await fs.writeFile(
      file,
      "1\n00:00:00,100 --> 00:00:00,400\n未确认的导入\n",
    );
    const preview = await operations.imported(p, file, "staged.srt");
    expect(p.cues).toHaveLength(1);
    expect(preview.after.cues).toHaveLength(2);
    await operations.discard(p.id, preview.id);
    await expect(fs.stat(file)).rejects.toMatchObject({ code: "ENOENT" });
    expect(p.cues).toHaveLength(1);
  });
  it("工程设置撤销重做也需确认，版本单调递增", async () => {
    let preview = await operations.prepare(p, "update", {
      name: "新名字",
      aspect: "1:1",
    });
    p = await operations.confirm(p, preview.id);
    const first = p.mutationGeneration;
    preview = await operations.prepare(p, "undo", {});
    expect(p.name).toBe("新名字");
    p = await operations.confirm(p, preview.id);
    expect(p.name).toBe("操作协议测试");
    expect(p.aspect).toBe("16:9");
    expect(p.mutationGeneration).toBeGreaterThan(first);
    preview = await operations.prepare(p, "redo", {});
    p = await operations.confirm(p, preview.id);
    expect(p.name).toBe("新名字");
    expect(p.mutationGeneration).toBeGreaterThan(first + 1);
    const legacy = contentSnapshot(p);
    delete legacy.profile;
    p.name = "兼容旧快照";
    restoreContent(p, legacy);
    expect(p.name).toBe("兼容旧快照");
  });
  it("移动片段预览包含绑定字幕的实际时间变化", async () => {
    const preview = await operations.prepare(p, "edit", {
      commands: [{ type: "move", clipId: "clip", timelineInMs: 4000 }],
      label: "移动",
    });
    const cue = preview.changes.find((c) => c.target.startsWith("字幕"));
    expect(cue?.before).toContain("00:00:00.500");
    expect(cue?.after).toContain("00:00:04.500");
    expect(toEdl(p).assets[0]).not.toHaveProperty("path");
  });
  it("无 Token 时在线能力明确失败，工程和已校对字幕不变", async () => {
    const before = await readSaved();
    store.settings.dataScope.authorizedProviderIds = ["openai"];
    store.settings.providers[0].model = "configured-test-model";
    await expect(
      operations.prepare(p, "translate", { language: "en" }),
    ).rejects.toThrow(/API Key/);
    expect(await readSaved()).toBe(before);
    expect(p.cues).toHaveLength(1);
  });
});

import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { startServer } from "../src/server/main.js";
import { binaries, run, probe } from "../src/server/media.js";
import type { Project } from "../src/core/types.js";
import type { OperationPreview } from "../src/core/edl.js";
import { Store } from "../src/server/store.js";
import {
  providerPermissions,
  withProviderPermissions,
} from "../src/core/permissions.js";
let service: Awaited<ReturnType<typeof startServer>>;
let root: string;
let token: string;
let fixture: Buffer;
let p: Project;
async function request(route: string, body?: unknown) {
  const response = await fetch(service.url + "/api" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value;
}
async function call(route: string, body?: unknown) {
  return confirmPreview(await request(route, body));
}
async function confirmPreview(value: any): Promise<any> {
  if (value.kind !== "operation-preview") return value;
  return call("/projects/" + value.projectId + "/confirm-operation", {
    previewId: value.id,
  });
}
async function waitForDone(id: string) {
  for (let i = 0; i < 200; i++) {
    const project: Project = await call("/projects/" + id);
    if (
      !project.jobs.some((j) => j.state === "running") &&
      !["previewing", "running", "pausing"].includes(project.execution.phase)
    )
      return project;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("task timeout");
}
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "jingxu-integration-"));
  const file = path.join(root, "source.mp4");
  await run(binaries.ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000",
    "-t",
    "3",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    file,
  ]);
  fixture = await fs.readFile(file);
  service = await startServer({
    port: 0,
    directory: path.relative(process.cwd(), path.join(root, "workspace")),
  });
  const session = await fetch(service.url + "/api/session", {
    headers: { "X-Jingxu-Client": "desktop-v1" },
  });
  token = (await session.json()).token;
});
afterAll(async () => {
  if (service) {
    service.engine.shutdown();
    await new Promise<void>((r) => service.server.close(() => r()));
  }
  if (root) await fs.rm(root, { recursive: true, force: true });
});
describe("真实本地媒体工作流", () => {
  it("从真实画面切换生成可取消、可撤销的分割预览并导出", async () => {
    const fixturePath = path.join(root, "hard-cuts-fixture.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=160x90:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "color=white:s=160x90:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=160x90:r=30:d=1",
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
      "-map",
      "[v]",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      fixturePath,
    ]);
    const bytes = await fs.readFile(fixturePath);
    const project: Project = await call("/projects", {
      name: "画面分割验收夹具",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + project.id;
    const upload = await fetch(
      service.url + "/api" + route + "/upload?name=hard-cuts-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(bytes),
      },
    );
    expect(upload.ok).toBe(true);
    const imported: Project = await confirmPreview(await upload.json());
    const clipId = imported.clips[0].id;
    const baseline: Project = await call(route + "/edit", {
      label: "裁切测试素材起点",
      commands: [{ type: "trim", clipId, sourceInMs: 500 }],
    });
    const file = path.join(baseline.directory, "project.json");
    const savedBefore = await fs.readFile(file);
    const prepare = (): Promise<OperationPreview> =>
      request(route + "/scene-split", { clipId });
    await expect(
      request(route + "/scene-split", { clipId, cuts: [750] }),
    ).rejects.toThrow();

    const first = await prepare();
    expect(first.kind).toBe("operation-preview");
    expect(first.action).toBe("scene-split");
    expect(first.operations.map((item) => item.operationType)).toEqual([
      "split",
      "split",
    ]);
    expect(first.before.clips).toEqual(baseline.clips);
    expect(first.after.durationMs).toBe(first.before.durationMs);
    expect(
      first.after.clips
        .slice()
        .sort((a, b) => a.timelineInMs - b.timelineInMs)
        .map((clip) => [clip.sourceInMs, clip.sourceOutMs, clip.timelineInMs]),
    ).toEqual([
      [500, 1000, 0],
      [1000, 2000, 500],
      [2000, 3000, 1500],
    ]);
    expect(await fs.readFile(file)).toEqual(savedBefore);
    await request(route + "/discard-operation", { previewId: first.id });
    expect(await request(route + "/pending-operation")).toBeNull();
    expect(await fs.readFile(file)).toEqual(savedBefore);

    const second = await prepare();
    const storedMedia = baseline.assets[0].path;
    await fs.appendFile(storedMedia, Buffer.from([0]));
    try {
      await expect(confirmPreview(second)).rejects.toThrow(/素材|源文件/);
      expect(await fs.readFile(file)).toEqual(savedBefore);
    } finally {
      await fs.writeFile(storedMedia, bytes);
    }
    const confirmed: Project = await confirmPreview(second);
    expect(confirmed.clips).toEqual(second.after.clips);
    expect(confirmed.history).toHaveLength(baseline.history.length + 1);
    expect(confirmed.history.at(-1)?.operations).toEqual(second.operations);
    expect((await call(route + "/undo", {})).clips).toEqual(baseline.clips);
    expect((await call(route + "/redo", {})).clips).toEqual(confirmed.clips);

    await call(route + "/export", {});
    const rendered = await waitForDone(project.id);
    expect(rendered.jobs.at(-1)?.state).toBe("completed");
    const output = rendered.deliverables.find((item) => item.kind === "mp4")!;
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-xerror",
      "-i",
      output.path,
      "-f",
      "null",
      "-",
    ]);
    expect(
      (await probe(output.path, "output.mp4")).durationMs / 1000,
    ).toBeCloseTo(2.5, 1);
    expect(await fs.readFile(baseline.assets[0].path)).toEqual(bytes);
  });
  it("无 Key 本地去停顿可审阅、取消、核对素材、整批撤销并导出成片", async () => {
    const source = path.join(root, "pause-fixture.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=if(between(t\\,1\\,3)\\,0\\,0.25*sin(2*PI*440*t)):s=48000",
      "-t",
      "4",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      source,
    ]);
    const bytes = await fs.readFile(source);
    const project: Project = await call("/projects", {
      name: "本地停顿检测验收",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + project.id;
    const upload = await fetch(
      service.url + "/api" + route + "/upload?name=pause-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(bytes),
      },
    );
    expect(upload.ok).toBe(true);
    const baseline: Project = await confirmPreview(await upload.json());
    const savedProject = path.join(baseline.directory, "project.json");
    const original = await fs.readFile(savedProject);
    const prepare = async (): Promise<OperationPreview> => {
      const response = await fetch(
        service.url + "/api" + route + "/rough-cut",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            thresholdDb: -35,
            minSilenceMs: 650,
            paddingMs: 120,
          }),
        },
      );
      const value = await response.json();
      expect(response.ok, value.error).toBe(true);
      return value;
    };
    let proposed = await prepare();
    expect(proposed.assistantReport?.summarySource).toBe("validated-result");
    expect(proposed.readOnly).toBe(false);
    expect(proposed.operations.length).toBeGreaterThan(1);
    expect(proposed.after.clips).toHaveLength(2);
    expect(await fs.readFile(savedProject)).toEqual(original);
    await call(route + "/discard-operation", { previewId: proposed.id });
    expect(await fs.readFile(savedProject)).toEqual(original);

    proposed = await prepare();
    const imported = baseline.assets[0].path;
    await fs.appendFile(imported, Buffer.from([0]));
    try {
      await expect(confirmPreview(proposed)).rejects.toThrow(/素材|源文件/);
      expect(await fs.readFile(savedProject)).toEqual(original);
    } finally {
      await fs.writeFile(imported, bytes);
    }
    proposed = await prepare();
    const approved: Project = await confirmPreview(proposed);
    expect(approved.clips).toHaveLength(2);
    expect(approved.clips[0].sourceOutMs).toBeGreaterThan(1050);
    expect(approved.clips[0].sourceOutMs).toBeLessThan(1190);
    expect(approved.clips[1].sourceInMs).toBeGreaterThan(2800);
    expect(approved.clips[1].sourceInMs).toBeLessThan(2950);
    expect(approved.history.at(-1)?.operations).toEqual(proposed.operations);
    const undone: Project = await call(route + "/undo", {});
    expect(undone.clips).toEqual(baseline.clips);
    const redone: Project = await call(route + "/redo", {});
    expect(redone.clips).toEqual(approved.clips);
    const titlePreview: OperationPreview = await request(
      route + "/opening-title",
      {
        text: "Opening title",
        durationMs: 1000,
        animation: "fade-in",
      },
    );
    expect((await call(route)).cues).toHaveLength(0);
    const titled: Project = await confirmPreview(titlePreview);
    expect(titled.clips).toEqual(redone.clips);
    expect(titled.cues[0]).toMatchObject({
      text: "Opening title",
      clipId: titled.clips[0].id,
      durationMs: 1000,
      style: { position: "top", animation: "fade-in" },
    });
    const titleId = titled.cues[0].id;
    const savedWithTitle = await fs.readFile(savedProject);
    const update: OperationPreview = await request(route + "/opening-title", {
      cueId: titleId,
      text: "Revised title",
      durationMs: 1100,
    });
    expect(update.operations).toMatchObject([
      { operationType: "updateCue", targetId: titleId },
    ]);
    expect(update.after.cues[0].style?.animation).toBeUndefined();
    expect(await fs.readFile(savedProject)).toEqual(savedWithTitle);
    const revised: Project = await confirmPreview(update);
    expect(revised.history.at(-1)?.label).toBe("更新片头标题");
    expect(revised.cues).toHaveLength(1);
    expect(revised.cues[0]).toMatchObject({
      id: titleId,
      text: "Revised title",
      durationMs: 1100,
    });
    expect(revised.cues[0].style?.animation).toBeUndefined();
    const restoredTitle: Project = await call(route + "/undo", {});
    expect(restoredTitle.cues).toEqual(titled.cues);
    await call(route + "/export", { subtitleMode: "burn-in" });
    const rendered = await waitForDone(project.id);
    expect(rendered.jobs.at(-1)?.error).toBeUndefined();
    const file = rendered.deliverables.at(-1)!.path;
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-xerror",
      "-i",
      file,
      "-f",
      "null",
      "-",
    ]);
    const out = await probe(file, "output.mp4");
    expect(out.hasAudio).toBe(true);
    expect(out.durationMs).toBeGreaterThan(2100);
    expect(out.durationMs).toBeLessThan(2450);
    expect(await fs.readFile(imported)).toEqual(bytes);
  });
  it("逐段审阅真实停顿只保存所选裁切和已确认候选", async () => {
    const source = path.join(root, "multiple-pauses-fixture.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=if(between(t\\,1\\,2)+between(t\\,3\\,5)\\,0\\,0.25*sin(2*PI*440*t)):s=48000",
      "-t",
      "6",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      source,
    ]);
    const bytes = await fs.readFile(source);
    const project: Project = await call("/projects", {
      name: "逐段去停顿验收夹具",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + project.id;
    const upload = await fetch(
      service.url + "/api" + route + "/upload?name=multiple-pauses-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(bytes),
      },
    );
    expect(upload.ok).toBe(true);
    const imported: Project = await confirmPreview(await upload.json());
    const baseline: Project = await call(route + "/edit", {
      label: "裁切验收素材起点",
      commands: [
        { type: "trim", clipId: imported.clips[0].id, sourceInMs: 500 },
      ],
    });
    const savedProject = path.join(baseline.directory, "project.json");
    const savedBeforeReview = await fs.readFile(savedProject);
    const options = { thresholdDb: -35, minSilenceMs: 650, paddingMs: 120 };
    const noMatchOptions = { ...options, minSilenceMs: 3000 };
    const noMatch: OperationPreview = await request(
      route + "/rough-cut",
      noMatchOptions,
    );
    expect(noMatch.readOnly).toBe(true);
    expect(noMatch.roughCut).toEqual({
      options: noMatchOptions,
      candidates: [],
      excludedIds: [],
    });
    const initial: OperationPreview = await request(
      route + "/rough-cut",
      options,
    );
    expect(initial.roughCut).toMatchObject({ options, excludedIds: [] });
    const candidates = initial.roughCut!.candidates;
    expect(candidates).toHaveLength(2);
    const [first, second] = candidates;
    expect(first.id).not.toBe(second.id);
    for (const candidate of candidates) {
      expect(candidate.assetId).toBe(baseline.assets[0].id);
      expect(candidate.clipId).toBe(baseline.clips[0].id);
      expect(candidate.timelineInMs).toBeCloseTo(candidate.sourceInMs - 500, 2);
      expect(candidate.timelineOutMs).toBeCloseTo(
        candidate.sourceOutMs - 500,
        2,
      );
      expect(
        candidate.sourceInMs - candidate.detectedSourceInMs,
      ).toBeGreaterThanOrEqual(120);
      expect(
        candidate.detectedSourceOutMs - candidate.sourceOutMs,
      ).toBeGreaterThanOrEqual(120);
    }
    expect(first.detectedSourceInMs / 1000).toBeCloseTo(1, 1);
    expect(first.detectedSourceOutMs / 1000).toBeCloseTo(2, 1);
    expect(second.detectedSourceInMs / 1000).toBeCloseTo(3, 1);
    expect(second.detectedSourceOutMs / 1000).toBeCloseTo(5, 1);
    expect(initial.after.clips).toHaveLength(3);
    const select = (
      previewId: string,
      excludedIds: string[],
    ): Promise<OperationPreview> =>
      request(route + "/rough-cut-selection", { previewId, excludedIds });

    await expect(select(initial.id, ["missing-candidate"])).rejects.toThrow();
    await expect(select(initial.id, [first.id, first.id])).rejects.toThrow();
    expect((await request(route + "/pending-operation")).preview.id).toBe(
      initial.id,
    );

    const overlappingRequests = await Promise.allSettled([
      select(initial.id, [first.id]),
      select(initial.id, [second.id]),
    ]);
    const winners = overlappingRequests.filter(
      (result) => result.status === "fulfilled",
    );
    expect(winners).toHaveLength(1);
    const selected = winners[0].value;
    expect((await request(route + "/pending-operation")).preview.id).toBe(
      selected.id,
    );

    const empty = await select(selected.id, [first.id, second.id]);
    expect(empty.id).not.toBe(initial.id);
    expect(empty.readOnly).toBe(true);
    expect(empty.operations).toEqual([]);
    expect(empty.after.clips).toEqual(baseline.clips);
    expect(empty.roughCut).toEqual({
      options,
      candidates,
      excludedIds: [first.id, second.id],
    });
    await expect(confirmPreview(empty)).rejects.toThrow();
    await expect(confirmPreview(initial)).rejects.toThrow();
    await expect(confirmPreview(selected)).rejects.toThrow();
    expect(await fs.readFile(savedProject)).toEqual(savedBeforeReview);

    const refined = await select(empty.id, [first.id]);
    expect(refined.readOnly).toBe(false);
    expect(refined.roughCut).toEqual({
      options,
      candidates,
      excludedIds: [first.id],
    });
    expect(refined.after.durationMs).toBeCloseTo(
      initial.before.durationMs - (second.sourceOutMs - second.sourceInMs),
      2,
    );
    expect(
      refined.after.clips.map((clip) => [clip.sourceInMs, clip.sourceOutMs]),
    ).toEqual([
      [baseline.clips[0].sourceInMs, second.sourceInMs],
      [second.sourceOutMs, baseline.clips[0].sourceOutMs],
    ]);
    await expect(confirmPreview(empty)).rejects.toThrow();
    const storedMedia = baseline.assets[0].path;
    await fs.appendFile(storedMedia, Buffer.from([0]));
    try {
      await expect(confirmPreview(refined)).rejects.toThrow(/素材|源文件/);
      expect(await fs.readFile(savedProject)).toEqual(savedBeforeReview);
    } finally {
      await fs.writeFile(storedMedia, bytes);
    }

    const approved: Project = await confirmPreview(refined);
    expect(approved.clips).toEqual(refined.after.clips);
    expect(approved.history).toHaveLength(baseline.history.length + 1);
    expect(approved.history.at(-1)?.roughCut).toEqual(refined.roughCut);
    expect(approved.history.at(-1)?.operations).toEqual(refined.operations);
    const reopened = new Store(service.store.directory);
    await reopened.init();
    expect(reopened.get(project.id).history.at(-1)?.roughCut).toEqual(
      refined.roughCut,
    );

    await call(route + "/export", {});
    const rendered = await waitForDone(project.id);
    expect(rendered.jobs.at(-1)?.state).toBe("completed");
    const output = rendered.deliverables.find(
      (file) => file.kind === "mp4",
    )!.path;
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-xerror",
      "-i",
      output,
      "-f",
      "null",
      "-",
    ]);
    const media = await probe(output, "output.mp4");
    expect(media.hasAudio).toBe(true);
    expect(Math.abs(media.durationMs - refined.after.durationMs)).toBeLessThan(
      100,
    );
    expect(await fs.readFile(storedMedia)).toEqual(bytes);
    expect(await fs.readFile(source)).toEqual(bytes);
  });
  it("声音淡入淡出经App预览取消/确认、撤销恢复及真实Go导出", async () => {
    let q: Project = await call("/projects", {
      name: "声音渐变验收夹具",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + q.id;
    const upload = await fetch(
      service.url + "/api" + route + "/upload?name=audio-fades-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(fixture),
      },
    );
    q = await confirmPreview(await upload.json());
    const prepare = async () => {
      const response = await fetch(service.url + "/api" + route + "/edit", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          label: "声音渐变",
          commands: [
            {
              type: "setAudioFades",
              clipId: q.clips[0].id,
              fadeInMs: 1000,
              fadeOutMs: 1000,
            },
          ],
        }),
      });
      expect(response.ok).toBe(true);
      return response.json();
    };
    let preview = await prepare();
    expect(preview.changes[0].after).toContain(
      "声音淡入 1000 ms / 淡出 1000 ms",
    );
    expect((await call(route)).clips[0].audioFadeInMs).toBeUndefined();
    await call(route + "/discard-operation", { previewId: preview.id });
    preview = await prepare();
    q = await confirmPreview(preview);
    expect(q.history.at(-1)?.operations?.[0].operationType).toBe(
      "setAudioFades",
    );
    const edl = await call("/v1" + route + "/edl");
    expect(edl.tracks[0].clips[0].audioFadeInTicks).toBe(35280000);
    q = await call(route + "/undo", {});
    expect(q.clips[0].audioFadeInMs || 0).toBe(0);
    q = await call(route + "/redo", {});
    expect(q.clips[0].audioFadeOutMs).toBe(1000);
    const reopened = new Store(service.store.directory);
    await reopened.init();
    expect(reopened.get(q.id).clips[0].audioFadeInMs).toBe(1000);
    const before = await fs.readFile(path.join(q.directory, "project.json"));
    await expect(
      call(route + "/edit", {
        label: "失败原子批次",
        commands: [
          { type: "setVolume", clipId: q.clips[0].id, volume: 0.2 },
          {
            type: "setAudioFades",
            clipId: q.clips[0].id,
            fadeInMs: 2000,
            fadeOutMs: 2000,
          },
        ],
      }),
    ).rejects.toThrow();
    expect(await fs.readFile(path.join(q.directory, "project.json"))).toEqual(
      before,
    );
    await call(route + "/export", {});
    q = await waitForDone(q.id);
    expect(q.jobs.at(-1)?.state).toBe("completed");
    const bytes = execFileSync(binaries.ffmpeg, [
      "-v",
      "error",
      "-i",
      q.deliverables[0].path,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "f32le",
      "pipe:1",
    ]);
    const rms = (start: number, end: number) => {
      const first = Math.floor(start * 48000),
        last = Math.floor(end * 48000);
      let sum = 0;
      for (let i = first; i < last; i++) sum += bytes.readFloatLE(i * 4) ** 2;
      return Math.sqrt(sum / (last - first));
    };
    const middle = rms(1.3, 1.5);
    expect(middle).toBeGreaterThan(0.02);
    expect(rms(0.05, 0.15) / middle).toBeLessThan(0.3);
    expect(rms(2.85, 2.95) / middle).toBeLessThan(0.3);
    expect(
      createHash("sha256")
        .update(await fs.readFile(q.assets[0].path))
        .digest("hex"),
    ).toBe(createHash("sha256").update(fixture).digest("hex"));
  });
  it("App 导入经真实 Go 执行，VTT 跨剪切点映射、取消、确认、撤销及烧录导出闭环", async () => {
    expect(service.engine.importer).toBeDefined();
    const original = service.engine.importer!;
    const importer = vi.fn(original);
    service.engine.importer = importer;
    try {
      let q: Project = await call("/projects", {
        name: "Go / VTT 导入验证",
        mode: "edit",
        aspect: "16:9",
      });
      const rootRoute = "/projects/" + q.id;
      const upload = (name: string, body: BodyInit) =>
        fetch(
          service.url +
            "/api" +
            rootRoute +
            "/upload?name=" +
            encodeURIComponent(name),
          {
            method: "POST",
            headers: { Authorization: "Bearer " + token },
            body,
          },
        );
      q = await confirmPreview(
        await (await upload("import.mp4", new Uint8Array(fixture))).json(),
      );
      expect(q.history[0].operations?.map((op) => op.operationType)).toEqual([
        "registerAsset",
        "addClip",
      ]);
      q = await call(rootRoute + "/edit", {
        label: "分割",
        commands: [
          {
            type: "split",
            clipId: q.clips[0].id,
            atMs: 1500,
            rightId: "vtt-right",
          },
        ],
      });
      const vtt =
        "\ufeffWEBVTT\n\nNOTE explicitly labelled test fixture\n\ncue-a\n00:00.500 --> 00:02.500\n跨片段字幕 &amp; VTT\n";
      const preview = await (await upload("captions.vtt", vtt)).json();
      expect(preview.kind).toBe("operation-preview");
      expect(preview.after.cues).toHaveLength(2);
      expect((await call(rootRoute)).cues).toHaveLength(0);
      await call(rootRoute + "/discard-operation", { previewId: preview.id });
      expect(await fs.readdir(path.join(q.directory, "imports"))).toHaveLength(
        1,
      );
      const confirmed = await (await upload("captions.vtt", vtt)).json();
      q = await call(rootRoute + "/confirm-operation", {
        previewId: confirmed.id,
      });
      expect(
        q.cues.map((cue) => [
          cue.clipId,
          cue.offsetInClipMs,
          cue.durationMs,
          cue.text,
        ]),
      ).toEqual([
        [q.clips[0].id, 500, 1000, "跨片段字幕 & VTT"],
        ["vtt-right", 0, 1000, "跨片段字幕 & VTT"],
      ]);
      expect(q.cues[0].groupId).not.toBe(q.cues[1].groupId);
      expect(
        q.history.at(-1)?.operations?.map((op) => op.operationType),
      ).toEqual(["addCue", "addCue"]);
      expect(
        (
          await call(rootRoute + "/confirm-operation", {
            previewId: confirmed.id,
          })
        ).cues,
      ).toHaveLength(2);
      q = await call(rootRoute + "/undo", {});
      expect(q.cues).toHaveLength(0);
      q = await call(rootRoute + "/redo", {});
      expect(q.cues).toHaveLength(2);
      expect((await call("/v1" + rootRoute + "/edl")).subtitles).toHaveLength(
        2,
      );
      await call(rootRoute + "/export", { subtitleMode: "burn-in" });
      q = await waitForDone(q.id);
      expect(q.jobs.at(-1)?.state).toBe("completed");
      const rendered = await probe(q.deliverables[0].path, "vtt-output.mp4");
      expect([
        rendered.width,
        rendered.height,
        rendered.videoCodec,
        rendered.audioCodec,
      ]).toEqual([1920, 1080, "h264", "aac"]);
      expect(
        await fs.readFile(
          q.deliverables[0].path.replace(/\.mp4$/, ".srt"),
          "utf8",
        ),
      ).toContain("跨片段字幕 & VTT");
      expect(importer).toHaveBeenCalledTimes(3);
    } finally {
      service.engine.importer = original;
    }
  });
  it("错误 VTT 和含锁定片段的字幕整批失败，不写盘并清理上传副本", async () => {
    let q: Project = await call("/projects", {
      name: "导入错误保护",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + q.id;
    const upload = (name: string, body: BodyInit) =>
      fetch(service.url + "/api" + route + "/upload?name=" + name, {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body,
      });
    q = await confirmPreview(
      await (await upload("source.mp4", new Uint8Array(fixture))).json(),
    );
    q = await call(route + "/edit", {
      label: "锁定",
      commands: [{ type: "setLock", clipId: q.clips[0].id, locked: true }],
    });
    const before = await fs.readFile(
      path.join(q.directory, "project.json"),
      "utf8",
    );
    const files = await fs.readdir(path.join(q.directory, "imports"));
    for (const [name, text] of [
      ["invalid.vtt", "WEBVTT\n\n00:00.000 --> 00:01.000\nvalid\n\nbroken"],
      ["locked.srt", "1\n00:00:00,500 --> 00:00:01,000\n锁定保护\n"],
    ]) {
      const response = await upload(name, text);
      expect(response.ok).toBe(false);
      const error = await response.json();
      expect(error.error).toMatch(/字幕|锁定/);
      expect(
        await fs.readFile(path.join(q.directory, "project.json"), "utf8"),
      ).toBe(before);
      expect(await fs.readdir(path.join(q.directory, "imports"))).toEqual(
        files,
      );
      expect((await call(route)).cues).toHaveLength(0);
    }
  });
  it("实际 App 经 Go 恢复 EDL 与撤销重做，审阅取消不写盘、确认幂等且兼容旧版", async () => {
    expect(service.engine.recovery).toBeDefined();
    const restore = vi.spyOn(service.engine.recovery!, "restoreEdl");
    const history = vi.spyOn(service.engine.recovery!, "history");
    try {
      let q: Project = await call("/projects", {
        name: "恢复前的名称",
        mode: "edit",
        aspect: "16:9",
      });
      const edl = await call("/v1/projects/" + q.id + "/edl");
      q = await call("/projects/" + q.id + "/update", { name: "修改后的名称" });
      const before = await fs.readFile(
        path.join(q.directory, "project.json"),
        "utf8",
      );
      const prepare = async (input: unknown) => {
        const response = await fetch(
          service.url + "/api/projects/" + q.id + "/restore-edl",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ edl: input }),
          },
        );
        return { response, value: await response.json() };
      };
      let result = await prepare(edl);
      expect(result.response.ok).toBe(true);
      expect(result.value.kind).toBe("operation-preview");
      expect(restore).toHaveBeenCalledTimes(1);
      expect(
        await fs.readFile(path.join(q.directory, "project.json"), "utf8"),
      ).toBe(before);
      await call("/projects/" + q.id + "/discard-operation", {
        previewId: result.value.id,
      });
      expect((await call("/projects/" + q.id)).name).toBe("修改后的名称");
      result = await prepare(edl);
      const previewId = result.value.id;
      q = await confirmPreview(result.value);
      expect(q.name).toBe("恢复前的名称");
      const revision = q.mutationGeneration;
      q = await call("/projects/" + q.id + "/confirm-operation", { previewId });
      expect(q.mutationGeneration).toBe(revision);
      expect(restore).toHaveBeenCalledTimes(2);
      q = await call("/projects/" + q.id + "/undo", {});
      expect(history).toHaveBeenCalledTimes(1);
      expect(q.name).toBe("修改后的名称");
      expect(q.mutationGeneration).toBeGreaterThan(revision);
      q = await call("/projects/" + q.id + "/redo", {});
      expect(history).toHaveBeenCalledTimes(2);
      expect(q.name).toBe("恢复前的名称");
      const legacy = await call("/projects/" + q.id + "/edl");
      result = await prepare(legacy);
      expect(result.response.ok).toBe(true);
      q = await confirmPreview(result.value);
      expect(q.name).toBe(q.id); // Legacy view has no display-name field.
      const saved = await fs.readFile(
        path.join(q.directory, "project.json"),
        "utf8",
      );
      result = await prepare({ ...legacy, assets: null });
      expect(result.response.ok).toBe(false);
      expect(result.value.code).toBe("edl_input");
      result = await prepare({
        ...edl,
        project: { ...edl.project, id: "other-project" },
      });
      expect(result.response.ok).toBe(false);
      expect(
        await fs.readFile(path.join(q.directory, "project.json"), "utf8"),
      ).toBe(saved);
    } finally {
      restore.mockRestore();
      history.mockRestore();
    }
  });
  it("真实音频经 Python Gateway 转写，Go 映射先预览；取消不落盘、确认幂等并可校对撤销导出", async () => {
    const original = structuredClone(service.store.settings);
    let requests = 0;
    const supplier = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const bytes = Buffer.concat(chunks);
      requests++;
      expect(req.url).toBe("/v1/audio/transcriptions");
      expect(bytes.includes(Buffer.from("RIFF"))).toBe(true);
      expect(bytes.includes(Buffer.from("verbose_json"))).toBe(true);
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          language: "zh",
          segments: [{ start: 0.2, end: 2.5, text: "明确标注的模拟语音结果" }],
        }),
      );
    });
    await new Promise<void>((r) => supplier.listen(0, "127.0.0.1", r));
    try {
      const settings = structuredClone(original);
      const provider = settings.providers.find((x) => x.id === "compatible")!;
      provider.enabled = true;
      provider.model = "explicit-asr-test-model";
      provider.baseUrl =
        "http://127.0.0.1:" +
        (supplier.address() as { port: number }).port +
        "/v1";
      settings.assignments.transcribe = provider.id;
      settings.dataScope = withProviderPermissions(settings.dataScope, {
        compatible: { text: false, audio: true, frames: false, video: false },
      });
      await call("/settings", settings);
      let q: Project = await call("/projects", {
        name: "转写真实处理链验证",
        mode: "edit",
        aspect: "16:9",
      });
      const upload = await fetch(
        service.url + "/api/projects/" + q.id + "/upload?name=asr-fixture.mp4",
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: new Uint8Array(fixture),
        },
      );
      q = await confirmPreview(await upload.json());
      const prepare = async () => {
        const response = await fetch(
          service.url + "/api/projects/" + q.id + "/transcribe",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ assetId: q.assets[0].id, language: "zh" }),
          },
        );
        const value = await response.json();
        expect(response.ok, JSON.stringify(value)).toBe(true);
        return value;
      };
      let preview = await prepare();
      expect(requests).toBe(1);
      expect(preview.kind).toBe("operation-preview");
      expect(preview.after.cues).toHaveLength(1);
      expect(preview.after.cues[0]).toMatchObject({
        offsetInClipMs: 200,
        durationMs: 2300,
        origin: "auto",
        uncertain: true,
        manualProof: false,
      });
      expect((await call("/projects/" + q.id)).cues).toHaveLength(0);
      await call("/projects/" + q.id + "/discard-operation", {
        previewId: preview.id,
      });
      expect(
        JSON.parse(
          await fs.readFile(path.join(q.directory, "project.json"), "utf8"),
        ).cues,
      ).toHaveLength(0);
      preview = await prepare();
      expect(requests).toBe(1); // Operator retry reuses actual cached supplier response.
      q = await confirmPreview(preview);
      const repeated = await call("/projects/" + q.id + "/confirm-operation", {
        previewId: preview.id,
      });
      expect(repeated.cues).toHaveLength(1);
      expect(requests).toBe(1);
      expect(q.history.at(-1)?.operations?.[0].operationId).toMatch(
        /^operation_[a-f0-9]{20}$/,
      );
      q = await call("/projects/" + q.id + "/edit", {
        label: "校对",
        commands: [
          {
            type: "updateCue",
            cueId: q.cues[0].id,
            text: "已校对的测试字幕",
            manualProof: true,
          },
        ],
      });
      expect(q.cues[0].manualProof).toBe(true);
      q = await call("/projects/" + q.id + "/undo", {});
      expect(q.cues[0].manualProof).toBe(false);
      const srt = await fetch(service.url + "/api/projects/" + q.id + "/srt", {
        headers: { Authorization: "Bearer " + token },
      });
      expect(await srt.text()).toContain("00:00:00,200 --> 00:00:02,500");
      const style = {
        fontFamily: "sans-serif",
        fontSize: 64,
        color: "#ffff00",
        background: "#00000099",
        position: "top",
        maxLines: 3,
      };
      q = await call("/projects/" + q.id + "/caption-style", { style });
      expect(q.cues[0].style).toEqual(style);
      expect(q.cues[0].text).toBe("明确标注的模拟语音结果");
      q = await call("/projects/" + q.id + "/undo", {});
      expect(q.cues[0].style).toBeUndefined();
      q = await call("/projects/" + q.id + "/redo", {});
      expect(q.cues[0].style?.position).toBe("top");
      const rendered = await call("/projects/" + q.id + "/export-preview", {
        atMs: 600,
        subtitleMode: "burn-in",
      });
      const plain = await call("/projects/" + q.id + "/export-preview", {
        atMs: 600,
        subtitleMode: "sidecar",
      });
      expect(rendered.image).toMatch(/^data:image\/png;base64,/);
      expect(rendered.image).not.toBe(plain.image);
      expect((await call("/projects/" + q.id)).mutationGeneration).toBe(
        q.mutationGeneration,
      );
      await call("/projects/" + q.id + "/export", { subtitleMode: "burn-in" });
      q = await waitForDone(q.id);
      expect(q.jobs.at(-1)?.state).toBe("completed");
      expect(
        await fs.readFile(
          q.deliverables[0].path.replace(/\.mp4$/, ".srt"),
          "utf8",
        ),
      ).toContain("明确标注的模拟语音结果");
      settings.dataScope.providerPermissions!.compatible.audio = false;
      await call("/settings", settings);
      await expect(prepare()).rejects.toThrow();
      expect(requests).toBe(1);
    } finally {
      await call("/settings", original);
      await new Promise<void>((r) => supplier.close(() => r()));
    }
  }, 30000);
  it("服务授权经真实设置 API 落盘重开；非法设置与保存失败不改变生效权限", async () => {
    const original = structuredClone(service.store.settings);
    const denied = { text: false, audio: false, frames: false, video: false };
    try {
      const next = {
        ...original,
        dataScope: withProviderPermissions(original.dataScope, {
          openai: { ...denied, audio: true },
          compatible: { ...denied, text: true },
        }),
      };
      await call("/settings", next);
      const reopened = new Store(service.store.directory);
      await reopened.init();
      expect(
        providerPermissions(reopened.settings.dataScope, "openai"),
      ).toEqual({ ...denied, audio: true });
      expect(
        providerPermissions(reopened.settings.dataScope, "compatible").audio,
      ).toBe(false);
      expect(
        providerPermissions(
          (await call("/bootstrap")).settings.dataScope,
          "openai",
        ).text,
      ).toBe(false);
      const disk = await fs.readFile(
        path.join(service.store.directory, "settings.json"),
        "utf8",
      );
      const invalid = structuredClone(next);
      invalid.dataScope.providerPermissions!.unknown = {
        ...denied,
        frames: true,
      };
      await expect(call("/settings", invalid)).rejects.toThrow(/未登记/);
      expect(
        await fs.readFile(
          path.join(service.store.directory, "settings.json"),
          "utf8",
        ),
      ).toBe(disk);
      const unsaved = structuredClone(next);
      unsaved.dataScope.providerPermissions!.openai.text = true;
      const settingsFile = path.join(service.store.directory, "settings.json");
      const backup = settingsFile + ".test-backup";
      await fs.rename(settingsFile, backup);
      await fs.mkdir(settingsFile);
      try {
        await expect(call("/settings", unsaved)).rejects.toThrow(
          /保存服务设置失败/,
        );
      } finally {
        await fs.rmdir(settingsFile);
        await fs.rename(backup, settingsFile);
      }
      expect(
        providerPermissions(service.store.settings.dataScope, "openai").text,
      ).toBe(false);
      expect(
        await fs.readFile(
          path.join(service.store.directory, "settings.json"),
          "utf8",
        ),
      ).toBe(disk);
    } finally {
      await call("/settings", original);
    }
  });
  it("启动信息包含 Gateway 的任务配置状态，不把缺失模型报告为可用", async () => {
    const boot = await call("/bootstrap");
    expect(boot.aiTextTasks.plan).toMatchObject({
      providerId: "openai",
      ready: false,
      code: "model",
    });
    expect(boot.aiTextTasks.script.ready).toBe(false);
    expect(boot.aiTextTasks.translate.ready).toBe(false);
    expect(JSON.stringify(boot.aiTextTasks)).not.toMatch(/Bearer|api[_-]?key/i);
  });
  it("拒绝无会话和跨站 API 请求", async () => {
    expect((await fetch(service.url + "/api/bootstrap")).status).toBe(401);
    expect(
      (
        await fetch(service.url + "/api/session", {
          headers: {
            "X-Jingxu-Client": "desktop-v1",
            Origin: "https://untrusted.example",
          },
        })
      ).status,
    ).toBe(400);
  });
  it("创建工程并探测实际导入视频、读取范围", async () => {
    p = await call("/projects", {
      name: "真实导入测试",
      mode: "edit",
      aspect: "16:9",
    });
    const upload = await fetch(
      service.url + "/api/projects/" + p.id + "/upload?name=source.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(fixture),
      },
    );
    expect(upload.ok).toBe(true);
    const preview = await upload.json();
    expect(preview.kind).toBe("operation-preview");
    expect(preview.after.assets).toHaveLength(1);
    expect((await call("/projects/" + p.id)).assets).toHaveLength(0);
    expect(
      JSON.parse(
        await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
      ).clips,
    ).toHaveLength(0);
    p = await confirmPreview(preview);
    const edl = await call("/projects/" + p.id + "/edl");
    expect(edl.schema).toBe("ai-auto-studio/edl@1");
    expect(edl.clips).toEqual(p.clips);
    expect(edl.assets[0]).not.toHaveProperty("path");
    expect(p.assets[0].durationMs).toBeCloseTo(3000, -2);
    expect(p.assets[0].hasAudio).toBe(true);
    expect(p.assets[0].sampleRate).toBe(48000);
    expect(p.assets[0].bitrate).toBeGreaterThan(0);
    expect(p.assets[0].contentSha256).toBe(
      createHash("sha256").update(fixture).digest("hex"),
    );
    const range = await fetch(
      service.url + "/api/projects/" + p.id + "/media?id=" + p.assets[0].id,
      { headers: { Authorization: "Bearer " + token, Range: "bytes=0-99" } },
    );
    expect(range.status).toBe(206);
    expect((await range.arrayBuffer()).byteLength).toBe(100);
  });
  it("取消真实视频导入清理副本；确认接口拒绝客户端篡改命令", async () => {
    const q: Project = await call("/projects", {
      name: "导入取消验证",
      mode: "edit",
      aspect: "16:9",
    });
    const upload = await fetch(
      service.url + "/api/projects/" + q.id + "/upload?name=cancel.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(fixture),
      },
    );
    const preview = await upload.json();
    expect(preview.after.clips).toHaveLength(1);
    expect((await call("/projects/" + q.id)).clips).toHaveLength(0);
    const bad = await fetch(
      service.url + "/api/projects/" + q.id + "/confirm-operation",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewId: preview.id,
          commands: [{ type: "delete", clipId: "anything" }],
        }),
      },
    );
    expect(bad.status).toBe(400);
    await call("/projects/" + q.id + "/discard-operation", {
      previewId: preview.id,
    });
    expect(await fs.readdir(path.join(q.directory, "imports"))).toHaveLength(0);
    expect(await fs.readdir(path.join(q.directory, "thumbnails"))).toHaveLength(
      0,
    );
    expect((await call("/projects/" + q.id)).assets).toHaveLength(0);
    expect(await fs.readFile(path.join(root, "source.mp4"))).toEqual(fixture);
    const missing = await fetch(
      service.url + "/api/projects/" + q.id + "/confirm-operation",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ previewId: preview.id }),
      },
    );
    expect(missing.status).toBe(409);
    expect((await missing.json()).code).toBe("preview_missing");
  });
  it("协议 v2 EDL 与真实预览画面来自暂存状态，确认前不写工程", async () => {
    const edl = await call("/v1/projects/" + p.id + "/edl");
    expect(edl.schemaVersion).toBe("2.0.0");
    const response = await fetch(
      service.url + "/api/projects/" + p.id + "/edit",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          commands: [
            { type: "setCrop", clipId: p.clips[0].id, cropX: 0, cropY: 0 },
          ],
          label: "画面构图预览",
        }),
      },
    );
    const preview = await response.json();
    expect(preview.status).toBe("pending");
    expect(preview.steps.length).toBeGreaterThan(0);
    const frames = await call("/projects/" + p.id + "/preview-frames", {
      previewId: preview.id,
    });
    expect(frames.before.width).toBe(960);
    for (const side of ["before", "after"]) {
      const image = await fetch(service.url + frames[side].url, {
        headers: { Authorization: "Bearer " + token },
      });
      expect(image.headers.get("content-type")).toBe("image/jpeg");
      expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(100);
    }
    expect((await call("/projects/" + p.id)).clips[0].cropX).toBe(0.5);
    await call("/projects/" + p.id + "/discard-operation", {
      previewId: preview.id,
    });
    expect(await fs.readdir(path.join(p.directory, "previews"))).toHaveLength(
      0,
    );
  });
  it("真实 SRT 导入与分割、撤销、重做联动", async () => {
    const upload = await fetch(
      service.url + "/api/projects/" + p.id + "/upload?name=dialogue.srt",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: "1\n00:00:00,500 --> 00:00:02,500\n这是真实导入的字幕\n",
      },
    );
    p = await confirmPreview(await upload.json());
    expect(p.cues[0].clipId).toBe(p.clips[0].id);
    p = await call("/projects/" + p.id + "/edit", {
      commands: [
        { type: "split", clipId: p.clips[0].id, atMs: 1500, rightId: "right" },
      ],
      label: "分割",
    });
    expect(p.cues).toHaveLength(2);
    expect(p.history.at(-1)?.operations?.[0].operationId).toMatch(
      /^operation_[a-f0-9]{20}$/,
    );
    p = await call("/projects/" + p.id + "/undo", {});
    expect(p.clips).toHaveLength(1);
    expect(p.cues).toHaveLength(1);
    p = await call("/projects/" + p.id + "/redo", {});
    expect(p.clips).toHaveLength(2);
  });
  it("实际 App 的 Go 原子批次失败不部分提交，也不落盘", async () => {
    const before = await fs.readFile(
      path.join(p.directory, "project.json"),
      "utf8",
    );
    const response = await fetch(
      service.url + "/api/projects/" + p.id + "/edit",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          label: "失败批次验证",
          commands: [
            { type: "setVolume", clipId: p.clips[0].id, volume: 0.2 },
            { type: "move", clipId: "missing", timelineInMs: 0 },
          ],
        }),
      },
    );
    expect(response.ok).toBe(false);
    expect((await response.json()).code).toBe("edit_input");
    expect(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    ).toBe(before);
    expect((await call("/projects/" + p.id)).clips).toEqual(p.clips);
  });
  it("确认一次后连续执行规则剪辑方案并保存", async () => {
    service.store.settings.animationMs = 0;
    p = await call("/projects/" + p.id + "/plan", {
      goal: "剪成2秒",
      durationMs: 2000,
      useAI: false,
    });
    expect(p.plans.at(-1)?.approved).toBe(false);
    await call("/projects/" + p.id + "/start", {});
    p = await waitForDone(p.id);
    expect(p.execution.phase).toBe("completed");
    expect(p.clips.reduce((s, c) => s + c.sourceOutMs - c.sourceInMs, 0)).toBe(
      2000,
    );
    const saved = JSON.parse(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    );
    expect(saved.execution.phase).toBe("completed");
  });
  it("相对工作目录经 Go FFmpeg 导出 MP4 和 SRT，探测画幅音频与时长", async () => {
    await call("/projects/" + p.id + "/export", {});
    p = await waitForDone(p.id);
    expect(p.jobs.at(-1)?.error).toBeUndefined();
    expect(p.deliverables).toHaveLength(1);
    expect(path.basename(p.deliverables[0].path)).toMatch(
      /^成片-export_[a-f0-9]{20}\.mp4$/,
    );
    const out = await probe(p.deliverables[0].path, "output.mp4");
    expect(out.hasAudio).toBe(true);
    expect(out.width).toBe(1920);
    expect(out.height).toBe(1080);
    expect(Math.abs(out.durationMs - 2000)).toBeLessThan(180);
    expect(
      await fs.readFile(
        p.deliverables[0].path.replace(/\.mp4$/, ".srt"),
        "utf8",
      ),
    ).toContain("这是真实导入的字幕");
  });
  it("App 取消 Go 渲染后清理临时文件；缺失素材失败不发布成片或损坏源文件", async () => {
    let q: Project = await call("/projects", {
      name: "Go 导出取消验证",
      mode: "edit",
      aspect: "16:9",
    });
    const uploaded = await fetch(
      service.url + "/api/projects/" + q.id + "/upload?name=cancel-export.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(fixture),
      },
    );
    q = await confirmPreview(await uploaded.json());
    await call("/projects/" + q.id + "/export", {});
    // Wait for the Go-owned temporary directory: this cancels actual media
    // execution rather than merely testing an abort before submission.
    for (let i = 0; i < 200; i++) {
      if (
        (await fs.readdir(q.directory)).some((f) =>
          f.startsWith(".render-native-"),
        )
      )
        break;
      if (i === 199) throw new Error("Go render never started");
      await new Promise((r) => setTimeout(r, 10));
    }
    await call("/projects/" + q.id + "/cancel-export", {});
    q = await waitForDone(q.id);
    expect(q.jobs.at(-1)?.state).toBe("cancelled");
    expect(q.deliverables).toHaveLength(0);
    expect(
      (await fs.readdir(q.directory)).filter((f) =>
        f.startsWith(".render-native-"),
      ),
    ).toEqual([]);
    expect(await fs.readdir(path.join(q.directory, "exports"))).toEqual([]);
    const source = q.assets[0].path;
    expect(await fs.readFile(source)).toEqual(fixture);
    await fs.rename(source, source + ".test-backup");
    try {
      await call("/projects/" + q.id + "/export", {});
      q = await waitForDone(q.id);
      expect(q.jobs.at(-1)?.state).toBe("failed");
      expect(q.jobs.at(-1)?.error).toMatch(/素材缺失/);
      expect(q.deliverables).toHaveLength(0);
    } finally {
      await fs.rename(source + ".test-backup", source);
    }
    expect(await fs.readFile(path.join(root, "source.mp4"))).toEqual(fixture);
  });
  it("重开工程仍保留剪辑结果及导出，错误素材不留下半成品", async () => {
    const { Store } = await import("../src/server/store.js");
    const reopened = new Store(path.join(root, "workspace"));
    await reopened.init();
    expect(reopened.get(p.id).clips).toHaveLength(2);
    expect(reopened.get(p.id).deliverables).toHaveLength(1);
    const previous = await fs.readdir(path.join(p.directory, "imports"));
    const failed = await fetch(
      service.url + "/api/projects/" + p.id + "/upload?name=broken.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: "not a video",
      },
    );
    expect(failed.ok).toBe(false);
    expect(await fs.readdir(path.join(p.directory, "imports"))).toEqual(
      previous,
    );
  });
  it("素材复用、复制关联字幕、淡入和真实波形可用", async () => {
    let q: Project = await call("/projects", {
      name: "编辑交互验证",
      mode: "edit",
      aspect: "9:16",
    });
    const upload = await fetch(
      service.url + "/api/projects/" + q.id + "/upload?name=interaction.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: new Uint8Array(fixture),
      },
    );
    q = await confirmPreview(await upload.json());
    q = await call("/projects/" + q.id + "/add-cue", {
      text: "复制时保留字幕",
      startMs: 200,
      durationMs: 1000,
    });
    q = await call("/projects/" + q.id + "/duplicate", {
      clipId: q.clips[0].id,
    });
    expect(q.clips).toHaveLength(2);
    expect(q.cues).toHaveLength(2);
    expect(q.cues[0].groupId).not.toBe(q.cues[1].groupId);
    expect(q.cues[1].clipId).toBe(q.clips[1].id);
    q = await call("/projects/" + q.id + "/edit", {
      commands: [
        {
          type: "setTransition",
          clipId: q.clips[0].id,
          transition: { type: "fade", durationMs: 500 },
        },
      ],
      label: "淡入",
    });
    expect(q.clips[0].transitionIn?.durationMs).toBe(500);
    q = await call("/projects/" + q.id + "/append", {
      assetId: q.assets[0].id,
    });
    expect(q.clips).toHaveLength(3);
    expect(q.clips[2].timelineInMs).toBe(6000);
    const response = await fetch(
      service.url + "/api/projects/" + q.id + "/waveform?id=" + q.assets[0].id,
      { headers: { Authorization: "Bearer " + token } },
    );
    expect(response.ok).toBe(true);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });
  it("实际 AVI/FLAC 可导入、探测并通过 Go 导出，元数据与内容哈希持久保留", async () => {
    for (const extension of ["avi", "flac"]) {
      const input = path.join(root, "format-fixture." + extension);
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        path.join(root, "source.mp4"),
        "-t",
        "1",
      ];
      args.push(
        ...(extension === "avi"
          ? ["-c:v", "mpeg4", "-c:a", "pcm_s16le"]
          : ["-vn", "-c:a", "flac"]),
        input,
      );
      await run(binaries.ffmpeg, args);
      const bytes = await fs.readFile(input);
      let q: Project = await call("/projects", {
        name: "格式验证 " + extension,
        mode: "edit",
        aspect: "16:9",
      });
      const upload = await fetch(
        service.url +
          "/api/projects/" +
          q.id +
          "/upload?name=fixture." +
          extension,
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: new Uint8Array(bytes),
        },
      );
      expect(upload.ok).toBe(true);
      q = await confirmPreview(await upload.json());
      expect(q.assets[0].contentSha256).toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
      expect(q.assets[0].sampleRate).toBe(48000);
      expect(q.assets[0].kind).toBe(extension === "avi" ? "video" : "audio");
      if (extension === "avi") {
        await call("/projects/" + q.id + "/export", {});
        q = await waitForDone(q.id);
        expect(q.jobs.at(-1)?.state).toBe("completed");
        expect(
          (await probe(q.deliverables[0].path, "converted.mp4")).videoCodec,
        ).toBe("h264");
      }
      const reopened = new Store(service.store.directory);
      await reopened.init();
      expect(reopened.get(q.id).assets[0].contentSha256).toBe(
        q.assets[0].contentSha256,
      );
    }
  });
});

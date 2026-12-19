import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyCrossProjectExportPackage({ base, log, source, ffprobe, token }) {
  const motion = async (route, body, headers = {}) => {
    if (route === "upload-media" && body?.dataBase64) {
      const response = await fetch(base + "/__motion/upload-media", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/octet-stream",
          "X-Motion-File-Name": encodeURIComponent(String(body.name || "upload.bin")),
        },
        body: Buffer.from(String(body.dataBase64), "base64"),
      });
      const data = await response.json();
      assert(response.ok, data.error || route);
      return data;
    }
    const response = await fetch(base + "/__motion/" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert(response.ok, data.error || route);
    return data;
  };
  const asset = await motion("upload-media", { name: "系列片.mp4", dataBase64: source.toString("base64") });
  const project = async (title, width, height, sourceStart) => {
    const timeline = {
      title, width, height, fps: 30, durationSec: 1.5,
      mediaTrack: [{ id: "shot", type: "video", src: asset.url, start: 0, end: 1.5, sourceStart }],
      subtitleTrack: [{ id: "caption", text: title, start: 0.1, end: 1.1 }],
    };
    const created = await motion("projects", { title, timeline });
    const target = {
      projectId: created.project.id,
      timelineTag: (await motion("timeline")).tag,
    };
    return { target, timeline };
  };
  const first = await project("第一期 · 横版", 1280, 720, 0);
  const second = await project("第二期 · 竖版", 720, 1280, 1.25);
  const active = await motion("projects");
  const read = async ({ projectId, timelineTag }) =>
    motion("exports/timeline?projectId=" + encodeURIComponent(projectId), undefined, { "If-Match": timelineTag });
  assert.equal((await read(first.target)).timeline.subtitleTrack[0].text, first.timeline.title);
  assert.equal((await read(second.target)).timeline.subtitleTrack[0].text, second.timeline.title);

  const queue = (input) => evaluateInstalledWorkbench({ base, log }, (input) =>
    window.autoStudioDesktop.changeBatchExportQueue(input), input);
  const enqueue = async ({ target, timeline }, fps) => {
    const jobs = await queue({ action: "add", title: timeline.title, target, resolution: "720p", fps, lufsTarget: -16 });
    return jobs.at(-1);
  };
  const exportProject = (target, fps, queueId) => evaluateInstalledWorkbench({ base, log }, async (input) => {
    try {
      return await window.autoStudioDesktop.renderProjectMp4(input.target, {
        resolution: "720p", fps: input.fps, queueId: input.queueId,
      });
    } catch (error) {
      return { error: error.message };
    }
  }, { target, fps, queueId });
  assert.match((await exportProject(first.target, 24)).error, /工程已更新/);
  const outputs = [];
  for (const [job, fps] of [[first, 24], [second, 30]]) {
    const queued = await enqueue(job, fps);
    const mp4 = await exportProject(job.target, fps, queued.id);
    assert(mp4?.ok && mp4.quality?.decodable, JSON.stringify(mp4));
    assert.equal(path.basename(path.dirname(path.dirname(mp4.outputPath))), job.target.projectId);
    const file = JSON.parse(execFileSync(ffprobe, [
      "-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", mp4.outputPath,
    ], { encoding: "utf8" })).streams[0];
    assert.deepEqual([file.codec_name, file.width, file.height, file.r_frame_rate],
      ["h264", job.timeline.width, job.timeline.height, fps + "/1"]);
    outputs.push([file.width, file.height, fps]);
    assert.equal((await motion("projects")).activeProjectId, active.activeProjectId);
    assert.equal((await motion("timeline")).tag, second.target.timelineTag);
  }
  const pending = await enqueue(second, 24);
  const stale = await enqueue(first, 24);
  await motion("projects/switch", { id: first.target.projectId });
  await motion("timeline", { timeline: { ...first.timeline, title: "已更新第一期" } });
  await motion("projects/switch", { id: second.target.projectId });
  const refresh = await evaluateInstalledWorkbench({ base, log }, () => {
    setTimeout(() => location.reload(), 50);
    return performance.timeOrigin;
  });
  const refreshDeadline = Date.now() + 15000;
  while (true) {
    const started = await evaluateInstalledWorkbench({ base, log }, () => performance.timeOrigin);
    if (started !== refresh) break;
    assert(Date.now() < refreshDeadline, "Workbench did not reload");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const afterReload = await queue({ action: "list" });
  assert.equal(afterReload.find(({ id }) => id === pending.id).status, "queued");
  assert.equal(afterReload.filter(({ status }) => status === "done").length, 2);
  assert.match((await exportProject(first.target, 24, stale.id)).error, /工程已更新/);
  const logItems = (await motion("provenance")).logs;
  for (const { target } of [first, second]) {
    assert(logItems.some(({ projectId, meta }) =>
      projectId === target.projectId && meta?.state === "done" && meta.timelineTag === target.timelineTag));
  }
  assert(logItems.some(({ projectId, meta }) => projectId === first.target.projectId && meta?.state === "failed"));
  const saved = await queue({ action: "list" });
  const completed = saved.filter(({ status }) => status === "done");
  for (const job of completed) {
    const bytes = await fs.readFile(job.outputPath);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), job.sha256);
  }
  assert.equal(saved.find(({ id }) => id === stale.id).status, "failed");
  return { outputs, activeProjectPreserved: true, rejectedStale: true, logsScoped: true,
    survivedReload: true, pending, completed, staleId: stale.id };
}

export async function resumeCrossProjectExportPackage({ base, log, ffprobe, previous }) {
  const result = await evaluateInstalledWorkbench({ base, log }, async ({ pending, completed, staleId }) => {
    const until = async (probe, message) => {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const value = await probe();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(message);
    };
    const jobs = () => window.autoStudioDesktop.changeBatchExportQueue({ action: "list" });
    const before = await until(async () => {
      const stored = await jobs();
      return stored.find(({ id }) => id === pending.id)?.status === "queued" && stored;
    }, "Pending export did not survive application restart");
    for (const job of completed) {
      if (before.find(({ id }) => id === job.id)?.sha256 !== job.sha256) throw new Error("Completed receipt changed");
    }
    if (!before.find(({ id }) => id === staleId)?.error.includes("工程已更新")) throw new Error("Stale error was lost");

    const button = (root, title) => [...(root?.querySelectorAll("button:not(:disabled)") ?? [])]
      .find((node) => node.textContent.trim() === title);
    const recent = await until(() => [...document.querySelectorAll("button.motion-home-recent:not(:disabled)")]
      .find((node) => node.textContent.includes(pending.title)), "Missing recent project");
    recent.click();
    const menu = await until(() => [...document.querySelectorAll("details > summary")]
      .find((node) => node.textContent.includes("更多")), "Missing workbench menu");
    menu.click();
    (await until(() => button(menu.parentElement, "批量与日志"), "Missing export queue button")).click();
    const panel = () => document.querySelector('[aria-label="导出队列"]');
    const start = await until(() => button(panel(), "启动队列"), "Missing restored queue");
    if (!panel().textContent.includes("排队中") || !panel().textContent.includes("已完成")) throw new Error("Queue UI lost state");
    start.click();
    const saved = await until(async () => {
      const job = (await jobs()).find(({ id }) => id === pending.id);
      if (job?.status === "failed") throw new Error(job.error);
      return job?.status === "done" && job;
    }, "Resume did not render queued export");
    await until(() => panel().textContent.includes("已完成") &&
      Array.from(panel().querySelectorAll("button")).filter((node) => node.textContent === "打开所在位置").length === 3,
      "Resume did not refresh the queue UI");
    return saved;
  }, previous);
  const video = JSON.parse(execFileSync(ffprobe, [
    "-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", result.outputPath,
  ], { encoding: "utf8" })).streams[0];
  assert.deepEqual([video.codec_name, video.width, video.height, video.r_frame_rate], ["h264", 720, 1280, "24/1"]);
  assert.notEqual(result.outputPath, previous.completed[1].outputPath);
  assert.equal(createHash("sha256").update(await fs.readFile(result.outputPath)).digest("hex"), result.sha256);
  for (const job of previous.completed) {
    assert.equal(createHash("sha256").update(await fs.readFile(job.outputPath)).digest("hex"), job.sha256);
  }
  assert.deepEqual((await fs.readdir(path.dirname(result.outputPath))).filter((name) => name.endsWith(".mp4")).sort(),
    [path.basename(result.outputPath), path.basename(previous.completed[1].outputPath)].sort());
  const { outputs, activeProjectPreserved, rejectedStale, logsScoped, survivedReload } = previous;
  return { outputs, activeProjectPreserved, rejectedStale, logsScoped, survivedReload, resumedAfterRestart: true };

}

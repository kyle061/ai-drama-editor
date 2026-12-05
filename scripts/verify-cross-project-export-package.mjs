import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyCrossProjectExportPackage({ base, log, source, ffprobe }) {
  const motion = async (route, body, headers = {}) => {
    const response = await fetch(base + "/__motion/" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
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
    const mp4 = await exportProject(job.target, fps, "job_" + randomUUID());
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
  await motion("projects/switch", { id: first.target.projectId });
  await motion("timeline", { timeline: { ...first.timeline, title: "已更新第一期" } });
  await motion("projects/switch", { id: second.target.projectId });
  assert.match((await exportProject(first.target, 24, "job_" + randomUUID())).error, /工程已更新/);
  const logItems = (await motion("provenance")).logs;
  for (const { target } of [first, second]) {
    assert(logItems.some(({ projectId, meta }) =>
      projectId === target.projectId && meta?.state === "done" && meta.timelineTag === target.timelineTag));
  }
  assert(logItems.some(({ projectId, meta }) => projectId === first.target.projectId && meta?.state === "failed"));
  return { outputs, activeProjectPreserved: true, rejectedStale: true, logsScoped: true };
}

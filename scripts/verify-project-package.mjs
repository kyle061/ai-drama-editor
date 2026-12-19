import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyProjectPackage({ base, log, directory, ffmpeg, token }) {
  const referenceDir = path.join(directory, "工程原始素材");
  await fs.mkdir(referenceDir);
  const fixtures = [
    { name: "初稿.mp4", color: "red", frequency: 440, sourceStart: 0.25 },
    { name: "新版.mp4", color: "blue", frequency: 660, sourceStart: 0.5 },
  ];
  for (const { name, color, frequency } of fixtures) {
    execFileSync(ffmpeg, [
      "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=320x180:r=24:d=3`,
      "-f", "lavfi", "-i", `sine=frequency=${frequency}:sample_rate=48000:duration=3`,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(referenceDir, name),
    ], { stdio: "pipe" });
  }
  const origin = base + "/__motion/";
  async function motion(route, body, headers = {}) {
    const response = await fetch(origin + route, {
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
  }

  const { linked } = await motion("link-folder", { folderPath: referenceDir });
  const code = "return { x: progress < 0.5 ? 28 : 72, y: params.y, text: params.text };";
  const timeline = ({ name, sourceStart }, caption) => {
    const src = linked.find((asset) => asset.name === name).url;
    return {
      title: "安装包迁移样片", width: 1280, height: 720, fps: 24, durationSec: 2,
      mediaTrack: [{ id: "scene", type: "video", src, start: 0, end: 2, sourceStart }],
      audioTracks: [{ id: "voice", role: "voice", linkedMediaId: "scene", src, start: 0, end: 2, sourceStart }],
      subtitleTrack: [{
        id: "caption", start: 0.25, end: 1.5, text: caption,
        words: [{ text: caption, start: 0.25, end: 1.5 }],
      }],
      canvasOverlays: [{ id: "code", type: "customCode", start: 0, end: 2, code, text: "ClipForge" }],
    };
  };
  const archived = timeline(fixtures[0], "初稿对白");
  const current = timeline(fixtures[1], "新版对白");
  const sourceProject = await motion("projects", { title: archived.title, timeline: archived });
  const sourceId = sourceProject.project.id;
  const initial = await motion("timeline");
  const checkpoint = await motion("snapshots", {
    projectId: sourceId, timelineTag: initial.tag, reason: "初稿剪辑",
  });

  const render = async (projectId, timelineTag, label) => {
    const result = await evaluateInstalledWorkbench({ base, log }, ({ target, outputPath }) =>
      window.autoStudioDesktop.renderMp4({
        target, outputPath, aspect: "16:9", resolution: "720p", fps: 24,
        burnInSubtitles: true, includeAudio: true, inspect: true,
      }), { target: { projectId, timelineTag }, outputPath: path.join(directory, label + ".mp4") });
    assert(result?.ok && result.quality?.decodable && result.quality.hasAudio, JSON.stringify(result));
    assert.equal(result.frames, 48);
    assert.deepEqual([result.quality.width, result.quality.height], [1280, 720]);
    return result.outputPath;
  };
  const before = await render(sourceId, initial.tag, "version-before");
  const currentSaved = await motion("timeline", { timeline: current, reason: "换为新版镜头" });
  assert.equal((await motion("timeline")).tag, currentSaved.tag);
  const exported = await motion("project-packages/export", {
    projectId: sourceId, includeVersions: true,
  }, { "If-Match": currentSaved.tag });
  const download = await fetch(origin + "project-packages/download/" + exported.id);
  assert.equal(download.status, 200);
  const zip = Buffer.from(await download.arrayBuffer());
  const preview = () => fetch(origin + "project-packages/preview", {
    method: "POST", headers: { "Content-Type": "application/zip" }, body: zip,
  }).then(async (response) => {
    const result = await response.json();
    assert(response.ok, result.error);
    return result;
  });
  await fs.rename(referenceDir, path.join(directory, "临时移出素材"));
  assert.equal((await fetch(base + archived.mediaTrack[0].src)).status, 404);
  const inspected = await preview();
  assert.equal(inspected.nameConflict, true);
  assert.deepEqual(inspected.media.map(({ name }) => name).sort(), ["初稿.mp4", "新版.mp4"].sort());
  assert(inspected.versions.some(({ id, reason }) => id === checkpoint.id && reason === checkpoint.reason));
  await motion("project-packages/discard", { id: inspected.id });
  assert.equal((await motion("timeline")).tag, currentSaved.tag);
  const reviewed = await preview();
  const imported = await motion("project-packages/import", { id: reviewed.id });
  const importedId = imported.project.id;
  assert.notEqual(importedId, sourceId);
  assert.equal(imported.project.title, "安装包迁移样片（导入 1）");
  assert.equal((await motion("timeline")).tag, currentSaved.tag);
  await motion("projects/switch", { id: importedId });
  const comparison = await motion("snapshots?compare=" + checkpoint.id);
  const [oldClip] = comparison.saved.mediaTrack;
  const [newClip] = comparison.current.mediaTrack;
  assert.notEqual(oldClip.src, newClip.src);
  assert.notEqual(oldClip.src, archived.mediaTrack[0].src);
  assert.deepEqual([oldClip.sourceStart, newClip.sourceStart], [0.25, 0.5]);
  for (const [project, name] of [[comparison.saved, "初稿.mp4"], [comparison.current, "新版.mp4"]]) {
    const media = await fetch(base + project.mediaTrack[0].src);
    assert(media.ok);
    const sha = createHash("sha256").update(Buffer.from(await media.arrayBuffer())).digest("hex");
    assert.equal(sha, reviewed.media.find((item) => item.name === name).sha256);
  }
  assert.equal(comparison.snapshot.projectId, importedId);
  assert.equal(comparison.snapshot.createdAt, checkpoint.createdAt);
  assert.equal(comparison.saved.audioTracks[0].linkedMediaId, oldClip.id);
  assert.equal(comparison.current.audioTracks[0].linkedMediaId, newClip.id);
  assert.deepEqual(comparison.saved.subtitleTrack[0].words, archived.subtitleTrack[0].words);
  assert.equal(comparison.saved.canvasOverlays[0].code, code);
  assert.equal(comparison.current.canvasOverlays[0].code, code);
  const restored = await motion("snapshots/restore", comparison.restore);
  assert.equal(restored.timeline.mediaTrack[0].src, oldClip.src);
  const after = await render(importedId, restored.tag, "version-after");
  for (const stream of ["0:v:0", "0:a:0"]) {
    const digest = (file) => execFileSync(ffmpeg, [
      "-v", "error", "-i", file, "-map", stream, "-f", "hash", "-hash", "sha256", "pipe:1",
    ], { encoding: "utf8" });
    assert.equal(digest(before), digest(after), stream);
  }
  await motion("projects/switch", { id: sourceId });
  assert.equal((await motion("timeline")).tag, currentSaved.tag);
  await motion("projects/switch", { id: importedId });
  assert.equal((await motion("timeline")).tag, restored.tag);
  return {
    media: reviewed.media.length, versions: reviewed.versions.length, restoredSourceStart: oldClip.sourceStart,
    videoFrames: 48, pictureDigestMatched: true, audioDigestMatched: true,
  };
}

// Real installed App/Go/FFmpeg acceptance. Explicit synthetic media, no AI.
import assert from "node:assert/strict";
import { verifyOperationExecution } from "./verify-operation-execution-package.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
export async function verifyVideoLayersPackage({
  call,
  context,
  source,
  ffmpeg,
  directory,
}) {
  let p = await call("/projects", {
    name: "画中画 · 明确合成素材验收",
    mode: "edit",
    aspect: "16:9",
  });
  const route = "/projects/" + p.id;
  const upload = async (bytes, name) => {
    const r = await fetch(
      context().base +
        "/api" +
        route +
        "/upload?name=" +
        encodeURIComponent(name),
      {
        method: "POST",
        headers: { Authorization: "Bearer " + context().token },
        body: bytes,
      },
    );
    const v = await r.json();
    assert(r.ok, v.error);
    p = await call(route + "/confirm-operation", { previewId: v.id });
  };
  await upload(source, "main-fixture.mp4");
  const main = p.clips[0].id;
  const png = execFileSync(ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=160x90",
    "-frames:v",
    "1",
    "-f",
    "image2pipe",
    "-c:v",
    "png",
    "pipe:1",
  ]);
  await upload(png, "synthetic-overlay.png");
  const overlay = p.clips.find((c) => c.id !== main).id;
  const baseline = JSON.stringify(p.clips);
  const commands = [
    {
      type: "setVideoLayout",
      clipId: overlay,
      videoLayer: 1,
      box: { x: 1200, y: 100, w: 640, h: 360 },
    },
    { type: "trim", clipId: overlay, sourceOutMs: 1000, ripple: false },
    { type: "move", clipId: overlay, timelineInMs: 500, ripple: false },
  ];
  let preview = await call(route + "/edit", {
    commands,
    label: "画面叠加验收",
  });
  assert.equal(preview.operations.length, 3);
  assert.equal(JSON.stringify((await call(route)).clips), baseline);
  await call(route + "/discard-operation", { previewId: preview.id });
  assert.equal(JSON.stringify((await call(route)).clips), baseline);
  preview = await call(route + "/edit", { commands, label: "画面叠加验收" });
  const frames = await call(route + "/preview-frames", {
    previewId: preview.id,
  });
  assert(frames.before.url && frames.after.url);
  assert.equal(frames.after.empty, false);
  p = await call(route + "/confirm-operation", { previewId: preview.id });
  assert.equal(p.clips.find((c) => c.id === overlay).videoLayer, 1);
  assert.equal(p.clips.find((c) => c.id === main).timelineInMs, 0);
  let undo = await call(route + "/undo", {});
  p = await call(route + "/confirm-operation", { previewId: undo.id });
  assert.equal(JSON.stringify(p.clips), baseline);
  undo = await call(route + "/redo", {});
  p = await call(route + "/confirm-operation", { previewId: undo.id });
  const edl = await call(route + "/edl?version=2");
  assert(
    edl.tracks.some(
      (t) => t.id === "track-video-1" && t.clips[0].box.w === 640,
    ),
  );
  p = await call(route);
  assert.equal(p.clips.find((c) => c.id === overlay).box.x, 1200);
  const layoutBaseline = JSON.stringify(p.clips);
  let extra = await call(route + "/overlay", {
    assetId: p.clips.find((c) => c.id === main).assetId,
    atMs: 2000,
  });
  assert.equal(extra.operations.length, 1);
  p = await call(route + "/confirm-operation", { previewId: extra.id });
  assert.equal(p.clips.length, 3);
  assert.equal(p.clips.find((c) => c.id === main).timelineInMs, 0);
  extra = await call(route + "/undo", {});
  p = await call(route + "/confirm-operation", { previewId: extra.id });
  assert.equal(JSON.stringify(p.clips), layoutBaseline);
  const contextBefore = await call(route + "/batch-context");
  extra = await call(route + "/batch-edit", {
    base: contextBefore.base,
    ops: [
      { op: "move", clip: overlay, at: 0.5, track: "top" },
      {
        op: "set",
        clip: overlay,
        field: "box",
        value: { x: 100, y: 100, w: 640, h: 360 },
      },
    ],
  });
  assert.equal(extra.operations.length, 2);
  const layoutExecution = await verifyOperationExecution({
    call,
    route,
    preview: extra,
  });
  p = await call(route + "/confirm-operation", { previewId: extra.id });
  assert.equal(p.clips.find((c) => c.id === overlay).videoLayer, 2);
  extra = await call(route + "/undo", {});
  p = await call(route + "/confirm-operation", { previewId: extra.id });
  assert.equal(JSON.stringify(p.clips), layoutBaseline);
  const currentContext = await call(route + "/batch-context");
  await assert.rejects(
    call(route + "/batch-edit", {
      base: currentContext.base,
      ops: [
        {
          op: "set",
          clip: overlay,
          field: "box",
          value: { x: 0, y: 0, w: 640, h: 360, r: 30 },
        },
      ],
    }),
    /矩形|旋转/,
  );
  await call(route + "/export", { subtitleMode: "sidecar" });
  for (let i = 0; i < 1800; i++) {
    p = await call(route);
    const job = p.jobs.at(-1);
    assert.notEqual(job.state, "failed", job.error);
    if (job.state === "completed") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(p.jobs.at(-1).state, "completed");
  const download = await fetch(
    context().base +
      "/api" +
      route +
      "/download?id=" +
      p.deliverables.at(-1).id,
    { headers: { Authorization: "Bearer " + context().token } },
  );
  assert(download.ok);
  const bytes = Buffer.from(await download.arrayBuffer()),
    file = path.join(directory, "layers-acceptance.mp4");
  await fs.writeFile(file, bytes);
  execFileSync(ffmpeg, ["-v", "error", "-i", file, "-f", "null", "-"]);
  const rgb = execFileSync(ffmpeg, [
    "-v",
    "error",
    "-ss",
    "0.9",
    "-i",
    file,
    "-vf",
    "crop=2:2:1400:200,format=rgb24",
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  assert(
    rgb[0] > 200 && rgb[1] < 40 && rgb[2] < 40,
    "red overlay absent from actual MP4",
  );
  return {
    result: "PASS",
    projectId: p.id,
    modelRequests: 0,
    layerCount: 2,
    overlayAction: true,
    mepBoxAndTrack: true,
    layoutExecution,
    atomicCancelConfirmUndoRedo: true,
    canonicalEdl: true,
    reopened: true,
    exported: true,
    fullDecode: true,
    measuredOverlayPixel: [...rgb.subarray(0, 3)],
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

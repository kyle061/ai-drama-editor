import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyCaptionReviewPackage({ base, log }) {
  const deadline = Date.now() + 15000;
  let target;
  while (!target && Date.now() < deadline) {
    const output = await fs.readFile(log, "utf8");
    const port = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1];
    if (port) {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
      target = targets.find((entry) => entry.type === "page" && entry.url.startsWith(base + "/"));
    }
    if (!target) await delay(200);
  }
  assert(target?.webSocketDebuggerUrl, "Installed workbench render target is unavailable");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Installed caption review timed out")), 90000);
      const finish = (fn, value) => {
        clearTimeout(timeout);
        fn(value);
      };
      socket.addEventListener("error", () => finish(reject, new Error("Installed workbench debug socket failed")), { once: true });
      socket.addEventListener("open", () => socket.send(JSON.stringify({
        id: 1, method: "Runtime.evaluate", params: {
          expression: `(${reviewCaptionFixture.toString()})()`,
          awaitPromise: true, returnByValue: true,
        },
      })), { once: true });
      socket.addEventListener("message", (event) => {
        const data = JSON.parse(event.data);
        if (data.id !== 1) return;
        const error = data.error?.message ?? data.result?.exceptionDetails?.exception?.description;
        if (error) finish(reject, new Error(error));
        else finish(resolve, data.result?.result?.value);
      });
    });
    assert.equal(result?.ok, true, "Packaged inspection did not complete");
    assert.deepEqual(result.quality.captionReview, { requested: 2, captured: 2, scanned: 2 });
    const collisions = result.quality.findings.filter((finding) => finding.code === "caption_text_overlap");
    assert.deepEqual(collisions.map((finding) => finding.startMs), [500], "Wrong caption collision time");
    assert.equal(result.tagUnchanged, true, "Caption review modified the editable project");
    return { scannedFrames: 2, overlapAtMs: 500, projectUnchanged: true };
  } finally {
    socket.close();
  }
}

async function reviewCaptionFixture() {
  const post = async (route, body) => {
    const response = await fetch("/__motion/" + route, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || route + " failed");
    return data;
  };
  const artifact = async (baseline) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    context.fillStyle = "#214465";
    context.fillRect(0, 0, 640, 360);
    context.font = "bold 27px Arial";
    context.textAlign = "center";
    context.fillStyle = "#ffffff";
    context.fillText("LOCAL CAFE HOURS", 320, baseline);
    const png = canvas.toDataURL("image/png").split(",")[1];
    return (await post("upload-media", { name: `caption-fixture-${baseline}.png`, dataBase64: png })).url;
  };
  const covered = await artifact(329);
  const clear = await artifact(78);
  const read = () => fetch("/__motion/timeline").then((response) => response.json());
  const { timeline } = await read();
  await post("timeline", { timeline: {
    ...timeline, title: "Caption review fixture", width: 1280, height: 720, durationSec: 2, fps: 24,
    motionTrack: [], canvasOverlays: [], audioTracks: [], burnInSubtitles: true,
    mediaTrack: [
      { id: "fixture-covered", type: "image", src: covered, start: 0, end: 1 },
      { id: "fixture-clear", type: "image", src: clear, start: 1, end: 2 },
    ],
    subtitleTrack: [
      { id: "fixture-caption-1", text: "A caption must leave important text visible", start: 0, end: 1 },
      { id: "fixture-caption-2", text: "A caption must leave important text visible", start: 1, end: 2 },
    ],
  } });
  const { tag } = await read();
  const { activeProjectId: projectId } = await fetch("/__motion/projects").then((response) => response.json());
  const result = await window.autoStudioDesktop.inspectProjectMp4({ projectId, timelineTag: tag }, {
    resolution: "720p", lufsTarget: -16,
  });
  return { ...result, tagUnchanged: tag === (await read()).tag };
}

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
    assert.deepEqual(result.mixBefore, { startMs: 1500, endMs: 3000, gainDb: -12 });
    assert.equal(result.mixWarningsAfter, 0, "Range mix output remains imbalanced");
    assert.equal(result.audioEditOnly, true, "Range repair modified other project settings");
    return { scannedFrames: 2, overlapAtMs: 500, projectUnchanged: true, mixBefore: result.mixBefore, mixWarningsAfter: 0 };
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
  const rate = 16000;
  const duration = 4.5;
  const frames = rate * duration;
  const wav = new Uint8Array(44 + frames * 2);
  const header = new DataView(wav.buffer);
  for (const [offset, label] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]]) {
    wav.set(new TextEncoder().encode(label), offset);
  }
  header.setUint32(4, wav.length - 8, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, frames * 2, true);
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / rate;
    const amplitude = time >= 1.5 && time < 3 ? 0.48 : 0.12;
    header.setInt16(44 + frame * 2, Math.round(32767 * amplitude * Math.sin(2 * Math.PI * 440 * time)), true);
  }
  const audio = (await post("upload-media", {
    name: "mix-contrast-fixture.wav",
    dataBase64: await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(new Blob([wav], { type: "audio/wav" }));
    }),
  })).url;
  const read = () => fetch("/__motion/timeline").then((response) => response.json());
  const { timeline } = await read();
  await post("timeline", { timeline: {
    ...timeline, title: "Caption and mix review fixture", width: 1280, height: 720, durationSec: duration, fps: 24,
    motionTrack: [], canvasOverlays: [], burnInSubtitles: true,
    audioTracks: [{ id: "fixture-mix", src: audio, role: "sfx", start: 0, end: duration }],
    mediaTrack: [
      { id: "fixture-covered", type: "image", src: covered, start: 0, end: 1 },
      { id: "fixture-clear", type: "image", src: clear, start: 1, end: duration },
    ],
    subtitleTrack: [
      { id: "fixture-caption-1", text: "A caption must leave important text visible", start: 0, end: 1 },
      { id: "fixture-caption-2", text: "A caption must leave important text visible", start: 1, end: 2 },
    ],
  } });
  const baseline = await read();
  const { tag } = baseline;
  const { activeProjectId: projectId } = await fetch("/__motion/projects").then((response) => response.json());
  const result = await window.autoStudioDesktop.inspectProjectMp4({ projectId, timelineTag: tag }, {
    resolution: "720p", lufsTarget: -16,
  });
  const tagUnchanged = tag === (await read()).tag;
  const mix = result.quality?.findings.find((entry) => entry.code === "audio_mix_jump");
  if (!mix) throw new Error("Missing measured mix jump");
  const { revision } = await fetch("/__motion/mep/audit").then((response) => response.json());
  const applied = await fetch("/__motion/mep/apply", {
    method: "POST", headers: { "Content-Type": "application/json", "If-Match": tag, "X-ClipForge-Project": projectId },
    body: JSON.stringify({
      protocolVersion: "mep/1.0", baseRevision: revision, reason: "Balance fixture",
      ops: [{ op: "setMixGain", start: mix.startMs / 1000, end: mix.endMs / 1000, decibels: mix.gainDb }],
    }),
  });
  if (!applied.ok) throw new Error("Measured mix repair could not be saved");
  const edited = await read();
  const { mixGainRanges, ...untouched } = edited.timeline;
  const audioEditOnly = JSON.stringify(untouched) === JSON.stringify(baseline.timeline) && mixGainRanges?.length === 1;
  const after = await window.autoStudioDesktop.inspectProjectMp4({ projectId, timelineTag: edited.tag }, {
    resolution: "720p", lufsTarget: -16,
  });
  if (!after.ok || !after.quality?.decodable) throw new Error("Unable to remeasure repaired mix");
  return {
    ...result, tagUnchanged, audioEditOnly,
    mixBefore: { startMs: mix.startMs, endMs: mix.endMs, gainDb: mix.gainDb },
    mixWarningsAfter: after.quality.findings.filter((finding) => finding.code === "audio_mix_jump").length,
  };
}

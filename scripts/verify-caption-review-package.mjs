import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyCaptionReviewPackage({ base, log, ffmpeg }) {
  const entry = await evaluateInstalledWorkbench({ base, log }, verifyCaptionTools);
  assert.deepEqual(entry, { original: "zh-CN", translation: "English", multiple: ["English", "Español"], polish: false,
    reusedDialog: true, styleShortcut: true, unchanged: true });
  const result = await evaluateInstalledWorkbench({ base, log }, reviewCaptionFixture);
  assert.equal(result?.ok, true, "Packaged inspection did not complete");
  assert.deepEqual(result.quality.captionReview, { requested: 2, captured: 2, scanned: 2 });
  const collisions = result.quality.findings.filter((finding) => finding.code === "caption_text_overlap");
  assert.deepEqual(collisions.map((finding) => finding.startMs), [500], "Wrong caption collision time");
  assert.equal(result.tagUnchanged, true, "Caption review modified the editable project");
  assert.deepEqual(result.mixBefore, { startMs: 5500, endMs: 7000, gainDb: -12 });
  assert.equal(result.mixWarningsAfter, 0, "Range mix output remains imbalanced");
  assert.equal(result.audioEditOnly, true, "Audio repair modified existing tracks or picture");
  assert(Math.abs(result.opening.endMs - 4000) < 100, "Quiet opening was not located");
  assert.equal(result.opening.savedEndMs, result.opening.endMs);
  assert.equal(result.opening.quietWarningsAfter, 0, "Repaired opening is still silent");
  assert.equal(result.opening.rejectedStale, true);
  assert.equal(result.opening.rejectedLocked, true);
  assert.equal(result.opening.restored, true, "Combined repair did not undo in one step");
  const { portrait } = result;
  assert(portrait.ok && portrait.quality.decodable, "4:5 export did not decode");
  assert.deepEqual([portrait.quality.width, portrait.quality.height, portrait.quality.hasAudio], [720, 900, false]);
  assert.equal(portrait.quality.findings.some(({ code }) => code === "audio_missing"), false);
  assert.equal(result.portraitTagUnchanged, true, "Export options changed the source project");
  const rgb = execFileSync(ffmpeg, [
    "-v", "error", "-ss", "0.5", "-i", portrait.outputPath, "-frames:v", "1",
    "-vf", "crop=720:160:0:720", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
  ]);
  assert(rgb.length === 720 * 160 * 3 && rgb[2] > rgb[0] + 25, "Blurred picture padding is missing");
  for (let i = 0; i < rgb.length; i += 3) {
    assert(rgb[i] < 200 || rgb[i + 1] < 200 || rgb[i + 2] < 200, "White subtitle text remained in the silent export");
  }
  return {
    scannedFrames: 2, overlapAtMs: 500, projectUnchanged: true,
    entry,
    mixBefore: result.mixBefore, mixWarningsAfter: 0, opening: result.opening,
    portrait: { width: 720, height: 900, silent: true, blurredPadding: true, subtitleBurnIn: false },
  };
}

async function verifyCaptionTools() {
  const until = async (find, description) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const value = find();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw new Error(description);
  };
  const timelineTag = async () => (await (await fetch("/__motion/timeline", { cache: "no-store" })).json()).tag;
  const before = await timelineTag();
  const menu = await until(() => document.querySelector(".motion-project-menu"), "找不到更多菜单");
  const byName = (root, selector, name) => [...root.querySelectorAll(selector)].find((item) => item.textContent.trim() === name);
  const openFromMenu = (name) => {
    menu.querySelector("summary").click();
    byName(menu, "button", name).click();
  };
  const openDialog = () => document.querySelector('dialog[open][aria-label="AI 字幕生成"]');
  const closeDialog = () => openDialog().querySelector('[aria-label="关闭弹窗"]').click();
  openFromMenu("AI 字幕生成");
  const dialog = await until(openDialog, "更多菜单没有打开字幕生成窗口");
  const original = dialog.querySelector('[aria-label="转写语言"]').value;
  const translation = dialog.querySelector('input[name="caption-translation-language"]:checked').closest("label").textContent.trim();
  const polish = dialog.querySelector('input[name="caption-polish"]').checked;
  byName(dialog, ".caption-language-options label", "Español").querySelector("input").click();
  const multiple = Array.from(dialog.querySelectorAll('input[name="caption-translation-language"]:checked'),
    (input) => input.closest("label").textContent.trim());
  closeDialog();
  const panel = await until(() => document.querySelector(".captions-panel"), "字幕栏没有打开");
  byName(panel, "button", "AI 字幕生成").click();
  const reusedDialog = Boolean(await until(openDialog, "字幕栏没有打开同一个生成窗口"));
  closeDialog();
  openFromMenu("字幕样式");
  const styleShortcut = Boolean(await until(() => panel.querySelector('details[open] [aria-label="字幕预设"]'), "字幕样式没有展开"));
  byName(document, '.motion-left-tabs [role="tab"]', "素材").click();
  return { original, translation, multiple, polish, reusedDialog, styleShortcut, unchanged: (await timelineTag()) === before };
}

async function reviewCaptionFixture() {
  const post = async (route, body) => {
    if (route === "upload-media" && body?.dataBase64) {
      const encoded = atob(String(body.dataBase64));
      const bytes = Uint8Array.from(encoded, (char) => char.charCodeAt(0));
      const response = await fetch("/__motion/upload-media", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Motion-File-Name": encodeURIComponent(String(body.name || "upload.bin")),
        },
        body: bytes,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || route + " failed");
      return data;
    }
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
  const openingDuration = 4;
  const soundDuration = 4.5;
  const duration = openingDuration + soundDuration;
  const frames = rate * soundDuration;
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
    audioTracks: [
      { id: "fixture-mix", src: audio, role: "sfx", start: openingDuration, end: duration },
      { id: "fixture-later-bgm", src: "/__motion/bgm/tech-pulse?duration=4.5", role: "bgm", start: openingDuration, end: duration, volume: 0.03 },
    ],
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
  const opening = result.quality?.findings.find((entry) => entry.code === "audio_quiet_opening");
  if (!opening?.openingMusic) throw new Error("Missing measured opening repair");
  const { revision } = await fetch("/__motion/mep/audit").then((response) => response.json());
  const apply = (timelineTag, batchRevision) => fetch("/__motion/mep/apply", {
    method: "POST", headers: { "Content-Type": "application/json", "If-Match": timelineTag, "X-ClipForge-Project": projectId },
    body: JSON.stringify({
      protocolVersion: "mep/1.0", baseRevision: batchRevision, reason: "Balance fixture",
      ops: [
        { op: "addOpeningMusic", ...opening.openingMusic },
        { op: "setMixGain", start: mix.startMs / 1000, end: mix.endMs / 1000, decibels: mix.gainDb },
      ],
    }),
  });
  const applied = await apply(tag, revision).then((response) => response.json());
  if (!applied.ok) throw new Error(applied.preview?.error || "Measured audio repairs could not be saved");
  const edited = await read();
  const { mixGainRanges, audioTracks, ...untouched } = edited.timeline;
  const { audioTracks: originalAudio, ...original } = baseline.timeline;
  const inserted = audioTracks.at(-1);
  const audioEditOnly = JSON.stringify(untouched) === JSON.stringify(original) && mixGainRanges?.length === 1 &&
    JSON.stringify(audioTracks.slice(0, -1)) === JSON.stringify(originalAudio) && inserted.role === "bgm" &&
    inserted.start === 0 && inserted.fadeInSec > 0 && inserted.fadeOutSec > 0;
  const after = await window.autoStudioDesktop.inspectProjectMp4({ projectId, timelineTag: edited.tag }, {
    resolution: "720p", lufsTarget: -16,
  });
  if (!after.ok || !after.quality?.decodable) throw new Error("Unable to remeasure repaired mix");
  const rejectedStale = (await apply(tag, applied.revision)).status === 409;
  await post("mep/rollback", { id: applied.receipt.id, projectId, timelineTag: edited.tag });
  const restored = (await read()).tag === tag;
  await post("timeline", { timeline: { ...baseline.timeline, lockedTracks: { ...baseline.timeline.lockedTracks, audio: true } } });
  const locked = await read();
  const audit = await fetch("/__motion/mep/audit").then((response) => response.json());
  const rejectedLocked = (await apply(locked.tag, audit.revision)).status === 400 && (await read()).tag === locked.tag;
  await post("timeline", { timeline: baseline.timeline });
  const portrait = await window.autoStudioDesktop.renderProjectMp4({ projectId, timelineTag: tag }, {
    resolution: "720p", aspect: "4:5", fit: "blur", fps: 24, includeAudio: false, burnInSubtitles: false,
  });
  return {
    ...result, tagUnchanged, audioEditOnly, portrait, portraitTagUnchanged: (await read()).tag === tag,
    mixBefore: { startMs: mix.startMs, endMs: mix.endMs, gainDb: mix.gainDb },
    mixWarningsAfter: after.quality.findings.filter((finding) =>
      finding.code === "audio_mix_jump" && finding.startMs < mix.endMs && finding.endMs > mix.startMs).length,
    opening: {
      endMs: opening.endMs, savedEndMs: Math.round(inserted.end * 1000), rejectedStale, rejectedLocked, restored,
      quietWarningsAfter: after.quality.findings.filter((finding) => finding.code === "audio_quiet_opening").length,
    },
  };
}

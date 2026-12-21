import { verifyVideoLayersPackage } from "./verify-video-layers-package.mjs";
import {
  verifyEditorSubtitlesPackage,
  verifyBatchEditingPackage,
} from "./verify-editor-subtitles-package.mjs";
// Package acceptance tooling only. Exercise the installed application API;
// no business logic or model protocol lives in this script.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { openSync, closeSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import ffmpeg from "ffmpeg-static";
import ffprobe from "ffprobe-static";
import { verifyImagePackage } from "./verify-image-package.mjs";
import { verifyScriptNarrationPackage } from "./verify-script-narration-package.mjs";
import { verifyEditorAssistantPackage } from "./verify-editor-assistant-package.mjs";
import { verifyAdminPackage } from "./verify-admin-package.mjs";
import { verifyEditorConversationPackage } from "./verify-editor-conversation-package.mjs";
import { verifyEditorPlanningPackage } from "./verify-editor-planning-package.mjs";
import { verifyMultiRangeAssistantPackage } from "./verify-multi-range-assistant-package.mjs";
import { verifyCaptionReviewPackage } from "./verify-caption-review-package.mjs";
import { verifyMotionMonitorPackage } from "./verify-motion-monitor-package.mjs";
import { verifyFirstDeliveryPackage } from "./verify-first-delivery-package.mjs";
import { verifyProjectHomePackage } from "./verify-project-home-package.mjs";
import { verifyLibraryTabsPackage } from "./verify-library-tabs-package.mjs";
import { verifyDirectorReceiptPackage } from "./verify-director-receipt-package.mjs";
import { verifyExportDeliveryPackage } from "./verify-export-delivery-package.mjs";
import { verifyMediaFitPackage } from "./verify-media-fit-package.mjs";
import { verifyPhotoStoryPackage } from "./verify-photo-story-package.mjs";
import { verifyBeatCutsPackage } from "./verify-beat-cuts-package.mjs";
import { verifyTechIntroPackage } from "./verify-tech-intro-package.mjs";
import { verifyStyleReferencePackage } from "./verify-style-reference-package.mjs";
import { verifyCrossProjectExportPackage, resumeCrossProjectExportPackage } from "./verify-cross-project-export-package.mjs";
import { verifyWorkbenchRecordingPackage } from "./verify-workbench-recording-package.mjs";
import { verifyProjectPackage } from "./verify-project-package.mjs";
import { verifyMotionAssistantPackage } from "./verify-motion-assistant-package.mjs";
import { verifyRetakeReviewPackage } from "./verify-retake-review-package.mjs";
import { verifyPauseReviewPackage } from "./verify-pause-review-package.mjs";
import { evaluateInstalledWorkbench, navigateInstalledWorkbench } from "./installed-workbench.mjs";

const executable = path.resolve(process.argv[2] || "");
assert(process.argv[2], "Pass the installed application executable");
// Direct process startup alone does not prove the packaged macOS resource seal.
if (process.platform === "darwin") {
  assert(executable.endsWith(".app/Contents/MacOS/ClipForge"));
  execFileSync(
    "codesign",
    [
      "--verify",
      "--deep",
      "--strict",
      "--verbose=2",
      path.resolve(executable, "../../.."),
    ],
    { stdio: "pipe" },
  );
}
const resources = process.platform === "darwin"
  ? path.join(path.dirname(executable), "..", "Resources")
  : path.join(path.dirname(executable), "resources");
const coverLicense = await fs.readFile(path.join(resources, "licenses", "pigo.txt"), "utf8");
assert.match(coverLicense, /MIT License[\s\S]*Endre Simo/);
// Windows runners can expose the temp directory under an 8.3 alias.
const tempRoot = process.platform === "win32" ? await fs.realpath(os.tmpdir()) : os.tmpdir();
const directory = await fs.mkdtemp(path.join(tempRoot, "auto-studio-package-"));
let log;
let child;
let launchError;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const delay = () => new Promise((resolve) => setTimeout(resolve, 200));

function launch(logName) {
  log = path.join(directory, logName);
  launchError = undefined;
  const fd = openSync(log, "w");
  try {
    child = spawn(executable, ["--disable-gpu", "--remote-debugging-port=0"], {
      env: {
        ...process.env,
        AUTO_STUDIO_USER_DATA_DIR: path.join(directory, "userData"),
        // Compatibility release keeps creation off by default; acceptance enables
        // it only in this isolated workspace before the subsequent activation.
        AUTO_STUDIO_EDITOR_TASKS: "1",
        AUTO_STUDIO_EDITOR_TRANSCRIPTION: "1",
        AUTO_STUDIO_VIDEO_LAYERS: "1",
      },
      stdio: ["ignore", fd, fd],
    });
    child.on("error", (error) => {
      launchError = error;
    });
  } finally {
    closeSync(fd);
  }
}

async function stopApplication() {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null) throw error;
    }
  } else {
    child.kill();
  }
  await exited;
}

async function discoverApplication() {
  let base;
  let token;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (launchError) throw launchError;
    assert(
      child.exitCode === null,
      "Installed application exited during startup",
    );
    try {
      let ports;
      if (process.platform === "win32") {
        const result = execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `(Get-NetTCPConnection -State Listen -OwningProcess ${child.pid} -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -eq '127.0.0.1' } | Select-Object -ExpandProperty LocalPort)`,
          ],
          {
            encoding: "utf8",
            timeout: 10000,
            stdio: ["ignore", "pipe", "ignore"],
          },
        ).trim();
        ports = result.split(/\r?\n/).filter((port) => /^[0-9]+$/.test(port));
      } else {
        const result = execFileSync(
          "lsof",
          [
            "-nP",
            "-a",
            "-p",
            String(child.pid),
            "-iTCP",
            "-sTCP:LISTEN",
            "-Fn",
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
        );
        ports = [...result.matchAll(/n127\.0\.0\.1:([0-9]+)/g)].map((match) => match[1]);
      }
      for (const port of ports) {
        const candidate = "http://127.0.0.1:" + port;
        const session = await fetch(candidate + "/api/session", {
          headers: { "X-Jingxu-Client": "desktop-v1" },
          signal: AbortSignal.timeout(1500),
        }).catch(() => null);
        if (session?.ok && session.headers.get("content-type")?.includes("application/json")) {
          const data = await session.json();
          if (typeof data.token !== "string") continue;
          base = candidate;
          token = data.token;
          break;
        }
      }
    } catch {
      /* A listener may not yet exist; bounded startup polling only. */
    }
    if (base) break;
    await delay();
  }
  assert(base && token, "Installed application did not start its local service");
  return { base, token };
}

async function openMotionWorkbench({ base, log }) {
  // The local service can answer before Electron finishes its initial navigation.
  const loaded = await evaluateInstalledWorkbench({ base, log }, async () => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const app = document.querySelector(".app.studio-workspace[data-page]");
      if (app && !app.classList.contains("motion-studio-app")) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  });
  assert(loaded, "Default Electron window did not load the primary App workbench");
  await navigateInstalledWorkbench({ base, log }, `${base}/?motion=1&home=1`);
}

try {
  launch("application.log");
  let { base, token } = await discoverApplication();
  function fetchMotion(resource, options = {}) {
    const url = new URL(resource, base);
    assert.equal(url.origin, base);
    assert(url.pathname.startsWith("/__motion/"));
    return fetch(url, {
      ...options,
      redirect: "error",
      headers: { ...options.headers, Authorization: "Bearer " + token },
    });
  }
  async function call(route, body) {
    const response = await fetch(base + "/api" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        Connection: "close",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    assert(response.ok, value?.error || "Application request failed");
    return value;
  }
  const bootstrap = await call("/bootstrap");
  assert(Object.values(bootstrap.hasKeys).every((key) => key === false));
  const source = path.join(directory, "explicit-test-fixture.mp4");
  execFileSync(
    ffmpeg,
    [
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
      source,
    ],
    { stdio: "pipe" },
  );
  const original = await fs.readFile(source);
  const referenceDir = path.join(directory, "原素材 目录");
  const relocatedDir = path.join(directory, "新素材 目录");
  await fs.mkdir(referenceDir);
  for (const name of ["原始画面.mp4", "第二镜头.mp4"]) {
    await fs.copyFile(source, path.join(referenceDir, name));
  }
  const motion = async (route, body) => {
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
      assert(response.ok, await response.clone().text());
      return response.json();
    }
    const response = await fetch(base + "/__motion/" + route, {
      ...(body === undefined ? {} : {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      headers: { Authorization: "Bearer " + token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    });
    assert(response.ok, await response.clone().text());
    return response.json();
  };
  const references = await motion("link-folder", { folderPath: referenceDir });
  assert.equal(references.linked.length, 2, JSON.stringify(references.errors));
  await fs.rename(referenceDir, relocatedDir);
  const offline = await motion("assets");
  assert(references.linked.every(({ id }) => offline.assets.some((item) => item.id === id && item.missing)));
  const restored = await motion("assets/relink-folder", {
    source: relocatedDir, ids: references.linked.map(({ id }) => id),
  });
  assert.equal(restored.linked.length, 2);
  assert.deepEqual(restored.errors, []);
  for (const asset of restored.linked) {
    const old = references.linked.find(({ id }) => id === asset.id);
    assert(old && old.url === asset.url && old.sha256 === asset.sha256);
    const media = await fetch(base + asset.url, { headers: { Authorization: "Bearer " + token } });
    assert(media.ok);
    assert.equal(digest(Buffer.from(await media.arrayBuffer())), digest(original));
  }
  await motion("timeline", { timeline: {
    title: "Installed cover fixture", width: 1280, height: 720, fps: 30, durationSec: 2.5,
    mediaTrack: [{
      id: "covered", type: "video", src: restored.linked[0].url, start: 0, end: 2.5, sourceStart: .25,
    }],
  } });
  const coverTimeline = await motion("timeline");
  const { activeProjectId } = await motion("projects");
  const coverFrames = await motion("cover-frames", {
    projectId: activeProjectId, timelineTag: coverTimeline.tag,
    width: 720, height: 1280, fps: 30, fit: "cover",
  });
  assert.equal(coverFrames.sampled, 3);
  assert(coverFrames.frames.length > 0 && coverFrames.frames.every(({ atSec, jpeg }) =>
    atSec > 0 && atSec < 2.5 && Buffer.from(jpeg, "base64").readUInt16BE(0) === 0xffd8));
  assert.equal((await motion("timeline")).tag, coverTimeline.tag);
  await openMotionWorkbench({ base, log });
  const projectHomeFixture = await verifyProjectHomePackage({ base, log }, {
    sourceProjectId: activeProjectId, sourceTag: coverTimeline.tag,
    sourceUrl: restored.linked[0].url, sourceTitle: coverTimeline.timeline.title,
  });
  const firstDeliveryFixture = await verifyFirstDeliveryPackage({
    base, log, directory, ffmpeg, ffprobe: ffprobe.path, call, fetchMotion,
  }, motion);
  const motionMonitorFixture = await verifyMotionMonitorPackage({ base, log, token });
  const libraryTabsFixture = await verifyLibraryTabsPackage({ base, log }, {
    id: activeProjectId, title: coverTimeline.timeline.title, tag: coverTimeline.tag,
  });
  const directorReceiptFixture = await verifyDirectorReceiptPackage({ base, log, call, source: {
    id: activeProjectId, tag: coverTimeline.tag, url: restored.linked[0].url, title: coverTimeline.timeline.title,
  } });
  const exportDeliveryFixture = await verifyExportDeliveryPackage(
    { base, log, directory, ffmpeg, ffprobe: ffprobe.path, token }, { projectId: activeProjectId, timelineTag: coverTimeline.tag },
  );
  const mediaFitFixture = await verifyMediaFitPackage({ base, log, ffmpeg }, motion, coverTimeline.timeline.title);
  const photoStoryFixture = await verifyPhotoStoryPackage({ base, log, ffmpeg, ffprobe: ffprobe.path }, motion);
  const beatCutsFixture = await verifyBeatCutsPackage({ base, log, ffmpeg }, motion);
  const styleReferenceFixture = await verifyStyleReferencePackage({ base, log }, motion);
  const beforeIntro = await motion("timeline");
  const techIntroFixture = await verifyTechIntroPackage({
    base, log, ffmpeg, ffprobe: ffprobe.path, originalTitle: beforeIntro.timeline.title, originalTag: beforeIntro.tag,
  }, motion);
  let project = await call("/projects", {
    name: "Installed package · explicit media fixture",
    mode: "edit",
    aspect: "16:9",
  });
  assert(
    path
      .resolve(project.directory)
      .startsWith(path.join(directory, "userData") + path.sep),
  );
  const route = "/projects/" + project.id;
  for (const [name, data] of [
    ["explicit-test-fixture.mp4", original],
    [
      "explicit-subtitle.srt",
      Buffer.from(
        "1\n00:00:00,500 --> 00:00:02,500\nExplicit package acceptance fixture\n",
      ),
    ],
  ]) {
    const response = await fetch(
      base + "/api" + route + "/upload?name=" + encodeURIComponent(name),
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: data,
      },
    );
    const preview = await response.json();
    assert(response.ok, preview.error);
    project = await call(route + "/confirm-operation", {
      previewId: preview.id,
    });
  }
  const preview = await call(route + "/edit", {
    label: "Package split acceptance",
    commands: [
      {
        type: "split",
        clipId: project.clips[0].id,
        atMs: 1500,
        rightId: "package-fixture-right",
      },
    ],
  });
  project = await call(route + "/confirm-operation", { previewId: preview.id });
  assert.equal(project.clips.length, 2);
  const faded = await call(route + "/edit", {
    label: "Package audio fade acceptance",
    commands: [
      {
        type: "setAudioFades",
        clipId: project.clips[0].id,
        fadeInMs: 500,
        fadeOutMs: 0,
      },
      {
        type: "setAudioFades",
        clipId: project.clips[1].id,
        fadeInMs: 0,
        fadeOutMs: 500,
      },
    ],
  });
  project = await call(route + "/confirm-operation", { previewId: faded.id });
  await call(route + "/export", { subtitleMode: "sidecar" });
  const end = Date.now() + 180000;
  while (Date.now() < end) {
    project = await call(route);
    const job = project.jobs.at(-1);
    assert.notEqual(job?.state, "failed", job?.error);
    if (job?.state === "completed" && project.deliverables.length) break;
    await delay();
  }
  assert.equal(project.jobs.at(-1).state, "completed");
  const deliverable = project.deliverables.at(-1);
  const download = await fetch(
    base +
      "/api" +
      route +
      "/download?id=" +
      encodeURIComponent(deliverable.id),
    { headers: { Authorization: "Bearer " + token } },
  );
  assert.equal(download.status, 200);
  const output = path.join(directory, "verified-output.mp4");
  const bytes = Buffer.from(await download.arrayBuffer());
  await fs.writeFile(output, bytes);
  const probe = JSON.parse(
    execFileSync(
      ffprobe.path,
      ["-v", "error", "-show_format", "-show_streams", "-of", "json", output],
      { encoding: "utf8" },
    ),
  );
  const video = probe.streams.find((stream) => stream.codec_type === "video");
  assert.deepEqual(
    [video.codec_name, video.width, video.height],
    ["h264", 1920, 1080],
  );
  assert(probe.streams.some((stream) => stream.codec_name === "aac"));
  assert(Math.abs(Number(probe.format.duration) - 3) < 0.15);
  assert.equal(digest(await fs.readFile(source)), digest(original));
  const pcm = execFileSync(ffmpeg, [
    "-v",
    "error",
    "-i",
    output,
    "-vn",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-f",
    "f32le",
    "pipe:1",
  ]);
  function rms(start, end) {
    const first = Math.floor(start * 48000),
      last = Math.floor(end * 48000);
    assert(last * 4 <= pcm.length);
    let sum = 0;
    for (let i = first; i < last; i++) sum += pcm.readFloatLE(i * 4) ** 2;
    return Math.sqrt(sum / (last - first));
  }
  const middle = rms(0.8, 1);
  const fadeRatios = {
    head: rms(0.02, 0.08) / middle,
    tail: rms(2.92, 2.98) / middle,
  };
  assert(
    middle > 0.02 && fadeRatios.head < 0.4 && fadeRatios.tail < 0.4,
    "Rendered audio fades missing",
  );
  const edl = await call(route + "/edl?version=2");
  assert.equal(edl.schemaVersion, "2.0.0");
  assert.equal(edl.tracks[0].clips[0].audioFadeInTicks, 17640000);
  assert.equal(edl.tracks[0].clips[1].audioFadeOutTicks, 17640000);
  const imageFixture = await verifyImagePackage({
    call,
    base,
    token,
    directory,
  });
  const scriptNarrationFixture = await verifyScriptNarrationPackage({
    call,
    base,
    token,
    directory,
    projectId: imageFixture.publicationFixture.projectId,
  });
  const result = {
    captionReviewFixture: await verifyCaptionReviewPackage({ base, log, ffmpeg }),
    pauseReviewFixture: await verifyPauseReviewPackage({ base, directory, ffmpeg, token }),
    retakeReviewFixture: await verifyRetakeReviewPackage({ base, log, directory, ffmpeg, call }, motion),
    videoLayersFixture: await verifyVideoLayersPackage({
      call,
      context: () => ({ base, token }),
      source: original,
      ffmpeg,
      directory,
    }),
    editorSubtitlesFixture: await verifyEditorSubtitlesPackage({
      call,
      context: () => ({ base, token }),
      source: original,
    }),
    batchEditingFixture: await verifyBatchEditingPackage({
      call,
      context: () => ({ base, token }),
      source: original,
    }),
    editorConversationFixture: await verifyEditorConversationPackage({
      call,
      context: () => ({ base, token }),
      source: original,
    }),
    multiRangeAssistantFixture: await verifyMultiRangeAssistantPackage({
      call,
      context: () => ({ base, token }),
      source: original,
    }),
    editorPlanningFixture: await verifyEditorPlanningPackage({
      call,
      context: () => ({ base, token }),
      source: original,
    }),
    adminFixture: await verifyAdminPackage({ call, base, token }),
    integratedAssistantFixture: await verifyEditorAssistantPackage({
      call,
      base,
      token,
      source: original,
    }),
    platform: process.platform,
    architecture: process.arch,
    ...(process.platform === "darwin"
      ? {
          macSignature: {
            integrity: "PASS",
            identity: "ad-hoc",
            notarized: false,
          },
        }
      : {}),
    revision: process.env.GITHUB_SHA ?? null,
    noKey: true,
    realMedia: true,
    readOnlyFolderRecovery: restored.linked.length,
    localCoverFrameSamples: coverFrames.sampled,
    motionAssistantFixture: await verifyMotionAssistantPackage({ base, token }),
    projectPackageFixture: await verifyProjectPackage({ base, log, directory, ffmpeg, fetchMotion }),
    workbenchRecordingFixture: await verifyWorkbenchRecordingPackage({ base, log, directory, ffmpeg, ffprobe: ffprobe.path, fetchMotion }),

    motionMonitorFixture,
    projectHomeFixture,
    firstDeliveryFixture,
    libraryTabsFixture,
    directorReceiptFixture,
    exportDeliveryFixture,
    mediaFitFixture,
    photoStoryFixture,
    beatCutsFixture,
    styleReferenceFixture,
    techIntroFixture,
    clips: project.clips.length,
    subtitles: project.cues.length,
    audioFadeRatios: fadeRatios,
    imageFixture,
    scriptNarrationFixture,
    codec: video.codec_name,
    width: video.width,
    height: video.height,
    duration: Number(probe.format.duration),
    size: bytes.length,
    sha256: digest(bytes),
    result: "PASS",
    scope:
      "Installed process/API and macOS resource seal; not native window interaction, Developer ID or Apple notarization",
  };
  const exportsBeforeRestart = await verifyCrossProjectExportPackage({ base, log, source: original, ffprobe: ffprobe.path, token });
  await stopApplication();
  launch("application-restart.log");
  ({ base, token } = await discoverApplication());
  await openMotionWorkbench({ base, log });
  result.crossProjectExportFixture = await resumeCrossProjectExportPackage({
    base, log, ffprobe: ffprobe.path, previous: exportsBeforeRestart,
  });
  await fs.mkdir(".tools", { recursive: true });
  await fs.writeFile(
    ".tools/desktop-verification.json",
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(await fs.readFile(log, "utf8"));
  throw error;
} finally {
  await stopApplication();
}

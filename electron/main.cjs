const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  nativeImage,
  safeStorage,
  session,
  shell,
} = require("electron");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { workbenchRecorder } = require("./workbenchRecording.cjs");

// Isolate package verification from an already running editor and its projects.
// Normal launches preserve Electron's existing userData location.
if (process.env.AUTO_STUDIO_USER_DATA_DIR) {
  app.setPath("userData", path.resolve(process.env.AUTO_STUDIO_USER_DATA_DIR));
}

let service;
let window;
let ipcRegistered = false;
let activeRender = null;
// Screenshots are disposable and stay in this desktop session.
const motionFrameCache = new Map();
const motionFrameCacheLimit = 96 * 1024 * 1024;
let motionFrameCacheBytes = 0;
const primaryInstance = app.requestSingleInstanceLock();

app.on("second-instance", () => {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

function resolveFfmpegBin() {
  try {
    const bin = require("ffmpeg-static");
    const executable = bin?.replace(/app\.asar([/\\])/, "app.asar.unpacked$1");
    if (executable && fs.existsSync(executable)) return executable;
  } catch {
    // ignore
  }
  return "ffmpeg";
}

const recording = workbenchRecorder({
  executable: resolveFfmpegBin,
  temporaryRoot: app.getPath("temp"),
  notify: (status) => {
    if (window && !window.isDestroyed()) window.webContents.send("desktop:recording-status", status);
  },
  importMedia: (file) => service.motionWorkspace.importLocalMedia(file),
});

function sendMenuAction(action) {
  if (window && !window.isDestroyed()) {
    window.webContents.send("desktop:menu-action", action);
  }
}

function setupDesktopMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: "ClipForge",
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    {
      label: "文件",
      submenu: [
        {
          label: "导入本地音频 / 视频素材…",
          accelerator: "CmdOrCtrl+I",
          click: () => sendMenuAction("import-media"),
        },
        {
          label: "导入 SRT/VTT 字幕自动分镜…",
          accelerator: "CmdOrCtrl+Shift+I",
          click: () => sendMenuAction("import-subtitle"),
        },
        { type: "separator" },
        {
          label: "保存工程快照",
          accelerator: "CmdOrCtrl+S",
          click: () => sendMenuAction("save-snapshot"),
        },
        {
          label: "导出 1080P MP4…",
          accelerator: "CmdOrCtrl+E",
          click: () => sendMenuAction("export-mp4"),
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "视图",
      submenu: [
        {
          label: "切换 9:16 竖屏",
          click: () => sendMenuAction("aspect-9-16"),
        },
        {
          label: "切换 16:9 横屏",
          click: () => sendMenuAction("aspect-16-9"),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function resolveNonOverwritingPath(targetPath) {
  if (!fs.lstatSync(targetPath, { throwIfNoEntry: false })) return targetPath;
  const dir = path.dirname(targetPath);
  const ext = path.extname(targetPath);
  const base = path.basename(targetPath, ext);
  for (let i = 2; i < 1000; i++) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.lstatSync(candidate, { throwIfNoEntry: false })) return candidate;
  }
  return path.join(dir, `${base}_${Date.now()}${ext}`);
}

async function publishRenderedFile(stagedPath, requestedPath, beforePublish) {
  for (let attempt = 0; attempt < 16; attempt++) {
    const outputPath = resolveNonOverwritingPath(requestedPath);
    if (beforePublish) await beforePublish(path.basename(outputPath));
    try {
      try {
        await fsp.link(stagedPath, outputPath);
      } catch (error) {
        if (!["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV"].includes(error.code)) {
          throw error;
        }
        await fsp.copyFile(stagedPath, outputPath, fs.constants.COPYFILE_EXCL);
      }
      return outputPath;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  throw new Error("无法选择可用的导出文件名");
}

function buildDesktopAudioFilter(audioInputs, { encodedDuration, lufsTarget, masterAudio, duckingFilter, mixFilter, videoInput }) {
  const filters = audioInputs.map((input, index) => {
    const chain = [];
    const sourceStart = input.sourceStart ?? 0;
    const duration = input.durationSec ?? 0;
    if (sourceStart > 0 || duration > 0) {
      const trim = [];
      if (sourceStart > 0) trim.push(`start=${sourceStart.toFixed(3)}`);
      if (duration > 0) trim.push(`duration=${duration.toFixed(3)}`);
      chain.push(`atrim=${trim.join(":")}`, "asetpts=PTS-STARTPTS");
    }
    if (input.fadeInSec > 0) {
      chain.push(`afade=t=in:st=0:d=${input.fadeInSec.toFixed(3)}`);
    }
    const fadeOut = input.fadeOutSec > 0
      ? input.fadeOutSec
      : input.role === "bgm" && duration >= 1.5 ? Math.min(1.2, duration * 0.15) : 0;
    if (fadeOut > 0 && duration > fadeOut) {
      chain.push(`afade=t=out:st=${(duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }
    if (input.role === "voiceover" || input.role === "voice") {
      chain.push("highpass=f=80", "afftdn=nf=-25");
    }
    if (input.gainFilter) chain.push(input.gainFilter);
    chain.push(`volume=${input.volume}`, `adelay=delays=${input.delayMs}:all=1`);
    if (input.role === "bgm" && duckingFilter) chain.push(duckingFilter);
    return `[${index + (videoInput ? 1 : 0)}:a]${chain.join(",")}[a${index}]`;
  });
  const labels = audioInputs.map((_, index) => `[a${index}]`).join("");
  const mix = audioInputs.length === 1
    ? labels
    : `${labels}amix=inputs=${audioInputs.length}:duration=longest:normalize=0,`;
  const master = masterAudio
    ? `aresample=48000,apad=whole_dur=${encodedDuration},atrim=duration=${encodedDuration}`
    : `loudnorm=I=${lufsTarget}:TP=-1.5:LRA=11`;
  filters.push(`${mix}${mixFilter ? mixFilter + "," : ""}${master}[aout]`);
  return filters.join(";\n");
}

function getCachedMotionFrame(key) {
  const png = motionFrameCache.get(key);
  if (png) {
    motionFrameCache.delete(key);
    motionFrameCache.set(key, png);
  }
  return png;
}

function rememberMotionFrame(key, png) {
  if (png.length === 0 || png.length > motionFrameCacheLimit) return;
  while (motionFrameCache.size >= 2400 || motionFrameCacheBytes + png.length > motionFrameCacheLimit) {
    const oldest = motionFrameCache.keys().next().value;
    motionFrameCacheBytes -= motionFrameCache.get(oldest).length;
    motionFrameCache.delete(oldest);
  }
  motionFrameCache.set(key, png);
  motionFrameCacheBytes += png.length;
}

function captionInspectionFrames(timeline, totalFrames) {
  if (timeline.burnInSubtitles === false) return new Set();
  const frames = new Set();
  for (const cue of timeline.subtitleTrack) {
    const start = Math.max(0, Math.ceil(cue.start * timeline.fps));
    const end = Math.min(totalFrames, Math.ceil(cue.end * timeline.fps));
    if (end <= start) continue;
    const count = Math.min(32, Math.ceil((end - start) / (timeline.fps * 3)));
    for (let i = 0; i < count; i++) {
      frames.add(start + Math.floor((i + 0.5) * (end - start) / count));
    }
  }
  if (frames.size <= 32) return frames;
  const ordered = [...frames].sort((a, b) => a - b);
  return new Set(Array.from({ length: 32 }, (_, i) => ordered[Math.round(i * (ordered.length - 1) / 31)]));
}

// Windows can clamp a BrowserWindow to the available desktop size. Explicit
// Chromium device metrics keep the output independent of the host display.
async function motionFrameCapture(contents, width, height) {
  const viewport = await contents.executeJavaScript("({width: innerWidth, height: innerHeight, scale: devicePixelRatio})");
  const probe = (await contents.capturePage()).getSize();
  if (viewport.width === width && viewport.height === height && viewport.scale === 1 &&
      probe.width === width && probe.height === height) return () => contents.capturePage();

  console.info(`调整离屏画布为 ${width}×${height}，窗口为 ${viewport.width}×${viewport.height}，` +
    `设备像素比 ${viewport.scale}，实际取帧为 ${probe.width}×${probe.height}。`);
  const devtools = contents.debugger;
  devtools.attach("1.3");
  await devtools.sendCommand("Emulation.setDeviceMetricsOverride", {
    width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile: false,
  });
  return async () => {
    const { data } = await devtools.sendCommand("Page.captureScreenshot", {
      format: "png", fromSurface: true, captureBeyondViewport: true, optimizeForSpeed: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    return nativeImage.createFromBuffer(Buffer.from(data, "base64"));
  };
}

async function captureCaptionCheck(offscreen, frame, capture) {
  const contents = offscreen.webContents;
  const caption = await contents.executeJavaScript(`(async () => {
    const stage = document.querySelector('[data-motion-stage="true"]');
    const pill = stage?.querySelector('[data-clipforge-caption]');
    if (!pill) return null;
    const bounds = stage.getBoundingClientRect();
    const rect = pill.getBoundingClientRect();
    pill.style.visibility = 'hidden';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { cueId: pill.dataset.clipforgeCaption, box: [
      (rect.x - bounds.x) / bounds.width, (rect.y - bounds.y) / bounds.height,
      rect.width / bounds.width, rect.height / bounds.height,
    ] };
  })()`);
  if (!caption) return null;
  try {
    const image = await capture();
    const { width, height } = image.getSize();
    const scale = Math.min(1, 1080 / Math.max(width, height));
    const sample = scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale) }) : image;
    const size = sample.getSize();
    return { ...caption, frame, image: "data:image/jpeg;base64," + sample.toJPEG(86).toString("base64"), ...size };
  } finally {
    if (!contents.isDestroyed()) {
      await contents.executeJavaScript(`document.querySelector('[data-clipforge-caption]')?.style.removeProperty('visibility')`);
    }
  }
}

async function recognizeCaptionFrames(offscreen, captured) {
  const samples = [];
  const deadline = Date.now() + 45000;
  for (const { image, width, height, ...sample } of captured) {
    let textBoxes = null;
    if (Date.now() < deadline && !offscreen.isDestroyed()) {
      let timer;
      try {
        textBoxes = await Promise.race([
          offscreen.webContents.executeJavaScript(
            `window.__readCaptionTextBoxes?.(${JSON.stringify(image)}, ${width}, ${height}) ?? null`,
          ),
          new Promise((resolve) => { timer = setTimeout(() => resolve(null), deadline - Date.now()); }),
        ]);
      } catch {
        // Keep the measured subtitle bounds even when recognition fails.
      } finally {
        clearTimeout(timer);
      }
    }
    samples.push({ ...sample, textBoxes });
  }
  return samples;
}

async function renderOffscreenMp4(rawOutputPath, options = {}, pinnedTimeline, inspectOnly = false, beforePublish) {
  if (!service?.motionWorkspace) {
    throw new Error("桌面引擎尚未就绪");
  }
  const requestedPath = path.resolve(rawOutputPath);
  let outputPath = "";
  const saved = pinnedTimeline ?? await service.motionWorkspace.readVisualRenderTimeline(
    undefined, options.format === "wav" ? "audio" : "visual",
  );
  const { timeline, width, height, format, includeAudio } = service.prepareMotionExport(saved, options);
  const { fps } = timeline;
  const requestedLufs = Number(options.lufsTarget);
  const lufsTarget = requestedLufs >= -30 && requestedLufs <= -6 ? requestedLufs : -16;
  const durationSec = Math.max(0.5, timeline.durationSec || 10);
  const encodeVideo = format !== "wav";
  const totalFrames = encodeVideo ? Math.max(1, Math.ceil(durationSec * fps)) : 0;
  const encodedDuration = (totalFrames / fps).toFixed(6);
  const frameWork = format === "mp4" ? { reused: 0, captured: 0 } : undefined;
  const captionFrames = inspectOnly ? captionInspectionFrames(timeline, totalFrames) : new Set();
  const captionCheck = captionFrames.size > 0 ? { requested: captionFrames.size, samples: [] } : undefined;
  const captionCaptures = [];

  const notify = (frame, stage, checking = false, indeterminate = checking) => {
    if (window && !window.isDestroyed()) {
      window.webContents.send("desktop:render-progress", {
        frame,
        totalFrames,
        percent: totalFrames > 0 ? Math.min(100, Math.round((frame / totalFrames) * 100)) : 100,
        stage,
        checking,
        indeterminate,
        frameWork,
      });
    }
  };

  // Prepare audio + SFX inputs (respecting muted + fadeInSec + fadeOutSec)
  const audioInputs = [];
  for (const track of includeAudio ? timeline.audioTracks : []) {
    if (track.muted) continue;
    const workspace = service.motionWorkspace;
    let abs = await workspace.resolveLocalAssetFile(track.src);
    if (!abs && !track.src.startsWith("/__motion/")) {
      abs = path.resolve(workspace.baseDir, track.src);
    }
    if (!abs || !(await fsp.stat(abs).catch(() => null))?.isFile()) {
      throw new Error(
        `找不到音轨素材「${track.label || track.id}」，请重新关联素材后导出`,
      );
    }
    audioInputs.push({
      file: abs,
      role: track.role || "voice",
      delayMs: Math.max(0, Math.round((track.start || 0) * 1000)),
      sourceStart: Math.max(0, Number(track.sourceStart || 0)),
      durationSec: Math.max(0, track.end - track.start),
      volume: track.volume ?? 1,
      gainPoints: track.gainPoints,
      fadeInSec: Math.max(0, Number(track.fadeInSec || 0)),
      fadeOutSec: Math.max(0, Number(track.fadeOutSec || 0)),
    });
  }

  for (const clip of includeAudio ? timeline.motionTrack : []) {
    if (!clip.sfx?.name) continue;
    const source = clip.sfx.src;
    const sfxFile = source && /^\/__motion\/(media|linked|sfx)\//.test(source)
      ? await service.motionWorkspace.resolveLocalAssetFile(source)
      : await service.motionWorkspace.ensureSfx(clip.sfx.name);
    if (!sfxFile) throw new Error(`找不到动效音效「${clip.label || clip.id}」`);
    if (fs.existsSync(sfxFile)) {
      audioInputs.push({
        file: sfxFile,
        role: "sfx",
        delayMs: Math.max(
          0,
          Math.round((clip.start || 0) * 1000 + (clip.sfx.offsetMs || 0)),
        ),
        volume: clip.sfx.volume ?? 0.85,
      });
    }
  }

  const masterAudio = format === "mp4" && audioInputs.length > 0;
  const ffArgs = ["-y"];
  if (encodeVideo) {
    ffArgs.push("-f", "image2pipe", "-vcodec", "png", "-framerate", String(fps), "-i", "pipe:0");
  }
  for (const input of audioInputs) {
    ffArgs.push("-i", input.file);
  }

  if (audioInputs.length === 0 && format === "wav") {
    throw new Error("当前工程没有可用的音轨，无法导出纯音频 WAV");
  }
  if (format !== "wav") ffArgs.push("-map", "0:v");
  if (audioInputs.length > 0) {
    ffArgs.push("-map", "[aout]", "-c:a", format === "wav" ? "pcm_s16le" : "pcm_f32le");
  }

  if (format === "mp4") {
    ffArgs.push(
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
    );
  } else if (format === "gif") {
    ffArgs.push(
      "-vf",
      `fps=${Math.min(15, fps)},scale=${Math.min(720, width)}:-1:flags=lanczos`,
    );
  }

  const outputDirectory = path.dirname(requestedPath);
  await fsp.mkdir(outputDirectory, { recursive: true });
  const stagingDir = await fsp.mkdtemp(path.join(outputDirectory, ".jingxu-export-"));
  const stagedName = format === "wav" ? "audio.wav" : `video.${format}`;
  const stagedPath = path.join(stagingDir, stagedName);
  const encodedPath = masterAudio ? path.join(stagingDir, "mix.mov") : stagedPath;
  let offscreen;
  let ffmpeg;
  let ffDone;
  let ffErr = "";
  let ffClosed = false;
  let stdinError = null;
  let unresolvedDucking = 0;
  let quality;
  const renderToken = { ffmpeg: null, offscreen: null, master: new AbortController(), canceled: false };
  const inspect = (file) => service.inspectMotionExport(file, {
    durationMs: Number(encodedDuration) * 1000, width, height, fps,
    targetLufs: includeAudio ? lufsTarget : undefined,
    omitAudio: !includeAudio,
    captionCheck,
    mixReview: inspectOnly || undefined,
  }, renderToken.master.signal);
  try {
    if (activeRender) throw new Error("已有视频正在导出");
    activeRender = renderToken;
    if (audioInputs.length > 0) {
      if (timeline.audioDucking !== false &&
          audioInputs.some(({ role, volume }) => role === "voice" && volume > 0) &&
          audioInputs.some(({ role, volume }) => role === "bgm" && volume > 0)) {
        notify(0, "正在测量人声音轨的避让区间…", false, true);
      }
      const plan = await service.motionWorkspace.prepareTimelineDucking(timeline, renderToken.master.signal);
      const mixFilter = timeline.mixGainRanges?.length
        ? (await service.prepareMotionMixFilter(timeline.mixGainRanges, renderToken.master.signal)).filter
        : undefined;
      const shapedInputs = audioInputs.filter(({ gainPoints }) => gainPoints?.length);
      if (shapedInputs.length) {
        const { filters } = await service.prepareMotionClipGainFilters(
          shapedInputs.map(({ sourceStart, gainPoints }) => ({ sourceStart, gainPoints })), renderToken.master.signal,
        );
        shapedInputs.forEach((input, index) => { input.gainFilter = filters[index]; });
      }
      if (renderToken.canceled) throw new Error("RENDER_CANCELED");
      unresolvedDucking = plan?.unresolved ?? 0;
      const filters = buildDesktopAudioFilter(audioInputs, {
        encodedDuration, lufsTarget, masterAudio, duckingFilter: plan?.filter, mixFilter, videoInput: encodeVideo,
      });
      const scriptPath = path.join(stagingDir, "audio.ffmpeg");
      await fsp.writeFile(scriptPath, filters, "utf8");
      ffArgs.push("-filter_complex_script", scriptPath);
    }
    if (encodeVideo) {
      notify(0, "正在初始化离屏渲染器…");
      offscreen = new BrowserWindow({
        width,
        height,
        show: false,
        frame: false,
        useContentSize: true,
        backgroundColor: "#000000",
        webPreferences: {
          offscreen: true,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
        },
      });
      renderToken.offscreen = offscreen;
    } else {
      notify(0, "正在混音并写入 WAV…", false, true);
    }
    if (renderToken.canceled) throw new Error("RENDER_CANCELED");
    ffmpeg = spawn(resolveFfmpegBin(), [...ffArgs, encodedPath], {
      stdio: [encodeVideo ? "pipe" : "ignore", "pipe", "pipe"],
    });
    renderToken.ffmpeg = ffmpeg;
    ffmpeg.stderr.on("data", (data) => { ffErr = (ffErr + data.toString()).slice(-8192); });
    ffmpeg.stdin?.on("error", (error) => { stdinError = error; });
    ffDone = new Promise((resolve, reject) => {
      ffmpeg.on("error", (error) => {
        ffClosed = true;
        reject(error);
      });
      ffmpeg.on("close", (code) => {
        ffClosed = true;
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg 编码失败 (code ${code}): ${ffErr.slice(-500)}`));
      });
    });
    void ffDone.catch(() => undefined);

    if (offscreen) {
      await offscreen.loadURL(`${service.url}/?t=0&render=1&snapshot=1`);
      const capture = await motionFrameCapture(offscreen.webContents, width, height);
      const snapshot = JSON.stringify(JSON.stringify(timeline));
      // Draw the same immutable snapshot used to determine dimensions and mix audio.
      await offscreen.webContents.executeJavaScript(
        `new Promise((resolve, reject) => {
          const deadline = Date.now() + 15000;
          let loaded = false;
          const check = async () => {
            if (!loaded && window.__setMotionSnapshot) {
              loaded = true;
              try {
                await window.__setMotionSnapshot(JSON.parse(${snapshot}), ${Boolean(frameWork)});
              } catch (error) {
                reject(error);
                return;
              }
            }
            if (window.__motionReady && document.querySelector('[data-motion-stage="true"]')) {
              requestAnimationFrame(() => requestAnimationFrame(resolve));
              return;
            }
            if (Date.now() > deadline) {
              reject(new Error("离屏舞台初始化超时"));
              return;
            }
            setTimeout(check, 50);
          };
          check();
        })`,
      );

      const keyBatchSize = 60;
      let keys = [];
      let lastCapturedFrame = -1;
      for (let i = 0; i < totalFrames; i++) {
        if (renderToken.canceled) {
          throw new Error("RENDER_CANCELED");
        }
        if (ffClosed || stdinError) {
          throw stdinError || new Error(`FFmpeg 提前退出: ${ffErr.slice(-400)}`);
        }
        const offset = i % keyBatchSize;
        if (frameWork && offset === 0) {
          keys = await offscreen.webContents.executeJavaScript(
            `window.__describeMotionFrames?.(${i}, ${Math.min(totalFrames - i, keyBatchSize)}) ?? []`,
          );
        }
        const signature = keys[offset];
        const key = signature && createHash("sha256").update(signature).digest("hex");
        const checkCaption = captionFrames.has(i);
        let png = key && getCachedMotionFrame(key);
        if (png && !checkCaption) {
          frameWork.reused++;
        } else {
          // Leave any previously mounted video before entering an uncached shot.
          const skippedPreviousFrame = !key && lastCapturedFrame < i - 1;
          const ready = await offscreen.webContents.executeJavaScript(
            `(async () => {
              const nextPaint = () => new Promise(requestAnimationFrame);
              if (${skippedPreviousFrame}) {
                window.__setMotionTime?.(${(i - 1) / fps});
                await nextPaint();
                await nextPaint();
              }
              window.__setMotionTime?.(${i / fps});
              await nextPaint();
              await nextPaint();
              const stage = document.querySelector('[data-motion-stage="true"]');
              if (!stage) return false;
              const videos = [...stage.querySelectorAll("video")];
              if (videos.length) {
                await Promise.all(videos.map(video => new Promise(resolve => {
                  const done = () => {
                    clearTimeout(timer);
                    video.removeEventListener("seeked", ready);
                    video.removeEventListener("loadeddata", ready);
                    video.removeEventListener("error", done);
                    resolve();
                  };
                  const ready = () => {
                    if (video.readyState >= 2 && !video.seeking) done();
                  };
                  const timer = setTimeout(done, 1000);
                  video.addEventListener("seeked", ready);
                  video.addEventListener("loadeddata", ready);
                  video.addEventListener("error", done);
                  ready();
                })));
                await nextPaint();
              }
              if (!${Boolean(key)}) return false;
              let timeout;
              const loaded = await Promise.race([
                Promise.all([document.fonts.ready, ...Array.from(stage.querySelectorAll("img"), img => img.decode())])
                  .then(() => true, () => false),
                new Promise(resolve => { timeout = setTimeout(() => resolve(false), 1000); }),
              ]);
              clearTimeout(timeout);
              await nextPaint();
              return loaded;
            })()`,
          );
          const image = await capture();
          const dimensions = image.getSize();
          if (dimensions.width !== width || dimensions.height !== height) {
            throw new Error(`离屏取帧为 ${dimensions.width}×${dimensions.height}，输出需要 ${width}×${height}。`);
          }
          png = image.toPNG();
          lastCapturedFrame = i;
          if (frameWork) frameWork.captured++;
          if (key && ready) rememberMotionFrame(key, png);
          if (checkCaption) {
            const sample = await captureCaptionCheck(offscreen, i, capture).catch(() => null);
            if (sample) captionCaptures.push(sample);
          }
        }
        if (renderToken.canceled) throw new Error("RENDER_CANCELED");
        await new Promise((resolve, reject) => {
          ffmpeg.stdin.write(png, (error) => error ? reject(error) : resolve());
        });
        if (i % Math.max(1, Math.floor(fps / 3)) === 0 || i + 1 === totalFrames) {
          notify(i + 1, `正在渲染并编码第 ${i + 1} / ${totalFrames} 帧…`);
        }
      }
      ffmpeg.stdin.end();
      notify(totalFrames, "正在完成视频编码…");
    }
    await ffDone;
    if (renderToken.canceled) throw new Error("RENDER_CANCELED");
    if (captionCaptures.length) {
      notify(totalFrames, "正在抽查字幕遮挡…", true);
      captionCheck.samples = await recognizeCaptionFrames(offscreen, captionCaptures);
      if (renderToken.canceled) throw new Error("RENDER_CANCELED");
    }
    if (offscreen && !offscreen.isDestroyed()) offscreen.destroy();
    if (masterAudio) {
      notify(totalFrames, "正在测量并校准整片响度…", false, true);
      await service.masterMotionExport(encodedPath, lufsTarget, renderToken.master.signal);
      if (renderToken.canceled) throw new Error("RENDER_CANCELED");
    }
    if (format === "mp4" && pinnedTimeline) {
      notify(totalFrames, inspectOnly ? "正在检查试渲染的画面和声音…" : "正在核验暂存 MP4…", true);
      quality = await inspect(stagedPath);
      if (renderToken.canceled) throw new Error("RENDER_CANCELED");
      if (!inspectOnly && (!quality.decodable || quality.width !== width || quality.height !== height ||
          (audioInputs.length > 0 && !quality.hasAudio) || (!includeAudio && quality.hasAudio) ||
          quality.findings.some(({ code }) => code === "duration_mismatch"))) {
        throw new Error(`成片规格检查失败。预期 ${width}×${height}、${encodedDuration} 秒，` +
          `实测 ${quality.width}×${quality.height}、${(quality.durationMs / 1000).toFixed(3)} 秒、` +
          `${quality.hasAudio ? "有音轨" : "无音轨"}、${quality.decodable ? "解码通过" : "解码失败"}。`);
      }
    }
    if (!inspectOnly) {
      activeRender = null;
      notify(totalFrames, "正在保存成片…", true);
      outputPath = await publishRenderedFile(stagedPath, requestedPath, beforePublish &&
        ((file) => beforePublish(file, quality.sha256)));
    }
  } catch (error) {
    if (ffmpeg && !ffClosed) {
      ffmpeg.stdin?.destroy();
      ffmpeg.kill("SIGTERM");
      await ffDone?.catch(() => undefined);
    }
    if (renderToken.canceled) {
      notify(0, inspectOnly ? "已取消试渲染并清理临时文件" : "已取消导出并清理临时文件");
      return { ok: false, canceled: true, outputPath, frames: 0, durationSec };
    }
    throw error;
  } finally {
    if (activeRender === renderToken) activeRender = null;
    if (offscreen && !offscreen.isDestroyed()) offscreen.destroy();
    await fsp.rm(stagingDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
      .catch((error) => console.warn("无法清理导出暂存目录", error.code));
  }


  const result = { ok: true, outputPath, frames: totalFrames, durationSec, frameWork };
  if (inspectOnly) {
    notify(totalFrames, "试渲染自查完成");
    return { ...result, quality, unresolvedDucking };
  }
  if (quality) {
    result.quality = { ...quality, file: path.basename(outputPath) };
  } else if (format === "mp4" && options.inspect === true) {
    notify(totalFrames, "正在检查已编码的 MP4…", true);
    try {
      result.quality = await inspect(outputPath);
    } catch (error) {
      result.qualityError = error instanceof Error ? error.message : "成片检查失败";
    }
  }
  notify(totalFrames, unresolvedDucking > 0
    ? `导出完成，有 ${unresolvedDucking} 段人声音轨未能测量避让区间`
    : "导出完成");
  return result;
}

async function readPinnedRenderTarget(target, mode = "visual", queued = false) {
  const workspace = service?.motionWorkspace;
  if (!workspace) throw new Error("桌面引擎尚未就绪");
  if (!target || typeof target.projectId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(target.projectId) ||
      typeof target.timelineTag !== "string" || !/^"[a-f0-9]{64}"$/.test(target.timelineTag)) {
    throw new Error("工程版本无效。");
  }
  const timeline = await workspace.readVisualRenderTimeline(target, mode, queued);
  if (mode === "visual" && !timeline.mediaTrack.length &&
      (timeline.hideMotionLayer || (!timeline.motionTrack.length && !timeline.canvasOverlays?.length))) {
    throw new Error("工程没有可渲染的画面。");
  }
  return { workspace, timeline };
}

function registerDesktopIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  const workbenchAction = (channel, action) => {
    ipcMain.handle("desktop:" + channel, (event, ...args) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame ||
          new URL(event.senderFrame.url).origin !== service.url) throw new Error("请选择 ClipForge 工作台");
      return action(...args);
    });
  };
  workbenchAction("recording-status", () => recording.status());
  workbenchAction("recording-start", (idleOnly) => recording.start(window, idleOnly === true));
  workbenchAction("recording-pause", (paused) => recording.pause(paused === true));
  workbenchAction("recording-stop", () => recording.stop());
  workbenchAction("recording-discard", () => recording.discard());

  ipcMain.handle("desktop:open-media", async () => {
    const res = await dialog.showOpenDialog(window, {
      title: "选择本地音频或视频素材",
      properties: ["openFile"],
      filters: [
        {
          name: "音视频与图片",
          extensions: [
            "mp3",
            "wav",
            "m4a",
            "aac",
            "ogg",
            "flac",
            "mp4",
            "mov",
            "webm",
            "mkv",
            "avi",
            "png",
            "jpg",
            "jpeg",
            "webp",
          ],
        },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    const filePath = res.filePaths[0];
    return { canceled: false, filePath, name: path.basename(filePath) };
  });

  ipcMain.handle("desktop:open-media-folder", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: "选择要只读引用的素材文件夹",
      properties: ["openDirectory"],
    });
    return canceled ? null : filePaths[0] ?? null;
  });

  ipcMain.handle("desktop:open-subtitle", async () => {
    const res = await dialog.showOpenDialog(window, {
      title: "选择 SRT / VTT 字幕文件生成自动分镜",
      properties: ["openFile"],
      filters: [{ name: "字幕文件", extensions: ["srt", "vtt"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { canceled: true };
    const filePath = res.filePaths[0];
    const content = await fsp.readFile(filePath, "utf8");
    return {
      canceled: false,
      filePath,
      name: path.basename(filePath),
      content,
    };
  });

  let exportDirectory;
  ipcMain.handle("desktop:choose-export-destination", async (_event, defaultName) => {
    const filename = typeof defaultName === "string" ? path.basename(defaultName) : "";
    if (!/\.(mp4|wav|gif)$/i.test(filename)) throw new Error("无法识别导出文件格式。");
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      title: "选择导出文件夹",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: exportDirectory,
    });
    if (canceled || !filePaths[0]) return { canceled: true };
    exportDirectory = filePaths[0];
    return { canceled: false, filePath: path.join(exportDirectory, filename) };
  });

  ipcMain.handle("desktop:render-mp4", async (_event, options) => {
    const outputPath = options?.outputPath;
    if (!outputPath) throw new Error("未指定导出文件路径");
    const pinned = options.target && await readPinnedRenderTarget(options.target, options.format === "wav" ? "audio" : "visual");
    return renderOffscreenMp4(outputPath, options, pinned?.timeline);
  });

  workbenchAction("export-queue", async (input) => {
    if (!["list", "add", "retry", "cancel"].includes(input?.action)) throw new Error("无效的导出队列操作。");
    const { jobs } = await service.changeMotionExportQueue(input);
    return jobs.map(job => ({
      ...job,
      format: "mp4",
      outputPath: job.status === "done" && job.file
        ? path.join(service.motionWorkspace.projectsDir, job.target.projectId, "exports", job.file)
        : undefined,
    }));
  });

  workbenchAction("render-project-mp4", async (target, options) => {
    const started = Date.now();
    const queueId = options?.queueId;
    if (queueId !== undefined) {
      if (typeof queueId !== "string" || activeRender) throw new Error("请等待当前渲染结束。");
      const { job } = await service.changeMotionExportQueue({ action: "start", id: queueId });
      target = job.target;
      options = { resolution: job.resolution, fps: job.fps, lufsTarget: job.lufsTarget };
    }
    const finish = (status, error) => queueId && service.changeMotionExportQueue({
      action: "finish", id: queueId, status, error,
    });
    const record = (state, detail) => {
      if (!target || typeof target.projectId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(target.projectId)) return;
      const summary = state === "done" ? (queueId ? "批量导出 MP4" : "自动导出口播 MP4")
        : state === "canceled" ? "已取消 MP4 导出" : "MP4 导出失败";
      return service?.motionWorkspace?.appendProvenance("export", summary, Date.now() - started, {
        timelineTag: target.timelineTag, queueId, state, ...detail,
      }, target.projectId);
    };
    let result;
    try {
      const { workspace, timeline } = await readPinnedRenderTarget(target, "visual", queueId !== undefined);
      const report = await workspace.runQc(timeline, { deepMediaScan: false, readOnly: queueId !== undefined });
      const blocker = report.findings.find(({ severity }) => severity === "blocker");
      if (blocker) throw new Error(blocker.detail);
      const title = timeline.title.normalize("NFKC").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60);
      const requestedPath = path.join(workspace.projectsDir, target.projectId, "exports", `ClipForge-${title || "Project"}.mp4`);
      result = await renderOffscreenMp4(requestedPath, {
        ...options, format: "mp4",
      }, timeline, false, queueId && ((file, sha256) => service.changeMotionExportQueue({
        action: "publish", id: queueId, file, sha256,
      })));
      if (result.ok) {
        await record("done", {
          file: path.basename(result.outputPath), sha256: result.quality?.sha256,
          width: result.quality?.width, height: result.quality?.height,
          fps: Number.isInteger(options?.fps) ? options.fps : timeline.fps,
          captions: timeline.subtitleTrack.length,
          media: timeline.mediaTrack.length,
          findings: result.quality?.findings.length,
        });
      } else if (result.canceled) {
        await record("canceled");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 200) : "导出异常";
      await record("failed", { error: message });
      await finish("failed", message);
      throw error;
    }
    await finish(result.ok ? "done" : "canceled");
    return result;
  });

  ipcMain.handle("desktop:inspect-project-mp4", async (_event, target, options) => {
    const started = Date.now();
    const { workspace, timeline } = await readPinnedRenderTarget(target);
    const report = await workspace.runQc(timeline, { deepMediaScan: false, readOnly: true });
    const blocker = report.findings.find(({ severity }) => severity === "blocker");
    if (blocker) throw new Error(blocker.detail);
    const result = await renderOffscreenMp4(path.join(app.getPath("temp"), "ClipForge-check.mp4"), {
      ...options, format: "mp4",
    }, timeline, true);
    if (result.ok) {
      await workspace.readVisualRenderTimeline(target);
      await workspace.appendProvenance("qc", "试渲染自查完成", Date.now() - started, {
        timelineTag: target.timelineTag, findings: result.quality?.findings.length,
      }, target.projectId);
    }
    return result;
  });

  ipcMain.handle("desktop:cancel-render", async () => {
    const render = activeRender;
    if (!render) return { canceled: false };
    render.canceled = true;
    render.master.abort();
    render.ffmpeg?.stdin?.destroy();
    render.ffmpeg?.kill("SIGTERM");
    if (render.offscreen && !render.offscreen.isDestroyed()) {
      render.offscreen.destroy();
    }
    return { canceled: true };
  });

  ipcMain.handle("desktop:reveal-in-folder", async (_event, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  });
}

async function openWindow() {
  if (!service) {
    if (app.isPackaged) {
      process.env.AUTO_STUDIO_BACKEND_BINARY = path.join(
        process.resourcesPath,
        "backend",
        "auto-studio-backend" + (process.platform === "win32" ? ".exe" : ""),
      );
      process.env.AUTO_STUDIO_AI_BINARY = path.join(
        process.resourcesPath,
        "ai-service",
        "auto-studio-ai",
        "auto-studio-ai" + (process.platform === "win32" ? ".exe" : ""),
      );
    }
    const { startServer } = await import(
      pathToFileURL(path.join(__dirname, "../dist/server/server/main.js")).href
    );
    const requireEncryption = () => {
      if (!safeStorage.isEncryptionAvailable())
        throw new Error("系统安全存储不可用，请解锁系统钥匙串后重试");
    };
    const cipher = {
      encrypt: (value) => {
        requireEncryption();
        return safeStorage.encryptString(value).toString("base64");
      },
      decrypt: (value) => {
        requireEncryption();
        return safeStorage.decryptString(Buffer.from(value, "base64"));
      },
    };
    service = await startServer({
      port: 0,
      localMotionAssistant: true,
      directory: path.join(app.getPath("userData"), "workspace"),
      uiDir: path.join(__dirname, "../dist/ui"),
      cipher,
    });
  }

  registerDesktopIpc();
  setupDesktopMenu();

  const isMac = process.platform === "darwin";
  window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 680,
    title: "ClipForge · 视频剪辑工作台",
    backgroundColor: "#141416",
    autoHideMenuBar: !isMac,
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: { x: 14, y: 16 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (
      /^https?:\/\//.test(url) &&
      !new URL(url).username &&
      !new URL(url).password
    )
      void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== service.url) {
      event.preventDefault();
      if (
        /^https?:\/\//.test(url) &&
        !new URL(url).username &&
        !new URL(url).password
      )
        void shell.openExternal(url);
    }
  });
  window.webContents.session.setPermissionRequestHandler(
    (contents, permission, callback) =>
      callback(
        permission === "fullscreen" &&
          contents === window?.webContents &&
          new URL(contents.getURL()).origin === service.url,
      ),
  );
  window.webContents.session.setPermissionCheckHandler(
    (contents, permission, origin) =>
      permission === "fullscreen" &&
      contents === window?.webContents &&
      origin.replace(/\/$/, "") === service.url,
  );
  window.webContents.session.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({ title: "保存 ClipForge 导出文件" });
  });
  window.on("closed", () => {
    window = undefined;
    void recording.discard();
  });
  await window.loadURL(`${service.url}/?home=1`);
}

function handleStartupError(error) {
  dialog.showErrorBox("ClipForge 启动失败", error.message);
  app.quit();
}

if (primaryInstance) {
  app
    .whenReady()
    .then(async () => {
      const editorSession = session.defaultSession;
      const results = await Promise.allSettled([
        editorSession.clearCache(),
        editorSession.clearCodeCaches({ urls: [] }),
      ]);
      for (const result of results) {
        if (result.status === "rejected")
          console.warn(
            "ClipForge could not clear its startup cache",
            result.reason,
          );
      }
      await openWindow();
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0)
          void openWindow().catch(handleStartupError);
      });
    })
    .catch(handleStartupError);
} else {
  app.quit();
}
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", () => {
  if (service) {
    service.engine.shutdown();
    service.server.close();
  }
});

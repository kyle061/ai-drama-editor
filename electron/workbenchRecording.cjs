const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { powerMonitor } = require("electron");

const fps = 12;
const interval = 1000 / fps;
const idleThreshold = 3;

function workbenchRecorder({ executable, temporaryRoot, notify, importMedia }) {
  let current;
  let starting = false;

  const report = (session) => ({
    state: session?.state ?? "idle",
    seconds: (session?.frames ?? 0) / fps,
    error: session?.error,
  });

  function publish(session, state) {
    session.state = state;
    if (current === session) notify(report(session));
  }

  async function remove(session, reason) {
    clearTimeout(session.timer);
    if (current === session) {
      current = undefined;
      notify({ ...report(), error: reason });
    }
    session.child.stdin.destroy();
    if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill("SIGKILL");
    await session.exited;
    await fs.rm(session.directory, { recursive: true, force: true }).catch(() => undefined);
  }

  async function frame(session) {
    const freeToCapture = () => current === session && session.state !== "saving" &&
      session.state !== "retry" && !session.window.isDestroyed();
    if (!freeToCapture()) return;
    const waiting = () => session.window.isMinimized() || !session.window.isVisible() ||
      (session.idleOnly && powerMonitor.getSystemIdleTime() < idleThreshold);
    const write = (jpeg) => new Promise((resolve, reject) => {
      session.child.stdin.write(jpeg, (error) => error ? reject(error) : resolve());
    });
    let delay = 125;
    try {
      if (session.paused || waiting()) {
        session.lastAt = undefined;
        const state = session.paused ? "paused" : "waiting";
        if (session.state !== state) publish(session, state);
      } else {
        if (session.state !== "recording") publish(session, "recording");
        const image = await session.window.webContents.capturePage();
        if (!freeToCapture() || session.paused || waiting()) {
          session.lastAt = undefined;
          return;
        }
        if (image.isEmpty()) throw new Error("暂时无法读取工作台画面");
        const jpeg = image.toJPEG(86);
        const now = performance.now();
        if (session.lastAt !== undefined && now - session.lastAt > 2 * 1000) session.lastAt = undefined;
        const skipped = session.lastAt === undefined ? 0 : Math.max(0, Math.round((now - session.lastAt) / interval) - 1);
        for (let index = 0; index < skipped && freeToCapture() && !session.paused; index++) {
          await write(session.lastFrame);
          session.frames++;
        }
        if (!freeToCapture() || session.paused) return;
        await write(jpeg);
        session.lastFrame = jpeg;
        session.frames++;
        session.lastAt = session.lastAt === undefined ? now : session.lastAt + (skipped + 1) * interval;
        if (session.frames === 1 || Math.floor(session.frames / fps) !== session.reportedSecond) {
          session.reportedSecond = Math.floor(session.frames / fps);
          notify(report(session));
        }
        delay = Math.max(0, session.lastAt + interval - performance.now());
      }
    } catch {
      if (freeToCapture()) await remove(session, "工作台录屏中断，无法保存当前画面。");
      return;
    } finally {
      if (freeToCapture()) {
        session.timer = setTimeout(() => {
          session.pending = frame(session);
        }, delay);
      }
    }
  }

  return {
    status: () => report(current),
    async start(window, idleOnly) {
      if (starting || current) throw new Error("请先结束当前录屏");
      if (window.isMinimized() || !window.isVisible()) throw new Error("请打开工作台窗口再开始录屏");
      starting = true;
      try {
        // Electron can return a Windows 8.3 temp path. The media importer expects the real path.
        const root = process.platform === "win32" ? await fs.realpath(temporaryRoot) : temporaryRoot;
        const directory = await fs.mkdtemp(path.join(root, "clipforge-workbench-"));
        if (window.isDestroyed()) {
          await fs.rm(directory, { recursive: true, force: true });
          throw new Error("工作台窗口已关闭");
        }
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const output = path.join(directory, "工作台录屏-" + stamp + ".mp4");
        const child = spawn(executable(), [
          "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps),
          "-vcodec", "mjpeg", "-i", "pipe:0", "-an", "-vf",
          "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          "-movflags", "+faststart", output,
        ], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
        child.stdin.on("error", () => {});
        const exited = new Promise((resolve) => {
          child.once("error", () => resolve(false));
          child.once("close", (code) => resolve(code === 0));
        });
        const session = { window, directory, output, child, idleOnly, exited, frames: 0, paused: false, reportedSecond: 0 };
        current = session;
        publish(session, idleOnly ? "waiting" : "recording");
        session.timer = setTimeout(() => { session.pending = frame(session); }, interval * 2);
        void exited.then((ok) => {
          if (!ok && current === session && session.state !== "saving") {
            void remove(session, "录屏编码中断，请重新开始录制。");
          }
        });
        return report(current);
      } finally {
        starting = false;
      }
    },
    pause(paused) {
      const session = current;
      if (!session || session.state === "saving" || session.state === "retry") return report(session);
      session.paused = paused;
      session.lastAt = undefined;
      publish(session, paused ? "paused" : session.idleOnly ? "waiting" : "recording");
      return report(session);
    },
    async stop() {
      const session = current;
      if (!session || session.state === "saving") throw new Error("当前没有可保存的工作台录屏");
      const retry = session.state === "retry";
      session.error = undefined;
      publish(session, "saving");
      clearTimeout(session.timer);
      if (!retry) {
        await session.pending;
        session.child.stdin.end();
        if (!await session.exited || session.frames === 0) {
          await remove(session);
          throw new Error("录屏没有可保存的画面");
        }
      }
      try {
        const { asset } = await importMedia(session.output);
        await remove(session);
        return { asset, seconds: session.frames / fps };
      } catch (error) {
        session.error = error instanceof Error ? error.message : "无法保存工作台录屏";
        publish(session, "retry");
        throw error;
      }
    },
    async discard() {
      if (current && current.state !== "saving") await remove(current);
      return report(current);
    },
  };
}

module.exports = { workbenchRecorder };

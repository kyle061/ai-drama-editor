import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();
const defaultTimeline = path.join(root, "public", "workspace", "timeline.json");
const defaultFramesDir = path.join(root, ".motion", "frames");

function runCmd(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: "pipe" });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${bin} exited ${code}: ${stderr}`));
    });
  });
}

async function captureWithPlaywright(baseUrl, timeline, framesDir, fps) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: timeline.width, height: timeline.height },
      deviceScaleFactor: 1,
    });
    const totalFrames = Math.max(1, Math.ceil(timeline.durationSec * fps));
    await page.goto(`${baseUrl}/?t=0&render=1`, {
      waitUntil: "networkidle",
    });
    await page.waitForFunction(
      () =>
        Boolean(window.__motionReady) &&
        Boolean(document.querySelector('[data-motion-stage="true"]')),
      { timeout: 15000 },
    );

    for (let i = 0; i < totalFrames; i++) {
      const t = Number((i / fps).toFixed(4));
      const out = path.join(
        framesDir,
        `frame_${String(i + 1).padStart(6, "0")}.png`,
      );
      await page.evaluate(
        (sec) =>
          new Promise((resolve) => {
            if (typeof window.__setMotionTime === "function") {
              window.__setMotionTime(sec);
            }
            requestAnimationFrame(() => {
              const vid = document.querySelector('[data-motion-stage="true"] video');
              if (vid && vid.seeking) {
                const done = () => requestAnimationFrame(resolve);
                const timer = setTimeout(done, 400);
                vid.addEventListener(
                  "seeked",
                  () => {
                    clearTimeout(timer);
                    done();
                  },
                  { once: true },
                );
              } else {
                requestAnimationFrame(resolve);
              }
            });
          }),
        t,
      );
      await page.screenshot({ path: out });
      if ((i + 1) % fps === 0 || i + 1 === totalFrames) {
        console.log(`已截取 ${i + 1}/${totalFrames} 帧`);
      }
    }
  } finally {
    await browser.close();
  }
}

async function captureWithChromeCli(baseUrl, timeline, framesDir, fps) {
  const chromeBin =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!fs.existsSync(chromeBin)) {
    throw new Error(
      "未安装 playwright 且未找到 Google Chrome，请运行 `npm i -D playwright` 后重试。",
    );
  }
  const totalFrames = Math.max(1, Math.ceil(timeline.durationSec * fps));
  for (let i = 0; i < totalFrames; i++) {
    const t = (i / fps).toFixed(4);
    const out = path.join(
      framesDir,
      `frame_${String(i + 1).padStart(6, "0")}.png`,
    );
    await runCmd(chromeBin, [
      "--headless=new",
      "--disable-gpu",
      `--window-size=${timeline.width},${timeline.height}`,
      `--screenshot=${out}`,
      `${baseUrl}/?t=${t}&render=1`,
    ]);
    if ((i + 1) % fps === 0 || i + 1 === totalFrames) {
      console.log(`已截取 ${i + 1}/${totalFrames} 帧`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const urlIdx = args.indexOf("--url");
  const fpsIdx = args.indexOf("--fps");
  const tlIdx = args.indexOf("--timeline");
  const baseUrl = (urlIdx >= 0 && args[urlIdx + 1]) || "http://127.0.0.1:5173";
  const timelinePath =
    tlIdx >= 0 && args[tlIdx + 1]
      ? path.resolve(args[tlIdx + 1])
      : defaultTimeline;
  const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
  const fps =
    fpsIdx >= 0 && Number(args[fpsIdx + 1])
      ? Number(args[fpsIdx + 1])
      : timeline.fps || 30;

  await fsp.rm(defaultFramesDir, { recursive: true, force: true });
  await fsp.mkdir(defaultFramesDir, { recursive: true });

  try {
    await captureWithPlaywright(baseUrl, timeline, defaultFramesDir, fps);
  } catch (err) {
    if (String(err.message).includes("Cannot find package 'playwright'")) {
      console.log("未检测到 playwright，切换至 Chrome 无头截图回退方案…");
      await captureWithChromeCli(baseUrl, timeline, defaultFramesDir, fps);
    } else {
      throw err;
    }
  }
  console.log(`✓ 逐帧截图完成 -> ${path.relative(root, defaultFramesDir)}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

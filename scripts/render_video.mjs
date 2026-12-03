import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = process.cwd();
const defaultTimeline = path.join(root, "public", "workspace", "timeline.json");
const defaultFramesDir = path.join(root, ".motion", "frames");
const defaultOut = path.join(root, "output", "final.mp4");

function resolveFfmpeg() {
  try {
    const bin = require("ffmpeg-static");
    if (bin && fs.existsSync(bin)) return bin;
  } catch {
    // ignore
  }
  return "ffmpeg";
}

export function buildFfmpegArgs({
  timeline,
  framesDir,
  outPath,
  rootDir = root,
}) {
  const fps = timeline.fps || 30;
  const args = [
    "-y",
    "-framerate",
    String(fps),
    "-i",
    path.join(framesDir, "frame_%06d.png"),
  ];

  const audioInputs = [];
  for (const track of timeline.audioTracks || []) {
    const abs = path.isAbsolute(track.src)
      ? track.src
      : path.resolve(
          rootDir,
          "public",
          "workspace",
          track.src.replace(/^\//, ""),
        );
    if (fs.existsSync(abs)) {
      audioInputs.push({
        file: abs,
        delayMs: Math.max(0, Math.round((track.start || 0) * 1000)),
        volume: track.volume ?? 1,
      });
    }
  }

  for (const clip of timeline.motionTrack || []) {
    if (!clip.sfx?.name) continue;
    const sfxFile = clip.sfx.src
      ? path.resolve(
          rootDir,
          "public",
          "workspace",
          clip.sfx.src.replace(/^\//, ""),
        )
      : path.join(
          rootDir,
          "public",
          "workspace",
          "sfx",
          `${clip.sfx.name}.wav`,
        );
    if (fs.existsSync(sfxFile)) {
      audioInputs.push({
        file: sfxFile,
        delayMs: Math.max(
          0,
          Math.round((clip.start || 0) * 1000 + (clip.sfx.offsetMs || 0)),
        ),
        volume: clip.sfx.volume ?? 0.85,
      });
    }
  }

  for (const input of audioInputs) {
    args.push("-i", input.file);
  }

  if (audioInputs.length > 0) {
    const filters = audioInputs.map((a, idx) => {
      const inputIdx = idx + 1;
      return `[${inputIdx}:a]adelay=${a.delayMs}|${a.delayMs},volume=${a.volume}[a${idx}]`;
    });
    const mixInputs = audioInputs.map((_, idx) => `[a${idx}]`).join("");
    filters.push(
      `${mixInputs}amix=inputs=${audioInputs.length}:duration=longest:dropout_transition=2,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
    );
    args.push("-filter_complex", filters.join(";"));
    args.push("-map", "0:v", "-map", "[aout]");
    args.push("-c:a", "aac", "-b:a", "192k");
  } else {
    args.push("-map", "0:v");
  }

  args.push(
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-shortest",
    outPath,
  );
  return args;
}

async function main() {
  const args = process.argv.slice(2);
  const tlIdx = args.indexOf("--timeline");
  const outIdx = args.indexOf("--out");
  const timelinePath =
    tlIdx >= 0 && args[tlIdx + 1]
      ? path.resolve(args[tlIdx + 1])
      : defaultTimeline;
  const outPath =
    outIdx >= 0 && args[outIdx + 1]
      ? path.resolve(args[outIdx + 1])
      : defaultOut;

  const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
  if (!fs.existsSync(defaultFramesDir)) {
    throw new Error(
      "未找到帧序列目录 .motion/frames，请先执行 `npm run motion:frames`",
    );
  }
  await fsp.mkdir(path.dirname(outPath), { recursive: true });

  const ffmpegBin = resolveFfmpeg();
  const ffArgs = buildFfmpegArgs({
    timeline,
    framesDir: defaultFramesDir,
    outPath,
  });

  await new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, ffArgs, { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}`));
    });
  });

  console.log(
    `✓ 已导出 H.264 MP4 (-16 LUFS) -> ${path.relative(root, outPath)}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

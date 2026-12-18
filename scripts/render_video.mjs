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

export function buildAudioFilterGraph(
  audioInputs,
  { ducking = true, voiceEnhance = true } = {},
) {
  if (!audioInputs.length) return null;

  const filters = [];
  const voiceIndices = [];
  const bgmIndices = [];
  const sfxIndices = [];

  audioInputs.forEach((a, idx) => {
    const inputIdx = idx + 1;
    const role = a.role || "sfx";
    const isVoice = role === "voiceover" || role === "voice";
    const chain = [];
    const srcStart = Number(a.sourceStart || 0);
    const clipDur = Number(a.durationSec || 0);
    if (srcStart > 0 || clipDur > 0) {
      const trimParts = [];
      if (srcStart > 0) trimParts.push(`start=${srcStart.toFixed(3)}`);
      if (clipDur > 0) trimParts.push(`duration=${clipDur.toFixed(3)}`);
      chain.push(`atrim=${trimParts.join(":")}`, "asetpts=PTS-STARTPTS");
    }
    const fadeInSec = Number(a.fadeInSec || 0);
    const fadeOutSec = Number(a.fadeOutSec || 0);
    if (fadeInSec > 0) {
      chain.push(`afade=t=in:st=0:d=${fadeInSec.toFixed(3)}`);
    }
    if (fadeOutSec > 0 && clipDur > fadeOutSec) {
      chain.push(
        `afade=t=out:st=${Math.max(0, clipDur - fadeOutSec).toFixed(3)}:d=${fadeOutSec.toFixed(3)}`,
      );
    } else if (role === "bgm" && clipDur >= 1.5) {
      const fadeDur = Math.min(1.2, clipDur * 0.15);
      const fadeStart = Math.max(0, clipDur - fadeDur);
      chain.push(`afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeDur.toFixed(3)}`);
    }
    chain.push(`adelay=${a.delayMs}|${a.delayMs}`);
    if (isVoice && voiceEnhance) {
      chain.push("highpass=f=80", "afftdn=nf=-25");
    }
    chain.push(`volume=${a.volume}`);
    filters.push(`[${inputIdx}:a]${chain.join(",")}[a${idx}]`);
    if (isVoice) voiceIndices.push(idx);
    else if (role === "bgm") bgmIndices.push(idx);
    else sfxIndices.push(idx);
  });

  const mixLabels = [];
  if (ducking && voiceIndices.length > 0 && bgmIndices.length > 0) {
    // Combine voiceover(s) into a sidechain trigger + main voice bus.
    let voBusLabel = `a${voiceIndices[0]}`;
    if (voiceIndices.length > 1) {
      const voIn = voiceIndices.map((i) => `[a${i}]`).join("");
      filters.push(
        `${voIn}amix=inputs=${voiceIndices.length}:duration=longest:dropout_transition=0[vobus]`,
      );
      voBusLabel = "vobus";
    }
    const splitCount = 1 + bgmIndices.length;
    const scLabels = bgmIndices.map((_, n) => `[vo_sc${n}]`);
    filters.push(
      `[${voBusLabel}]asplit=${splitCount}[vo_main]${scLabels.join("")}`,
    );
    mixLabels.push("[vo_main]");

    bgmIndices.forEach((bgmIdx, n) => {
      const duckOut = `[bgm_duck${n}]`;
      filters.push(
        `[a${bgmIdx}][vo_sc${n}]sidechaincompress=threshold=0.04:ratio=6:attack=25:release=250:makeup=1${duckOut}`,
      );
      mixLabels.push(duckOut);
    });

    for (const sfxIdx of sfxIndices) {
      mixLabels.push(`[a${sfxIdx}]`);
    }
  } else {
    for (let idx = 0; idx < audioInputs.length; idx++) {
      mixLabels.push(`[a${idx}]`);
    }
  }

  if (mixLabels.length === 1) {
    filters.push(`${mixLabels[0]}loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
  } else {
    filters.push(
      `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=2,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
    );
  }
  return filters.join(";");
}

export function buildFfmpegArgs({
  timeline,
  framesDir,
  outPath,
  rootDir = root,
  ducking = true,
  voiceEnhance = true,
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
    if (track.muted) continue;
    if (track.gainPoints?.length) throw new Error("此时间线包含音量点，请使用 ClipForge 桌面版导出。");
    const rawSrc = String(track.src || "");
    if (!rawSrc || rawSrc.startsWith("blob:") || rawSrc.startsWith("http")) {
      continue;
    }
    let abs;
    if (rawSrc.startsWith("/__motion/media/")) {
      const name = path.basename(decodeURIComponent(rawSrc.slice("/__motion/media/".length)));
      abs = path.resolve(rootDir, "public", "workspace", "media", name);
    } else if (rawSrc.startsWith("/__motion/bgm/")) {
      const u = new URL("http://127.0.0.1" + rawSrc);
      const preset = decodeURIComponent(u.pathname.slice("/__motion/bgm/".length)).replace(/\.wav$/i, "");
      const durKey = Math.max(2, Math.min(180, Math.round((Number(u.searchParams.get("duration")) || 15) * 10) / 10));
      abs = path.resolve(rootDir, "public", "workspace", "bgm", `${preset}_${durKey}s.wav`);
    } else {
      abs = path.isAbsolute(rawSrc)
        ? rawSrc
        : path.resolve(
            rootDir,
            "public",
            "workspace",
            rawSrc.replace(/^\//, ""),
          );
    }
    if (fs.existsSync(abs)) {
      const durationSec =
        typeof track.end === "number" && typeof track.start === "number" && track.end > track.start
          ? Number((track.end - track.start).toFixed(3))
          : 0;
      audioInputs.push({
        file: abs,
        role: track.role || "voiceover",
        delayMs: Math.max(0, Math.round((track.start || 0) * 1000)),
        sourceStart: Math.max(0, Number(track.sourceStart || 0)),
        durationSec,
        fadeInSec: Math.max(0, Number(track.fadeInSec || 0)),
        fadeOutSec: Math.max(0, Number(track.fadeOutSec || 0)),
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
        role: "sfx",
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

  const filterGraph = buildAudioFilterGraph(audioInputs, {
    ducking,
    voiceEnhance,
  });
  if (filterGraph) {
    args.push("-filter_complex", filterGraph);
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
    ducking: !args.includes("--no-ducking"),
    voiceEnhance: !args.includes("--no-voice-enhance"),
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

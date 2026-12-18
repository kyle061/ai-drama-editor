import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = process.cwd();

function resolveFfmpeg() {
  try {
    const bin = require("ffmpeg-static");
    if (bin && fs.existsSync(bin)) return bin;
  } catch {
    // ignore
  }
  return "ffmpeg";
}

function resolveFfprobe() {
  try {
    const pkg = require("ffprobe-static");
    const bin = typeof pkg === "string" ? pkg : pkg?.path;
    if (bin && fs.existsSync(bin)) return bin;
  } catch {
    // ignore
  }
  return "ffprobe";
}

export function parseVolumeDetect(stderr) {
  const meanMatch = String(stderr || "").match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  const maxMatch = String(stderr || "").match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  return {
    meanVolumeDb: meanMatch ? Number(meanMatch[1]) : null,
    maxVolumeDb: maxMatch ? Number(maxMatch[1]) : null,
  };
}

export function parseBlackDetect(stderr) {
  const segments = [];
  const regex =
    /black_start:(\d+(?:\.\d+)?)\s+black_end:(\d+(?:\.\d+)?)\s+black_duration:(\d+(?:\.\d+)?)/g;
  let m;
  while ((m = regex.exec(String(stderr || ""))) !== null) {
    segments.push({
      start: Number(m[1]),
      end: Number(m[2]),
      duration: Number(m[3]),
    });
  }
  return segments;
}

export function evaluateQcMetrics({
  timeline,
  probe = {},
  audioStats = {},
  blackSegments = [],
}) {
  const errors = [];
  const warnings = [];
  const checks = [];

  // 1. Resolution check
  const expectedW = timeline?.width || 1080;
  const expectedH = timeline?.height || 1920;
  if (probe.width && probe.height) {
    const ok = probe.width === expectedW && probe.height === expectedH;
    checks.push({
      name: "resolution",
      passed: ok,
      expected: `${expectedW}x${expectedH}`,
      actual: `${probe.width}x${probe.height}`,
    });
    if (!ok) {
      errors.push(
        `分辨率不匹配: 预期 ${expectedW}x${expectedH}，实际 ${probe.width}x${probe.height}`,
      );
    }
  }

  // 2. Duration check
  const expectedDur = timeline?.durationSec || 0;
  if (typeof probe.durationSec === "number" && expectedDur > 0) {
    const delta = Math.abs(probe.durationSec - expectedDur);
    const ok = delta <= 0.5;
    checks.push({
      name: "duration",
      passed: ok,
      expected: expectedDur,
      actual: Number(probe.durationSec.toFixed(3)),
      deltaSec: Number(delta.toFixed(3)),
    });
    if (!ok) {
      errors.push(
        `时长偏差过大: 预期 ${expectedDur}s，实际 ${probe.durationSec.toFixed(2)}s (偏差 ${delta.toFixed(2)}s)`,
      );
    }
  }

  // 3. Audio loudness & clipping check
  if (typeof audioStats.maxVolumeDb === "number") {
    const clipping = audioStats.maxVolumeDb > -0.2;
    checks.push({
      name: "audio_peak",
      passed: !clipping,
      maxVolumeDb: audioStats.maxVolumeDb,
      meanVolumeDb: audioStats.meanVolumeDb,
    });
    if (clipping) {
      warnings.push(
        `音频峰值过高 (${audioStats.maxVolumeDb} dB)，可能存在削波爆音`,
      );
    }
  }
  if (typeof audioStats.meanVolumeDb === "number" && audioStats.meanVolumeDb < -50) {
    warnings.push(
      `音频平均音量过低 (${audioStats.meanVolumeDb} dB)，请检查音轨是否静音`,
    );
  }

  // 4. Black frame check
  const longBlacks = blackSegments.filter((s) => s.duration >= 0.4);
  checks.push({
    name: "black_frames",
    passed: longBlacks.length === 0,
    count: longBlacks.length,
    segments: longBlacks,
  });
  if (longBlacks.length > 0) {
    warnings.push(
      `检测到 ${longBlacks.length} 处 >=0.4s 的黑屏片段 (${longBlacks.map((b) => `${b.start}s-${b.end}s`).join(", ")})`,
    );
  }

  return {
    passed: errors.length === 0,
    checkedAt: new Date().toISOString(),
    checks,
    errors,
    warnings,
  };
}

function runProbe(videoPath) {
  const res = spawnSync(
    resolveFfprobe(),
    [
      "-v",
      "error",
      "-show_entries",
      "stream=width,height,codec_type:format=duration",
      "-of",
      "json",
      videoPath,
    ],
    { encoding: "utf8" },
  );
  if (res.error || res.status !== 0) {
    return { available: false };
  }
  const parsed = JSON.parse(res.stdout || "{}");
  const videoStream = (parsed.streams || []).find(
    (s) => s.codec_type === "video",
  );
  return {
    available: true,
    width: videoStream?.width,
    height: videoStream?.height,
    durationSec: parsed.format?.duration ? Number(parsed.format.duration) : undefined,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const vIdx = args.indexOf("--video");
  const tlIdx = args.indexOf("--timeline");
  const outIdx = args.indexOf("--out");

  const videoPath =
    vIdx >= 0 && args[vIdx + 1]
      ? path.resolve(args[vIdx + 1])
      : path.join(root, "output", "final.mp4");
  const timelinePath =
    tlIdx >= 0 && args[tlIdx + 1]
      ? path.resolve(args[tlIdx + 1])
      : path.join(root, "public", "workspace", "timeline.json");
  const outPath =
    outIdx >= 0 && args[outIdx + 1]
      ? path.resolve(args[outIdx + 1])
      : path.join(root, "output", "qc_report.json");

  if (!fs.existsSync(videoPath)) {
    throw new Error(`未找到成片文件: ${videoPath}`);
  }
  const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
  const probe = runProbe(videoPath);

  const ffmpegBin = resolveFfmpeg();
  const volRun = spawnSync(
    ffmpegBin,
    ["-i", videoPath, "-af", "volumedetect", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const blackRun = spawnSync(
    ffmpegBin,
    [
      "-i",
      videoPath,
      "-vf",
      "blackdetect=d=0.4:pix_th=0.10",
      "-an",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );

  const report = evaluateQcMetrics({
    timeline,
    probe,
    audioStats: parseVolumeDetect(volRun.stderr),
    blackSegments: parseBlackDetect(blackRun.stderr),
  });

  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

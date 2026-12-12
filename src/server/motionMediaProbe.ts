import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import {
  detectBeatsFromMonoPcm,
  type BeatAnalysisResult,
} from "../shared/beatDetector.js";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

export function resolveFfmpegPath(): string {
  try {
    const bin = require("ffmpeg-static");
    if (typeof bin === "string" && bin && fs.existsSync(bin)) return bin;
  } catch {
    // fall back to PATH
  }
  return "ffmpeg";
}

export function resolveFfprobePath(): string {
  try {
    const mod = require("ffprobe-static");
    const bin = typeof mod === "string" ? mod : mod?.path;
    if (typeof bin === "string" && bin && fs.existsSync(bin)) return bin;
  } catch {
    // fall back to PATH
  }
  return "ffprobe";
}

export interface MediaProbeInfo {
  ok: boolean;
  error?: string;
  sizeBytes: number;
  formatName: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  sampleRate: number;
  channels: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface MediaLoudnessReport {
  ok: boolean;
  error?: string;
  integratedLufs: number | null;
  loudnessRangeLu: number | null;
  truePeakDbtp: number | null;
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  targetLufs: number;
  withinTolerance: boolean;
  clippingRisk: boolean;
  abruptJumpSec?: number;
}

export interface MediaSignalQcScan {
  blackIntervals: Array<{ start: number; end: number; duration: number }>;
  silenceIntervals: Array<{ start: number; end: number; duration: number }>;
  loudness: MediaLoudnessReport;
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

function parseFrameRate(raw?: string): number {
  if (!raw || raw === "0/0") return 0;
  const parts = raw.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(2));
    }
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : 0;
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeInfo> {
  const empty: MediaProbeInfo = {
    ok: false,
    sizeBytes: 0,
    formatName: "",
    durationSec: 0,
    width: 0,
    height: 0,
    fps: 0,
    videoCodec: "",
    audioCodec: "",
    sampleRate: 0,
    channels: 0,
    hasVideo: false,
    hasAudio: false,
  };

  let stat: fs.Stats;
  try {
    stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size === 0) {
      return { ...empty, error: "文件不存在或为空文件（0 字节）" };
    }
  } catch {
    return { ...empty, error: "无法访问媒体文件" };
  }

  try {
    const { stdout } = await execFileAsync(
      resolveFfprobePath(),
      [
        "-v",
        "error",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        filePath,
      ],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout || "{}");
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const format = parsed.format || {};
    const vStream = streams.find((s: { codec_type?: string }) => s.codec_type === "video");
    const aStream = streams.find((s: { codec_type?: string }) => s.codec_type === "audio");
    if (!vStream && !aStream) {
      return {
        ...empty,
        sizeBytes: stat.size,
        error: "文件损坏或不包含有效的音视频/图像流",
      };
    }
    const rawDuration =
      Number(format.duration) ||
      Number(vStream?.duration) ||
      Number(aStream?.duration) ||
      0;
    const durationSec = Number.isFinite(rawDuration) && rawDuration > 0
      ? Number(rawDuration.toFixed(3))
      : 0;

    return {
      ok: true,
      sizeBytes: stat.size,
      formatName: String(format.format_name || ""),
      durationSec,
      width: Number(vStream?.width || 0),
      height: Number(vStream?.height || 0),
      fps: parseFrameRate(vStream?.avg_frame_rate || vStream?.r_frame_rate),
      videoCodec: String(vStream?.codec_name || "").toUpperCase(),
      audioCodec: String(aStream?.codec_name || "").toUpperCase(),
      sampleRate: Number(aStream?.sample_rate || 0),
      channels: Number(aStream?.channels || 0),
      hasVideo: Boolean(vStream),
      hasAudio: Boolean(aStream),
    };
  } catch (err) {
    return {
      ...empty,
      sizeBytes: stat.size,
      error: `媒体解析失败（可能已损坏或编码不受支持）: ${
        err instanceof Error ? err.message.slice(0, 180) : String(err)
      }`,
    };
  }
}

export async function measureAudioLoudness(
  filePath: string,
  targetLufs = -16,
): Promise<MediaLoudnessReport> {
  const probe = await probeMediaFile(filePath);
  if (!probe.ok || !probe.hasAudio) {
    return {
      ok: false,
      error: probe.error || "文件不含音轨",
      integratedLufs: null,
      loudnessRangeLu: null,
      truePeakDbtp: null,
      meanVolumeDb: null,
      maxVolumeDb: null,
      targetLufs,
      withinTolerance: true,
      clippingRisk: false,
    };
  }

  try {
    const { stderr } = await execFileAsync(
      resolveFfmpegPath(),
      [
        "-hide_banner",
        "-nostats",
        "-i",
        filePath,
        "-vn",
        "-af",
        "ebur128=peak=true,volumedetect",
        "-f",
        "null",
        "-",
      ],
      { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
    );

    const summaryIdx = stderr.lastIndexOf("Summary:");
    const summaryText = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr;
    const iMatch = summaryText.match(/\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
    const lraMatch = summaryText.match(/\bLRA:\s*(\d+(?:\.\d+)?)\s*LU/);
    const peakMatch = summaryText.match(/\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/);
    const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
    const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);

    // Check momentary loudness series for abrupt >12 LU jump between consecutive seconds
    const momentaryRegex = /t:\s*(\d+(?:\.\d+)?)\s+TARGET:[^M]+M:\s*(-?\d+(?:\.\d+)?)/g;
    let prevM: number | null = null;
    let abruptJumpSec: number | undefined;
    let m: RegExpExecArray | null;
    while ((m = momentaryRegex.exec(stderr)) !== null) {
      const t = Number(m[1]);
      const val = Number(m[2]);
      if (Number.isFinite(val) && val > -55) {
        if (prevM !== null && Math.abs(val - prevM) >= 14 && abruptJumpSec === undefined) {
          abruptJumpSec = Number(t.toFixed(2));
        }
        prevM = val;
      }
    }

    const integratedLufs = iMatch ? Number(iMatch[1]) : null;
    const loudnessRangeLu = lraMatch ? Number(lraMatch[1]) : null;
    const truePeakDbtp = peakMatch
      ? Number(peakMatch[1])
      : maxMatch
        ? Number(maxMatch[1])
        : null;
    const meanVolumeDb = meanMatch ? Number(meanMatch[1]) : null;
    const maxVolumeDb = maxMatch ? Number(maxMatch[1]) : null;

    const withinTolerance =
      integratedLufs === null ? true : Math.abs(integratedLufs - targetLufs) <= 1.5;
    const clippingRisk =
      (truePeakDbtp !== null && truePeakDbtp > -1.0) ||
      (maxVolumeDb !== null && maxVolumeDb > -0.5);

    return {
      ok: true,
      integratedLufs,
      loudnessRangeLu,
      truePeakDbtp,
      meanVolumeDb,
      maxVolumeDb,
      targetLufs,
      withinTolerance,
      clippingRisk,
      ...(abruptJumpSec !== undefined ? { abruptJumpSec } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : "响度检测失败",
      integratedLufs: null,
      loudnessRangeLu: null,
      truePeakDbtp: null,
      meanVolumeDb: null,
      maxVolumeDb: null,
      targetLufs,
      withinTolerance: true,
      clippingRisk: false,
    };
  }
}

export async function scanMediaBlackAndSilence(
  filePath: string,
  options?: {
    blackMinDurSec?: number;
    silenceNoiseDb?: number;
    silenceMinDurSec?: number;
    targetLufs?: number;
  },
): Promise<MediaSignalQcScan> {
  const probe = await probeMediaFile(filePath);
  const blackIntervals: Array<{ start: number; end: number; duration: number }> = [];
  const silenceIntervals: Array<{ start: number; end: number; duration: number }> = [];

  if (probe.ok && probe.hasVideo) {
    try {
      const minDur = options?.blackMinDurSec ?? 0.25;
      const { stderr } = await execFileAsync(
        resolveFfmpegPath(),
        [
          "-hide_banner",
          "-nostats",
          "-i",
          filePath,
          "-vf",
          `blackdetect=d=${minDur}:pix_th=0.10`,
          "-an",
          "-f",
          "null",
          "-",
        ],
        { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
      );
      const regex = /black_start:(\d+(?:\.\d+)?)\s+black_end:(\d+(?:\.\d+)?)\s+black_duration:(\d+(?:\.\d+)?)/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(stderr)) !== null) {
        blackIntervals.push({
          start: Number(Number(match[1]).toFixed(3)),
          end: Number(Number(match[2]).toFixed(3)),
          duration: Number(Number(match[3]).toFixed(3)),
        });
      }
    } catch {
      // non-fatal
    }
  }

  if (probe.ok && probe.hasAudio) {
    try {
      const noiseDb = options?.silenceNoiseDb ?? -38;
      const minDur = options?.silenceMinDurSec ?? 0.6;
      const { stderr } = await execFileAsync(
        resolveFfmpegPath(),
        [
          "-hide_banner",
          "-nostats",
          "-i",
          filePath,
          "-vn",
          "-af",
          `silencedetect=n=${noiseDb}dB:d=${minDur}`,
          "-f",
          "null",
          "-",
        ],
        { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
      );
      let currentStart: number | null = null;
      for (const line of stderr.split(/\r?\n/)) {
        const sMatch = line.match(/silence_start:\s*(\d+(?:\.\d+)?)/);
        if (sMatch) {
          currentStart = Number(sMatch[1]);
        }
        const eMatch = line.match(
          /silence_end:\s*(\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*(\d+(?:\.\d+)?)/,
        );
        if (eMatch) {
          const end = Number(eMatch[1]);
          const duration = Number(eMatch[2]);
          const start =
            currentStart !== null
              ? currentStart
              : Math.max(0, end - duration);
          silenceIntervals.push({
            start: Number(start.toFixed(3)),
            end: Number(end.toFixed(3)),
            duration: Number(duration.toFixed(3)),
          });
          currentStart = null;
        }
      }
    } catch {
      // non-fatal
    }
  }

  const loudness = await measureAudioLoudness(filePath, options?.targetLufs ?? -16);
  return { blackIntervals, silenceIntervals, loudness };
}

export async function detectAudioBeatsFromFile(
  filePath: string,
): Promise<BeatAnalysisResult> {
  const sampleRate = 11025;
  const { stdout } = await execFileAsync(
    resolveFfmpegPath(),
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      filePath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-f",
      "f32le",
      "pipe:1",
    ],
    {
      encoding: "buffer",
      timeout: 25000,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const buf = stdout as unknown as Buffer;
  const sampleCount = Math.floor(buf.byteLength / 4);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = buf.readFloatLE(i * 4);
  }
  return detectBeatsFromMonoPcm(samples, sampleRate);
}

export interface VideoSceneCutResult {
  ok: boolean;
  threshold: number;
  sceneCutsSec: number[];
  error?: string;
}

/**
 * Pure parser for FFmpeg `select='gt(scene,T)',showinfo` stderr output.
 */
export function parseFfmpegSceneCutStderr(stderr: string): number[] {
  const cuts: number[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    const m = line.match(/pts_time:\s*(\d+(?:\.\d+)?)/);
    if (m) {
      const t = Number(Number(m[1]).toFixed(3));
      if (Number.isFinite(t) && t > 0.1) {
        if (cuts.length === 0 || t - cuts[cuts.length - 1] >= 0.4) {
          cuts.push(t);
        }
      }
    }
  }
  return cuts;
}

/**
 * Detect real visual scene changes using bundled `ffmpeg-static` (0 extra dependencies).
 */
export async function detectVideoSceneCuts(
  filePath: string,
  threshold = 0.35,
): Promise<VideoSceneCutResult> {
  const clamped = Math.max(0.1, Math.min(0.9, threshold));
  try {
    const { stderr } = await execFileAsync(
      resolveFfmpegPath(),
      [
        "-hide_banner",
        "-i",
        filePath,
        "-vf",
        `select='gt(scene,${clamped})',showinfo`,
        "-f",
        "null",
        "-",
      ],
      {
        timeout: 30000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    return {
      ok: true,
      threshold: clamped,
      sceneCutsSec: parseFfmpegSceneCutStderr(stderr || ""),
    };
  } catch (err) {
    return {
      ok: false,
      threshold: clamped,
      sceneCutsSec: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Convenience helper returning detected visual scene cut timestamps (in seconds).
 */
export async function detectSceneChanges(
  filePath: string,
  threshold = 0.3,
): Promise<number[]> {
  const probe = await probeMediaFile(filePath);
  if (!probe.ok || !probe.hasVideo) return [];
  const res = await detectVideoSceneCuts(filePath, threshold);
  return res.ok ? res.sceneCutsSec : [];
}

export type FfmpegXfadeTransition = "fade" | "wipeleft" | "smoothleft" | "zoomin" | "dissolve";

export interface XfadeFilterGraphResult {
  filterComplex: string;
  videoOutLabel: string;
  audioOutLabel: string;
  totalOutputSec: number;
}

/**
 * Build a complete FFmpeg filter_complex graph with smooth `xfade` video transitions,
 * `acrossfade` audio joins, optional BGM `sidechaincompress` ducking, and platform `loudnorm`.
 */
export function buildFfmpegXfadeFilterGraph(params: {
  segmentDurationsSec: number[];
  transition?: FfmpegXfadeTransition;
  transitionDurationSec?: number;
  hasBgmInput?: boolean;
  bgmInputIndex?: number;
  targetLufs?: number;
  truePeakDb?: number;
}): XfadeFilterGraphResult {
  const durs = params.segmentDurationsSec.filter((d) => d > 0.1);
  const transition = params.transition ?? "fade";
  const td = Math.max(0.1, Math.min(0.8, params.transitionDurationSec ?? 0.3));
  const targetLufs = params.targetLufs ?? -14;
  const truePeak = params.truePeakDb ?? -1.0;

  if (durs.length <= 1) {
    const baseDur = durs[0] ?? 0;
    const filters: string[] = [];
    let aOut = "[0:a]";
    if (params.hasBgmInput && typeof params.bgmInputIndex === "number") {
      filters.push(
        `[${params.bgmInputIndex}:a]volume=0.25[bgm_lvl];[bgm_lvl][0:a]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=250[bgm_duck];[0:a][bgm_duck]amix=inputs=2:duration=first[amixed]`,
      );
      aOut = "[amixed]";
    }
    filters.push(`${aOut}loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=11[aout]`);
    return {
      filterComplex: filters.join(";"),
      videoOutLabel: "[0:v]",
      audioOutLabel: "[aout]",
      totalOutputSec: Number(baseDur.toFixed(3)),
    };
  }

  const filters: string[] = [];
  let prevV = "[0:v]";
  let prevA = "[0:a]";
  let timelineLen = durs[0];

  for (let i = 1; i < durs.length; i++) {
    const safeTd = Math.min(td, durs[i - 1] * 0.4, durs[i] * 0.4);
    const offset = Number(Math.max(0, timelineLen - safeTd).toFixed(3));
    const nextV = i === durs.length - 1 ? "[vout]" : `[vx${i}]`;
    const nextA = i === durs.length - 1 ? "[ajoin]" : `[ax${i}]`;
    filters.push(
      `${prevV}[${i}:v]xfade=transition=${transition}:duration=${safeTd.toFixed(3)}:offset=${offset}${nextV}`,
    );
    filters.push(
      `${prevA}[${i}:a]acrossfade=d=${safeTd.toFixed(3)}:c1=tri:c2=tri${nextA}`,
    );
    prevV = nextV;
    prevA = nextA;
    timelineLen = timelineLen + durs[i] - safeTd;
  }

  let finalAudioSrc = prevA;
  if (params.hasBgmInput && typeof params.bgmInputIndex === "number") {
    filters.push(
      `[${params.bgmInputIndex}:a]volume=0.25[bgm_lvl];[bgm_lvl]${prevA}sidechaincompress=threshold=0.03:ratio=6:attack=20:release=250[bgm_duck];${prevA}[bgm_duck]amix=inputs=2:duration=first[amixed]`,
    );
    finalAudioSrc = "[amixed]";
  }
  filters.push(`${finalAudioSrc}loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=11[aout]`);

  return {
    filterComplex: filters.join(";"),
    videoOutLabel: prevV,
    audioOutLabel: "[aout]",
    totalOutputSec: Number(timelineLen.toFixed(3)),
  };
}

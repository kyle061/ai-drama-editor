import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import probeStatic from "ffprobe-static";
import { AppError } from "../core/errors.js";
import { nid } from "../core/ids.js";
import { clipDurationMs, clipSpeed, frameSize } from "../core/time.js";
import { filterToFfmpeg } from "../core/filters.js";
import type {
  AnalysisShot,
  Beat,
  Clip,
  MediaAsset,
  Project,
} from "../core/types.js";
import { toAss, toSrt } from "../core/subtitles.js";

const unpack = (file: string) =>
  file.replace(/app\.asar([/\\])/, "app.asar.unpacked$1");
const ffprobe = unpack(
  process.env.AUTO_STUDIO_FFPROBE || (probeStatic as { path: string }).path,
);
const ffmpeg = unpack(
  process.env.AUTO_STUDIO_FFMPEG || (ffmpegStatic as unknown as string),
);
export const binaries = { ffmpeg, ffprobe };

export function run(
  binary: string,
  args: string[],
  signal?: AbortSignal,
  onText?: (text: string) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc: ChildProcess = spawn(binary, args, {
      windowsHide: true,
      signal,
    });
    let output = "";
    let errors = "";
    proc.stdout?.on("data", (data: Buffer) => {
      output += data.toString();
    });
    proc.stderr?.on("data", (data: Buffer) => {
      errors = (errors + data.toString()).slice(-18000);
      onText?.(data.toString());
    });
    proc.on("error", reject);
    proc.on("close", (code) =>
      code === 0
        ? resolve(output || errors)
        : reject(
            new AppError(
              "media_failed",
              signal?.aborted
                ? "已取消媒体任务"
                : "媒体处理失败：" + errors.slice(-600),
            ),
          ),
    );
  });
}
export async function probe(
  file: string,
  name: string,
  origin: MediaAsset["origin"] = "import",
): Promise<MediaAsset> {
  const data = JSON.parse(
    await run(ffprobe, [
      "-v",
      "error",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      file,
    ]),
  );
  const video = data.streams?.find(
    (s: { codec_type: string }) => s.codec_type === "video",
  );
  const audio = data.streams?.find(
    (s: { codec_type: string }) => s.codec_type === "audio",
  );
  if (!video && !audio)
    throw new AppError("unsupported", "文件没有可识别的视频或音频轨道");
  const image = /\.(png|jpe?g|webp)$/i.test(name);
  const duration = image
    ? 5000
    : Math.round(
        Number(
          data.format?.duration || video?.duration || audio?.duration || 0,
        ) * 1000,
      );
  if (!Number.isFinite(duration) || duration <= 0)
    throw new AppError("bad_duration", "无法读取有效时长");
  const stat = await fs.stat(file);
  const rate = String(video?.avg_frame_rate || "0/1")
    .split("/")
    .map(Number);
  return {
    id: nid("asset"),
    kind: image ? "image" : video ? "video" : "audio",
    path: file,
    name,
    origin,
    durationMs: duration,
    width: video?.width,
    height: video?.height,
    fps: rate[0] / (rate[1] || 1),
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    hasAudio: !!audio,
    status: "ready",
    analysisStatus: "none",
    fingerprint: { size: stat.size, mtimeMs: stat.mtimeMs },
  };
}
export async function thumbnail(asset: MediaAsset, directory: string) {
  if (asset.kind === "audio" || asset.kind === "subtitle") return;
  const output = path.join(directory, asset.id + ".jpg");
  await fs.mkdir(directory, { recursive: true });
  await run(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    asset.path,
    "-frames:v",
    "1",
    "-vf",
    "scale=320:-2",
    output,
  ]);
}
const waveformJobs = new Map<string, Promise<string>>();
export async function waveform(
  asset: MediaAsset,
  directory: string,
): Promise<string> {
  if (!asset.hasAudio) throw new AppError("no_audio", "素材没有音轨");
  const output = path.join(directory, "waveforms", asset.id + ".png");
  try {
    await fs.access(output);
    return output;
  } catch {
    /* Build a local cache only when requested. */
  }
  let pending = waveformJobs.get(output);
  if (!pending) {
    pending = (async () => {
      await fs.mkdir(path.dirname(output), { recursive: true });
      await run(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        asset.path,
        "-filter_complex",
        "aformat=channel_layouts=mono,showwavespic=s=1600x80:colors=0x62cfc5:scale=sqrt",
        "-frames:v",
        "1",
        output,
      ]);
      return output;
    })().finally(() => waveformJobs.delete(output));
    waveformJobs.set(output, pending);
  }
  return pending;
}
export async function detectSilence(asset: MediaAsset): Promise<Beat[]> {
  if (!asset.hasAudio) return [];
  const text = await run(ffmpeg, [
    "-hide_banner",
    "-i",
    asset.path,
    "-af",
    "silencedetect=noise=-35dB:d=0.5",
    "-f",
    "null",
    "-",
  ]);
  const starts = [...text.matchAll(/silence_start: ([\d.]+)/g)].map(
    (m) => +m[1] * 1000,
  );
  const ends = [...text.matchAll(/silence_end: ([\d.]+)/g)].map(
    (m) => +m[1] * 1000,
  );
  return starts
    .map((start, i) => ({
      id: nid("beat"),
      kind: "pause" as const,
      assetId: asset.id,
      sourceInMs: Math.round(start + 80),
      sourceOutMs: Math.round((ends[i] ?? asset.durationMs) - 80),
      confidence: 0.85,
    }))
    .filter((b) => b.sourceOutMs - b.sourceInMs >= 260);
}

export async function detectScenes(
  asset: MediaAsset,
  pauses: Beat[] = [],
): Promise<AnalysisShot[]> {
  if (asset.kind !== "video" || asset.durationMs < 500) {
    return [
      {
        id: nid("ashot"),
        assetId: asset.id,
        sourceInMs: 0,
        sourceOutMs: asset.durationMs,
        label: "镜头 1",
      },
    ];
  }
  const cuts: number[] = [];
  try {
    const text = await run(ffmpeg, [
      "-hide_banner",
      "-i",
      asset.path,
      "-vf",
      "scale=320:-2,select='gt(scene,0.28)',showinfo",
      "-vsync",
      "vfr",
      "-f",
      "null",
      "-",
    ]);
    for (const match of text.matchAll(/pts_time:\s*([\d.]+)/g)) {
      const ms = Math.round(Number(match[1]) * 1000);
      if (
        ms > 700 &&
        ms < asset.durationMs - 700 &&
        (cuts.length === 0 || ms - cuts[cuts.length - 1] >= 800)
      ) {
        cuts.push(ms);
      }
    }
  } catch {
    /* Scene detection fallback below. */
  }
  // If no hard cuts were found in a longer single-take clip, use natural silence boundaries or 6s windows so AI can pick highlights.
  if (cuts.length === 0 && asset.durationMs > 8000) {
    const pauseMidpoints = pauses
      .map((b) => Math.round((b.sourceInMs + b.sourceOutMs) / 2))
      .filter((ms) => ms > 1500 && ms < asset.durationMs - 1500);
    if (pauseMidpoints.length > 0) {
      for (const ms of pauseMidpoints) {
        if (cuts.length === 0 || ms - cuts[cuts.length - 1] >= 1800)
          cuts.push(ms);
      }
    } else {
      const step = asset.durationMs > 45000 ? 8000 : 5000;
      for (let t = step; t < asset.durationMs - 1500; t += step) cuts.push(t);
    }
  }
  const points = [0, ...cuts, asset.durationMs];
  const shots: AnalysisShot[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (end - start < 200) continue;
    shots.push({
      id: nid("ashot"),
      assetId: asset.id,
      sourceInMs: start,
      sourceOutMs: end,
      label: `镜头 ${shots.length + 1}`,
    });
  }
  return shots;
}

export interface EnergyWindow {
  timeMs: number;
  rmsDb: number;
  energy: number;
}

export async function detectAudioEnergy(asset: MediaAsset): Promise<{
  windows: EnergyWindow[];
  peaks: Beat[];
}> {
  if (!asset.hasAudio) return { windows: [], peaks: [] };
  try {
    const text = await run(ffmpeg, [
      "-hide_banner",
      "-i",
      asset.path,
      "-af",
      "astats=metadata=1:reset=20,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level",
      "-f",
      "null",
      "-",
    ]);
    const windows: EnergyWindow[] = [];
    let currentTime = 0;
    for (const line of text.split(/\r?\n/)) {
      const tMatch = line.match(/pts_time:\s*([\d.]+)/);
      if (tMatch) {
        currentTime = Math.round(Number(tMatch[1]) * 1000);
        continue;
      }
      const rmsMatch = line.match(/RMS_level=([-\d.]+|-inf)/i);
      if (rmsMatch) {
        const rmsDb =
          rmsMatch[1].toLowerCase() === "-inf" ? -90 : Number(rmsMatch[1]);
        const clamped = Math.max(-60, Math.min(0, rmsDb));
        const energy = Number(((clamped + 60) / 60).toFixed(3));
        windows.push({ timeMs: currentTime, rmsDb, energy });
      }
    }
    if (windows.length < 3) return { windows, peaks: [] };
    const sorted = windows
      .map((w) => w.energy)
      .filter((e) => e > 0.15)
      .sort((a, b) => a - b);
    if (!sorted.length) return { windows, peaks: [] };
    const median = sorted[Math.floor(sorted.length * 0.5)];
    const p80 = sorted[Math.floor(sorted.length * 0.8)];
    // Require real dynamic range so flat tones or uniform noise don't produce false climax beats.
    if (p80 - median < 0.03) return { windows, peaks: [] };
    const threshold = Math.max(median + 0.08, p80);
    const rawPeaks: Array<{ start: number; end: number; maxEnergy: number }> =
      [];
    for (const w of windows) {
      if (w.energy >= threshold) {
        const last = rawPeaks[rawPeaks.length - 1];
        if (last && w.timeMs - last.end <= 1200) {
          last.end = Math.min(asset.durationMs, w.timeMs + 600);
          last.maxEnergy = Math.max(last.maxEnergy, w.energy);
        } else {
          rawPeaks.push({
            start: Math.max(0, w.timeMs - 400),
            end: Math.min(asset.durationMs, w.timeMs + 1600),
            maxEnergy: w.energy,
          });
        }
      }
    }
    const peaks: Beat[] = rawPeaks
      .sort((a, b) => b.maxEnergy - a.maxEnergy)
      .slice(0, 5)
      .map((item) => {
        const span = item.end - item.start;
        const start =
          span < 2200
            ? Math.max(0, item.start - Math.round((2200 - span) / 2))
            : item.start;
        const end = Math.min(
          asset.durationMs,
          span < 2200 ? start + 2600 : Math.min(item.start + 5000, item.end),
        );
        return {
          id: nid("beat"),
          kind: "conflict" as const,
          assetId: asset.id,
          sourceInMs: Math.round(start),
          sourceOutMs: Math.round(end),
          text: "高能情绪/冲突片段",
          confidence: Math.min(0.95, Number(item.maxEnergy.toFixed(2))),
          energy: Number(item.maxEnergy.toFixed(2)),
        };
      })
      .filter((b) => b.sourceOutMs - b.sourceInMs >= 500)
      .sort((a, b) => a.sourceInMs - b.sourceInMs);
    return { windows, peaks };
  } catch {
    return { windows: [], peaks: [] };
  }
}

export function scoreShotEnergy(
  shots: AnalysisShot[],
  windows: EnergyWindow[],
): AnalysisShot[] {
  if (!windows.length) return shots;
  return shots.map((shot) => {
    const inside = windows.filter(
      (w) => w.timeMs >= shot.sourceInMs && w.timeMs <= shot.sourceOutMs,
    );
    const energy = inside.length
      ? Number(
          (
            inside.reduce((sum, w) => sum + w.energy, 0) / inside.length
          ).toFixed(2),
        )
      : 0.4;
    return { ...shot, energy };
  });
}

export async function extractKeyframes(
  asset: MediaAsset,
  shots: AnalysisShot[],
  directory: string,
  maxFrames = 6,
): Promise<AnalysisShot[]> {
  if (asset.kind !== "video" || !shots.length) return shots;
  const dir = path.join(directory, "keyframes");
  await fs.mkdir(dir, { recursive: true });
  const step = Math.max(1, Math.ceil(shots.length / maxFrames));
  const out = [...shots];
  for (let i = 0; i < out.length; i += step) {
    const shot = out[i];
    const midSec = ((shot.sourceInMs + shot.sourceOutMs) / 2000).toFixed(3);
    const file = path.join(dir, `${shot.id}.jpg`);
    try {
      await run(ffmpeg, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        midSec,
        "-i",
        asset.path,
        "-frames:v",
        "1",
        "-vf",
        "scale=480:-2",
        "-q:v",
        "6",
        file,
      ]);
      out[i] = { ...shot, keyframePath: file };
    } catch {
      /* Non-critical keyframe failure. */
    }
  }
  return out;
}

export async function extractAudioForAsr(
  asset: MediaAsset,
  outputPath: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!asset.hasAudio) throw new AppError("no_audio", "该素材没有音轨，无法转写");
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await run(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      asset.path,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-b:a",
      "32k",
      outputPath,
    ],
    signal,
  );
  return outputPath;
}

function atempoFilters(speed: number): string[] {
  const filters: string[] = [];
  let remaining = speed;
  while (remaining > 2.0) {
    filters.push("atempo=2.0");
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push("atempo=0.5");
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.005) {
    filters.push(`atempo=${remaining.toFixed(4)}`);
  }
  return filters;
}

export interface RenderOptions {
  burnSubtitles?: boolean;
  subtitleMode?: "bilingual" | "source" | "translation" | string;
}

export async function renderProject(
  p: Project,
  signal: AbortSignal,
  progress: (value: number, phase: string) => void,
  options: RenderOptions = {},
) {
  const clips = p.clips
    .filter((c) => c.track === "video")
    .sort((a, b) => a.timelineInMs - b.timelineInMs);
  if (!clips.length) throw new AppError("no_video", "时间线上没有视频或图片");
  const { width, height } = frameSize(p.aspect, "1080");
  const temp = path.join(p.directory, "render", nid("job"));
  const outDir = path.join(p.directory, "exports");
  await fs.mkdir(temp, { recursive: true });
  await fs.mkdir(outDir, { recursive: true });
  const parts: string[] = [];
  let cursor = 0;
  const encode = [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(p.fps),
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "48000",
    "-ac",
    "2",
  ];
  const output = path.join(outDir, "成片-" + nid("export") + ".mp4");
  try {
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const a = p.assets.find((a) => a.id === c.assetId);
      if (!a || a.status !== "ready")
        throw new AppError(
          "missing",
          "素材缺失，先重新导入：" + (a?.name || c.assetId),
        );
      if (c.timelineInMs < cursor - 40)
        throw new AppError("overlap", "视频片段存在重叠，请先调整时间线");
      if (c.timelineInMs > cursor + 40) {
        const blank = path.join(temp, "gap" + i + ".mp4");
        await run(
          ffmpeg,
          [
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=" + width + "x" + height + ":r=" + p.fps,
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
            "-t",
            String((c.timelineInMs - cursor) / 1000),
            ...encode,
            "-shortest",
            blank,
          ],
          signal,
        );
        parts.push(blank);
      }
      const part = path.join(temp, i + ".mp4");
      const speed = clipSpeed(c);
      const sourceDuration = (c.sourceOutMs - c.sourceInMs) / 1000;
      const outDuration = clipDurationMs(c) / 1000;
      const args = ["-hide_banner", "-loglevel", "error", "-y"];
      if (a.kind === "image") args.push("-loop", "1");
      else
        args.push(
          "-ss",
          String(c.sourceInMs / 1000),
          "-t",
          String(sourceDuration),
        );
      args.push("-i", a.path);
      const imported =
        c.importedAudioAssetId &&
        p.assets.find((a) => a.id === c.importedAudioAssetId);
      const native = c.audioStatus === "native" && a.hasAudio;
      if (imported)
        args.push(
          "-ss",
          String(c.sourceInMs / 1000),
          "-t",
          String(sourceDuration),
          "-i",
          imported.path,
        );
      else if (!native)
        args.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");

      const vfParts: string[] = [
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}:(iw-ow)*${c.cropX}:(ih-oh)*${c.cropY}`,
        "setsar=1",
      ];
      if (a.kind !== "image" && Math.abs(speed - 1) > 0.005) {
        vfParts.push(`setpts=PTS/${speed.toFixed(4)}`);
      }
      vfParts.push(...filterToFfmpeg(c.filter));
      if (c.transitionIn) {
        const d = Math.min(outDuration / 2, c.transitionIn.durationMs / 1000);
        if (d > 0.03) {
          vfParts.push(
            c.transitionIn.type === "flash"
              ? `fade=t=in:st=0:d=${d.toFixed(3)}:color=white`
              : `fade=t=in:st=0:d=${d.toFixed(3)}`,
          );
        }
      }
      if (c.transitionOut) {
        const d = Math.min(outDuration / 2, c.transitionOut.durationMs / 1000);
        if (d > 0.03) {
          const st = Math.max(0, outDuration - d);
          vfParts.push(`fade=t=out:st=${st.toFixed(3)}:d=${d.toFixed(3)}`);
        }
      }

      const afParts: string[] = [];
      if ((imported || native) && Math.abs(speed - 1) > 0.005) {
        afParts.push(...atempoFilters(speed));
      }
      afParts.push(`volume=${c.volume}`);
      if (c.transitionIn && (imported || native)) {
        const d = Math.min(outDuration / 2, c.transitionIn.durationMs / 1000);
        if (d > 0.03) afParts.push(`afade=t=in:st=0:d=${d.toFixed(3)}`);
      }
      if (c.transitionOut && (imported || native)) {
        const d = Math.min(outDuration / 2, c.transitionOut.durationMs / 1000);
        if (d > 0.03) {
          const st = Math.max(0, outDuration - d);
          afParts.push(`afade=t=out:st=${st.toFixed(3)}:d=${d.toFixed(3)}`);
        }
      }
      afParts.push("apad");

      args.push(
        "-t",
        String(outDuration),
        "-map",
        "0:v:0",
        "-map",
        imported || !native ? "1:a:0" : "0:a:0",
        "-vf",
        vfParts.join(","),
        "-af",
        afParts.join(","),
        ...encode,
        "-shortest",
        part,
      );
      await run(ffmpeg, args, signal);
      parts.push(part);
      cursor = c.timelineInMs + clipDurationMs(c);
      progress(
        ((i + 1) / (clips.length + 2)) * 85,
        "渲染片段 " + (i + 1) + "/" + clips.length,
      );
    }
    const list = path.join(temp, "list.txt");
    await fs.writeFile(
      list,
      parts.map((f) => "file '" + f.replace(/'/g, "'\\''") + "'").join("\n"),
    );
    const joined = path.join(temp, "joined.mp4");
    await run(
      ffmpeg,
      [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list,
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        joined,
      ],
      signal,
    );
    let currentVideo = joined;
    const audio = p.clips
      .filter((c) => c.track === "audio")
      .sort((a, b) => a.timelineInMs - b.timelineInMs);
    if (audio.length) {
      progress(88, "混合背景音轨");
      const mixed = path.join(temp, "mixed.mp4");
      const args = ["-y", "-i", currentVideo];
      const labels = ["[0:a]"];
      const filters: string[] = [];
      audio.forEach((c, i) => {
        const a = p.assets.find((a) => a.id === c.assetId);
        if (!a || a.status !== "ready")
          throw new AppError("missing_audio", "背景音频缺失");
        const speed = clipSpeed(c);
        args.push(
          "-ss",
          String(c.sourceInMs / 1000),
          "-t",
          String((c.sourceOutMs - c.sourceInMs) / 1000),
          "-i",
          a.path,
        );
        const chain: string[] = [];
        if (Math.abs(speed - 1) > 0.005) chain.push(...atempoFilters(speed));
        chain.push(`volume=${c.volume}`);
        const durSec = clipDurationMs(c) / 1000;
        if (c.transitionIn) {
          const d = Math.min(durSec / 2, c.transitionIn.durationMs / 1000);
          if (d > 0.03) chain.push(`afade=t=in:st=0:d=${d.toFixed(3)}`);
        }
        if (c.transitionOut) {
          const d = Math.min(durSec / 2, c.transitionOut.durationMs / 1000);
          if (d > 0.03)
            chain.push(
              `afade=t=out:st=${Math.max(0, durSec - d).toFixed(3)}:d=${d.toFixed(3)}`,
            );
        }
        chain.push(`adelay=${Math.round(c.timelineInMs)}:all=1`);
        filters.push(`[${i + 1}:a]${chain.join(",")}[a${i}]`);
        labels.push("[a" + i + "]");
      });
      filters.push(
        labels.join("") +
          "amix=inputs=" +
          labels.length +
          ":duration=first:normalize=0[mix]",
      );
      await run(
        ffmpeg,
        [
          ...args,
          "-filter_complex",
          filters.join(";"),
          "-map",
          "0:v",
          "-map",
          "[mix]",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-movflags",
          "+faststart",
          mixed,
        ],
        signal,
      );
      currentVideo = mixed;
    }

    const hasSubtitles = p.cues.some((c) => c.text.trim().length > 0);
    if (options.burnSubtitles && hasSubtitles) {
      progress(94, "烧录画面字幕");
      const assFile = path.join(temp, "subtitles.ass");
      await fs.writeFile(
        assFile,
        toAss(p, width, height, options.subtitleMode || "bilingual"),
        "utf8",
      );
      const escapedAss = assFile
        .replace(/\\/g, "\\\\")
        .replace(/:/g, "\\:")
        .replace(/'/g, "\\'");
      await run(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-i",
          currentVideo,
          "-vf",
          `ass='${escapedAss}'`,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "20",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "copy",
          "-movflags",
          "+faststart",
          output,
        ],
        signal,
      );
    } else {
      await fs.rename(currentVideo, output);
    }
    await fs.writeFile(output.replace(/\.mp4$/, ".srt"), toSrt(p));
    progress(100, "导出完成");
    return output;
  } catch (e) {
    await fs.rm(output, { force: true });
    await fs.rm(output.replace(/\.mp4$/, ".srt"), { force: true });
    throw e;
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

/** Still-preview composition; keep crop/fade semantics aligned with Go media.go. */
export function videoFilter(
  c: Clip,
  width: number,
  height: number,
  atLocalMs?: number,
) {
  let filter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}:(iw-ow)*${c.cropX}:(ih-oh)*${c.cropY},setsar=1`;
  if (c.transitionIn) {
    if (atLocalMs === undefined)
      filter += `,fade=t=in:d=${c.transitionIn.durationMs / 1000}`;
    else {
      const gain = Math.min(
        1,
        Math.max(0, atLocalMs / c.transitionIn.durationMs),
      );
      filter += `,lutrgb=r=val*${gain}:g=val*${gain}:b=val*${gain}`;
    }
  }
  return filter;
}

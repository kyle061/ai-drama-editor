import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import probeStatic from "ffprobe-static";
import { AppError } from "../core/errors.js";
import { nid } from "../core/ids.js";
import type { Beat, MediaAsset, Clip } from "../core/types.js";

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
    "silencedetect=noise=-35dB:d=0.6",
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
      sourceInMs: Math.round(start + 100),
      sourceOutMs: Math.round((ends[i] ?? asset.durationMs) - 100),
      confidence: 0.8,
    }))
    .filter((b) => b.sourceOutMs - b.sourceInMs >= 300);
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

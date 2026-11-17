import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import probeStatic from "ffprobe-static";
import { AppError } from "../core/errors.js";
import { nid } from "../core/ids.js";
import { frameSize } from "../core/time.js";
import type { Beat, MediaAsset, Project, Clip } from "../core/types.js";
import { toSrt } from "../core/subtitles.js";

const unpack = (file: string) =>
  file.replace(/app\.asar([/\\])/, "app.asar.unpacked$1");
const ffprobe = unpack((probeStatic as { path: string }).path);
const ffmpeg = unpack(ffmpegStatic as unknown as string);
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
/** Shared composition for still previews and final FFmpeg output. */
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
export async function renderProject(
  p: Project,
  signal: AbortSignal,
  progress: (value: number, phase: string) => void,
) {
  const clips = p.clips
    .filter((c) => c.track === "video")
    .sort((a, b) => a.timelineInMs - b.timelineInMs);
  if (!clips.length) throw new AppError("no_video", "时间线上没有视频或图片");
  const { width, height } = frameSize(p.aspect, "1080");
  // Concat resolves entries relative to list.txt; use absolute paths even when
  // the configured workspace directory is relative to the process cwd.
  const temp = path.resolve(p.directory, "render", nid("job"));
  const outDir = path.resolve(p.directory, "exports");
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
      if (c.timelineInMs < cursor - 30)
        throw new AppError("overlap", "视频片段存在重叠，请先调整时间线");
      if (c.timelineInMs > cursor + 30) {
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
      const duration = (c.sourceOutMs - c.sourceInMs) / 1000;
      const args = ["-hide_banner", "-loglevel", "error", "-y"];
      if (a.kind === "image") args.push("-loop", "1");
      else args.push("-ss", String(c.sourceInMs / 1000));
      args.push("-i", a.path);
      const imported =
        c.importedAudioAssetId &&
        p.assets.find((a) => a.id === c.importedAudioAssetId);
      const native = c.audioStatus === "native" && a.hasAudio;
      if (imported)
        args.push("-ss", String(c.sourceInMs / 1000), "-i", imported.path);
      else if (!native)
        args.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");
      const vf = videoFilter(c, width, height);
      args.push(
        "-t",
        String(duration),
        "-map",
        "0:v:0",
        "-map",
        imported || !native ? "1:a:0" : "0:a:0",
        "-vf",
        vf,
        "-af",
        "volume=" + c.volume + ",apad",
        ...encode,
        "-shortest",
        part,
      );
      await run(ffmpeg, args, signal);
      parts.push(part);
      cursor = c.timelineInMs + duration * 1000;
      progress(
        ((i + 1) / (clips.length + 1)) * 90,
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
    const audio = p.clips
      .filter((c) => c.track === "audio")
      .sort((a, b) => a.timelineInMs - b.timelineInMs);
    if (audio.length) {
      const args = ["-y", "-i", joined];
      const labels = ["[0:a]"];
      const filters: string[] = [];
      audio.forEach((c, i) => {
        const a = p.assets.find((a) => a.id === c.assetId);
        if (!a || a.status !== "ready")
          throw new AppError("missing_audio", "背景音频缺失");
        args.push(
          "-ss",
          String(c.sourceInMs / 1000),
          "-t",
          String((c.sourceOutMs - c.sourceInMs) / 1000),
          "-i",
          a.path,
        );
        filters.push(
          "[" +
            (i + 1) +
            ":a]volume=" +
            c.volume +
            ",adelay=" +
            Math.round(c.timelineInMs) +
            ":all=1[a" +
            i +
            "]",
        );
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
          output,
        ],
        signal,
      );
    } else await fs.rename(joined, output);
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

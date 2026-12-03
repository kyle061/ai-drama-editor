import fs from "node:fs/promises";
import type { Project } from "../core/types.js";
import { frameSize } from "../core/time.js";
import { cueRange } from "../core/subtitles.js";
import { run, binaries, videoFilter } from "./media.js";
import { AppError } from "../core/errors.js";
export async function renderPreviewFrame(
  p: Project,
  atMs: number,
  file: string,
  signal: AbortSignal,
) {
  const clip = p.clips.find(
    (c) =>
      c.track === "video" &&
      atMs >= c.timelineInMs &&
      atMs < c.timelineInMs + c.sourceOutMs - c.sourceInMs,
  );
  const size = frameSize(p.aspect, "preview");
  const args = ["-hide_banner", "-loglevel", "error", "-y"];
  if (clip) {
    const asset = p.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.status !== "ready")
      throw new AppError("preview_media", "素材不可用，无法生成真实预览画面");
    if (asset.kind !== "image")
      args.push(
        "-ss",
        String((clip.sourceInMs + atMs - clip.timelineInMs) / 1000),
      );
    args.push(
      "-i",
      asset.path,
      "-vf",
      videoFilter(clip, size.width, size.height, atMs - clip.timelineInMs),
    );
  } else
    args.push(
      "-f",
      "lavfi",
      "-i",
      `color=c=black:s=${size.width}x${size.height}:r=1`,
    );
  args.push("-frames:v", "1", file);
  try {
    await run(binaries.ffmpeg, args, signal);
    await fs.access(file);
  } catch (error) {
    await fs.rm(file, { force: true });
    throw error;
  }
  return {
    atMs,
    width: size.width,
    height: size.height,
    empty: !clip,
    captions: p.cues
      .filter((c) => {
        const range = cueRange(c, p.clips);
        return range && atMs >= range.inMs && atMs < range.outMs;
      })
      .map((c) => c.text),
  };
}

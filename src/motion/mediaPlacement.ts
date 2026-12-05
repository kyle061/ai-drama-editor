import { createVideoOriginalAudio } from "./linkedAudio";
import type { WorkspaceMediaAsset } from "./panels/MediaLibraryPanel";
import { MIN_CLIP_DURATION_SEC, type MediaClip, type MotionTimeline } from "./schema";
import { computeTimelineDurationSec } from "./timelineActions";

export function placeMediaAsset(
  timeline: MotionTimeline,
  asset: WorkspaceMediaAsset,
  atSec?: number,
): { timeline: MotionTimeline; id: string } | { error: string } {
  if (asset.missing || asset.kind === "subtitle") return { error: "请选择可用的视频、图片或音频。" };
  const id = `${asset.kind === "audio" ? "aud" : "med"}_${crypto.randomUUID()}`;
  const label = asset.name.slice(0, 60);
  if (asset.kind === "audio") {
    const start = atSec ?? 0;
    const end = Number((start + Math.max(MIN_CLIP_DURATION_SEC, asset.durationSec ?? timeline.durationSec)).toFixed(3));
    const next = {
      ...timeline,
      audioTracks: [...timeline.audioTracks, {
        id, src: asset.src, label, role: "voice" as const, start, end,
        sourceStart: 0, volume: 1, lufsTarget: -16,
      }],
    };
    return { id, timeline: { ...next, durationSec: computeTimelineDurationSec(next, timeline.durationSec) } };
  }
  if (timeline.lockedTracks?.media) return { error: "画面轨已锁定，请解锁后添加素材。" };
  const lastEnd = Math.max(0, ...timeline.mediaTrack.map((clip) => clip.end));
  const start = atSec ?? Number(lastEnd.toFixed(3));
  const end = Number((start + Math.max(MIN_CLIP_DURATION_SEC, asset.durationSec ?? 4)).toFixed(3));
  if (timeline.mediaTrack.some((clip) => start < clip.end - 0.001 && end > clip.start + 0.001)) {
    return { error: "该位置空间不足，请将素材拖到空隙或片尾。" };
  }
  const clip: MediaClip = {
    id, type: asset.kind, src: asset.src, label, start, end, sourceStart: 0, opacity: 1,
  };
  const next = {
    ...timeline,
    mediaTrack: [...timeline.mediaTrack, clip],
    audioTracks: clip.type === "video" && asset.hasAudio
      ? [...timeline.audioTracks, createVideoOriginalAudio(clip)]
      : timeline.audioTracks,
  };
  return { id, timeline: { ...next, durationSec: computeTimelineDurationSec(next, timeline.durationSec) } };
}

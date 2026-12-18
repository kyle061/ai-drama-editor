import type { AudioClip, MediaClip, MotionTimeline } from "./schema.js";

export class AudioTrackLockedError extends Error {
  constructor() {
    super("音频轨道已锁定。解锁后即可一同修改片段和原声。");
  }
}

export function createVideoOriginalAudio(clip: MediaClip): AudioClip {
  return {
    id: `voice_${clip.id}`,
    linkedMediaId: clip.id,
    src: clip.src,
    label: "视频原声",
    role: "voice",
    start: clip.start,
    end: clip.end,
    sourceStart: clip.sourceStart,
    volume: 1,
    lufsTarget: -16,
  };
}

export function originalAudioMediaId(audio: AudioClip, media: Map<string, MediaClip>): string | undefined {
  if (audio.linkedMediaId) return audio.linkedMediaId;
  if (audio.role !== "voice" || audio.label !== "视频原声" || !audio.id.startsWith("voice_vid_")) return;

  // Early auto-cut projects generated paired IDs before the link was explicit.
  const clip = media.get(audio.id.slice("voice_".length));
  if (clip?.type === "video" && audio.src === clip.src &&
      audio.start === clip.start && audio.end === clip.end &&
      (audio.sourceStart ?? 0) === (clip.sourceStart ?? 0)) {
    return clip.id;
  }
}

function matchSourceAudio(audio: AudioClip, clip: MediaClip, parentId: string): AudioClip {
  const sourceStart = clip.sourceStart ?? 0;
  if (clip.id === parentId && audio.src === clip.src &&
      audio.start === clip.start && audio.end === clip.end &&
      (audio.sourceStart ?? 0) === sourceStart) return audio;

  const originalIn = audio.sourceStart ?? 0;
  const originalOut = originalIn + audio.end - audio.start;
  const duration = clip.end - clip.start;
  const sourceOut = sourceStart + duration;
  const fadeInSec = Math.min(duration, Math.max(0, (audio.fadeInSec ?? 0) - Math.max(0, sourceStart - originalIn)));
  const fadeOutSec = Math.min(duration - fadeInSec, Math.max(0, (audio.fadeOutSec ?? 0) - Math.max(0, originalOut - sourceOut)));
  return {
    ...audio,
    id: clip.id === parentId ? audio.id : `voice_${clip.id}`,
    src: clip.src,
    linkedMediaId: clip.id,
    start: clip.start,
    end: clip.end,
    sourceStart,
    fadeInSec: Number(fadeInSec.toFixed(3)),
    fadeOutSec: Number(fadeOutSec.toFixed(3)),
  };
}

export function retimeLinkedAudio(
  timeline: Pick<MotionTimeline, "audioTracks" | "mediaTrack">,
  nextMedia: MediaClip[],
  parts?: ReadonlyMap<string, readonly MediaClip[]>,
): AudioClip[] {
  const previous = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const next = new Map(nextMedia.map((clip) => [clip.id, clip]));
  return timeline.audioTracks.flatMap((audio) => {
    const parentId = originalAudioMediaId(audio, previous);
    if (!parentId) return [audio];
    const descendants = parts?.get(parentId);
    const target = next.get(parentId);
    return (descendants ?? (target ? [target] : [])).map((clip) => matchSourceAudio(audio, clip, parentId));
  });
}

export function assertAudioEditAllowed(timeline: MotionTimeline, audioTracks: AudioClip[]): void {
  if (timeline.lockedTracks?.audio && JSON.stringify(timeline.audioTracks) !== JSON.stringify(audioTracks)) {
    throw new AudioTrackLockedError();
  }
}

export function retimeUnlockedLinkedAudio(
  timeline: MotionTimeline,
  mediaTrack: MediaClip[],
  parts?: ReadonlyMap<string, readonly MediaClip[]>,
): AudioClip[] {
  const audioTracks = retimeLinkedAudio(timeline, mediaTrack, parts);
  assertAudioEditAllowed(timeline, audioTracks);
  return audioTracks;
}

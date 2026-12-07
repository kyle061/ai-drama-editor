import {
  MIN_CLIP_DURATION_SEC,
  type MediaClip,
  type MotionClip,
  type MotionTimeline,
} from "./schema.js";
import {
  magneticMoveAndJoin,
  packClipsSeamlessly,
} from "../shared/motionMagnetic.js";

import { originalAudioMediaId, retimeUnlockedLinkedAudio } from "./linkedAudio.js";

export type TimelineGapTrack = "motion" | "media";

export function timelineGaps(clips: readonly { start: number; end: number }[], minimum: number) {
  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
    if (clip.start - cursor >= minimum - 0.000001) gaps.push({ start: cursor, end: clip.start });
    cursor = Math.max(cursor, clip.end);
  }
  return gaps;
}

export function computeTimelineDurationSec(
  timeline: Pick<
    MotionTimeline,
    "motionTrack" | "mediaTrack" | "subtitleTrack" | "audioTracks" | "canvasOverlays"
  >,
  floorSec = 2,
  precision = 3,
): number {
  const maxEnd = Math.max(
    floorSec,
    ...(timeline.motionTrack || []).map((c) => c.end),
    ...(timeline.mediaTrack || []).map((m) => m.end),
    ...(timeline.subtitleTrack || []).map((s) => s.end),
    ...(timeline.audioTracks || []).map((a) => a.end),
    ...(timeline.canvasOverlays ?? []).map((overlay) => overlay.end),
  );
  return Number(maxEnd.toFixed(precision));
}

export function splitMotionClip(
  timeline: MotionTimeline,
  clip: MotionClip,
  atSec: number,
): { timeline: MotionTimeline; rightId: string } | null {
  const splitTime = Number(atSec.toFixed(3));
  if (
    splitTime <= clip.start + MIN_CLIP_DURATION_SEC ||
    splitTime >= clip.end - MIN_CLIP_DURATION_SEC
  ) {
    return null;
  }
  const left: MotionClip = { ...clip, end: splitTime };
  const right: MotionClip = {
    ...clip,
    id: `${clip.id}_r${Math.random().toString(36).slice(2, 6)}`,
    label: clip.label ? `${clip.label} (续)`.slice(0, 60) : undefined,
    start: splitTime,
  };
  const nextTrack = timeline.motionTrack.flatMap((c) =>
    c.id === clip.id ? [left, right] : [c],
  );
  return {
    timeline: { ...timeline, motionTrack: nextTrack },
    rightId: right.id,
  };
}

export function duplicateMotionClip(
  timeline: MotionTimeline,
  clip: MotionClip,
): { timeline: MotionTimeline; copy: MotionClip } {
  const dur = Math.max(MIN_CLIP_DURATION_SEC, clip.end - clip.start);
  const lastEnd = Math.max(
    clip.end,
    ...timeline.motionTrack.map((c) => c.end),
  );
  const copy: MotionClip = {
    ...clip,
    id: `shot_${Math.random().toString(36).slice(2, 7)}`,
    label: clip.label ? `${clip.label} 副本`.slice(0, 60) : undefined,
    start: Number(lastEnd.toFixed(3)),
    end: Number((lastEnd + dur).toFixed(3)),
  };
  const nextTrack = [...timeline.motionTrack, copy];
  const next: MotionTimeline = {
    ...timeline,
    motionTrack: nextTrack,
    durationSec: computeTimelineDurationSec(
      { ...timeline, motionTrack: nextTrack },
      timeline.durationSec,
    ),
  };
  return { timeline: next, copy };
}

export function deleteMotionClip(
  timeline: MotionTimeline,
  clipId: string,
  magnetic = true,
): MotionTimeline {
  const filtered = timeline.motionTrack.filter((c) => c.id !== clipId);
  const nextTrack = magnetic ? packClipsSeamlessly(filtered) : filtered;
  return {
    ...timeline,
    motionTrack: nextTrack,
    durationSec: computeTimelineDurationSec(
      { ...timeline, motionTrack: nextTrack },
      magnetic ? 2 : timeline.durationSec,
    ),
  };
}

export function moveMotionClip(
  timeline: MotionTimeline,
  clipId: string,
  newStart: number,
  magnetic = true,
): MotionTimeline {
  const nextTrack = magnetic
    ? magneticMoveAndJoin(timeline.motionTrack, clipId, newStart)
    : timeline.motionTrack.map((c) => {
        if (c.id !== clipId) return c;
        const dur = Math.max(MIN_CLIP_DURATION_SEC, c.end - c.start);
        const start = Number(Math.max(0, newStart).toFixed(3));
        const end = Number((start + dur).toFixed(3));
        return { ...c, start, end };
      });
  return {
    ...timeline,
    motionTrack: nextTrack,
    durationSec: computeTimelineDurationSec(
      { ...timeline, motionTrack: nextTrack },
      magnetic ? 2 : timeline.durationSec,
    ),
  };
}

export function trimMotionClip(
  timeline: MotionTimeline,
  clipId: string,
  start: number,
  end: number,
  magnetic = true,
): MotionTimeline | null {
  if (end - start < MIN_CLIP_DURATION_SEC - 0.001) return null;
  const updated = timeline.motionTrack.map((c) =>
    c.id === clipId
      ? {
          ...c,
          start: Number(Math.max(0, start).toFixed(3)),
          end: Number(end.toFixed(3)),
        }
      : c,
  );
  const nextTrack = magnetic
    ? packClipsSeamlessly([...updated].sort((a, b) => a.start - b.start))
    : updated;
  return {
    ...timeline,
    motionTrack: nextTrack,
    durationSec: computeTimelineDurationSec(
      { ...timeline, motionTrack: nextTrack },
      magnetic ? 2 : timeline.durationSec,
    ),
  };
}

function updateMediaTrack(
  timeline: MotionTimeline,
  mediaTrack: MediaClip[],
  floor: number,
  parts?: ReadonlyMap<string, readonly MediaClip[]>,
): MotionTimeline {
  const audioTracks = retimeUnlockedLinkedAudio(timeline, mediaTrack, parts);
  const next = { ...timeline, mediaTrack, audioTracks };
  return { ...next, durationSec: computeTimelineDurationSec(next, floor) };
}

export function packAllTracks(timeline: MotionTimeline): MotionTimeline {
  const motionTrack = timeline.lockedTracks?.motion
    ? timeline.motionTrack
    : packClipsSeamlessly([...timeline.motionTrack].sort((a, b) => a.start - b.start));
  const mediaTrack = timeline.lockedTracks?.media
    ? timeline.mediaTrack
    : packClipsSeamlessly([...timeline.mediaTrack].sort((a, b) => a.start - b.start));
  return updateMediaTrack({ ...timeline, motionTrack }, mediaTrack, 2);
}

export function moveMediaClip(
  timeline: MotionTimeline,
  mediaId: string,
  newStart: number,
  magnetic = true,
): MotionTimeline {
  const moving = timeline.mediaTrack.find((m) => m.id === mediaId);
  if (!moving) return timeline;
  const nextMedia = magnetic
    ? magneticMoveAndJoin(timeline.mediaTrack, mediaId, newStart)
    : timeline.mediaTrack.map((m) => {
        if (m.id !== mediaId) return m;
        const dur = Math.max(MIN_CLIP_DURATION_SEC, m.end - m.start);
        const start = Number(Math.max(0, newStart).toFixed(3));
        return { ...m, start, end: Number((start + dur).toFixed(3)) };
      });
  return updateMediaTrack(timeline, nextMedia, magnetic ? 2 : timeline.durationSec);
}

export function trimMediaClip(
  timeline: MotionTimeline,
  mediaId: string,
  start: number,
  end: number,
  magnetic = true,
): MotionTimeline | null {
  if (end - start < MIN_CLIP_DURATION_SEC - 0.001) return null;
  const clampedStart = Number(Math.max(0, start).toFixed(3));
  const clampedEnd = Number(end.toFixed(3));
  const updated = timeline.mediaTrack.map((m) => {
    if (m.id !== mediaId) return m;
    // Shift sourceStart by the left-edge trim delta so real video frames stay aligned
    const leftDelta = clampedStart - m.start;
    const nextSourceStart = Number(
      Math.max(0, (m.sourceStart ?? 0) + leftDelta).toFixed(3),
    );
    return {
      ...m,
      start: clampedStart,
      end: clampedEnd,
      sourceStart: nextSourceStart,
    };
  });
  const nextMedia = magnetic
    ? packClipsSeamlessly([...updated].sort((a, b) => a.start - b.start))
    : updated;
  return updateMediaTrack(timeline, nextMedia, magnetic ? 2 : timeline.durationSec);
}

export function splitMediaClip(
  timeline: MotionTimeline,
  media: MediaClip,
  atSec: number,
): MotionTimeline | null {
  const cut = Number(atSec.toFixed(3));
  if (
    cut <= media.start + MIN_CLIP_DURATION_SEC ||
    cut >= media.end - MIN_CLIP_DURATION_SEC
  ) {
    return null;
  }
  const left: MediaClip = { ...media, end: cut };
  const rightSourceStart = Number(
    ((media.sourceStart ?? 0) + (cut - media.start)).toFixed(3),
  );
  const right: MediaClip = {
    ...media,
    id: `${media.id}_r_${Math.random().toString(36).slice(2, 5)}`,
    label: media.label ? `${media.label} (后段)`.slice(0, 60) : "视频后段",
    start: cut,
    sourceStart: rightSourceStart,
  };
  const nextMedia = timeline.mediaTrack.flatMap((m) =>
    m.id === media.id ? [left, right] : [m],
  );
  return updateMediaTrack(timeline, nextMedia, timeline.durationSec, new Map([[media.id, [left, right]]]));
}

export function deleteMediaClip(
  timeline: MotionTimeline,
  mediaId: string,
  magnetic = true,
): MotionTimeline {
  const filtered = timeline.mediaTrack.filter((m) => m.id !== mediaId);
  const nextMedia = magnetic ? packClipsSeamlessly(filtered) : filtered;
  return updateMediaTrack(timeline, nextMedia, magnetic ? 2 : timeline.durationSec);
}

export function updateMotionClipInTimeline(
  timeline: MotionTimeline,
  updated: MotionClip,
  originalId?: string,
): MotionTimeline {
  const matchId = originalId || updated.id;
  const nextTrack = timeline.motionTrack.map((c) =>
    c.id === matchId ? updated : c,
  );
  return {
    ...timeline,
    motionTrack: nextTrack,
    durationSec: computeTimelineDurationSec(
      { ...timeline, motionTrack: nextTrack },
      timeline.durationSec,
    ),
  };
}

/**
 * F03: Close a specific timeline gap [gapStart, gapEnd] and shift subsequent
 * motion clips, linked subtitles, media clips, and non-BGM audio earlier by the exact gap duration.
 * Rejects if any affected track is locked.
 */
export function closeGapInTimeline(
  timeline: MotionTimeline,
  gapStart: number,
  gapEnd: number,
  track: TimelineGapTrack = "motion",
): { ok: true; timeline: MotionTimeline; shiftedSec: number } | { ok: false; error: string } {
  const mediaGap = track === "media";
  const precision = mediaGap ? 9 : 3;
  const round = (value: number) => Number(value.toFixed(precision));
  const delta = round(gapEnd - gapStart);
  if (!Number.isFinite(delta) || gapStart < 0 || delta <= 0.01) {
    return { ok: false, error: "空隙时长过小，无需消除" };
  }
  const downstream = gapEnd - (mediaGap ? 0.000001 : 0.005);
  const overlays = timeline.canvasOverlays ?? [];
  const mix = timeline.mixGainRanges ?? [];
  const locks = timeline.lockedTracks;
  if (mediaGap) {
    const gapStillExists = timelineGaps(timeline.mediaTrack, MIN_CLIP_DURATION_SEC).some(
      ({ start, end }) => start === gapStart && end === gapEnd,
    );
    if (!gapStillExists) return { ok: false, error: "画面空隙已经变化，请重新选择。" };
    const touchesGap = (item: { start: number; end: number }) => item.start < downstream && item.end > gapStart + 0.000001;
    const protectedItems = [
      ...timeline.motionTrack, ...timeline.subtitleTrack, ...overlays, ...mix,
      ...timeline.audioTracks.filter((audio) => audio.role !== "bgm" || audio.start > gapStart ||
        audio.end < gapEnd || audio.end - audio.start - delta < MIN_CLIP_DURATION_SEC),
    ];
    if (protectedItems.some(touchesGap)) {
      return { ok: false, error: "空隙里还有字幕、动效或音频，请先调整这些内容。" };
    }
  }
  if (locks?.motion && (!mediaGap || timeline.motionTrack.some((clip) => clip.start >= downstream))) {
    return { ok: false, error: "动效轨道已锁定，无法波纹消除空隙" };
  }
  const hasAffectedSub = timeline.subtitleTrack.some((s) => s.start >= downstream);
  if (hasAffectedSub && locks?.subtitle) {
    return { ok: false, error: "字幕轨道已锁定，波纹消除空隙会造成音画与字幕失同步，已拒绝" };
  }
  const hasAffectedMedia = timeline.mediaTrack.some((m) => m.start >= downstream);
  if (hasAffectedMedia && locks?.media) {
    return { ok: false, error: "视频素材轨道已锁定，无法执行波纹前移，已拒绝" };
  }

  if (locks?.overlay && overlays.some((overlay) => overlay.start >= downstream)) {
    return { ok: false, error: "画布图层轨已锁定，无法执行波纹前移。" };
  }

  const shiftItem = <T extends { start: number; end: number }>(item: T): T =>
    item.start >= downstream
      ? {
          ...item,
          start: round(Math.max(0, item.start - delta)),
          end: round(Math.max(mediaGap ? 0 : 0.1, item.end - delta)),
        }
      : item;

  const nextOverlays = timeline.canvasOverlays?.map(shiftItem);
  const nextMotion = timeline.motionTrack.map(shiftItem);
  const nextMedia = timeline.mediaTrack.map(shiftItem);
  const nextSubs = timeline.subtitleTrack.map((s) => {
    if (s.start < downstream) return s;
    return {
      ...shiftItem(s),
      ...(s.words
        ? {
            words: s.words.map((w) => ({
              ...w,
              start: round(Math.max(0, w.start - delta)),
              end: round(Math.max(mediaGap ? 0 : 0.05, w.end - delta)),
            })),
          }
        : {}),
    };
  });
  const nextAudio = timeline.audioTracks.map((audio) => {
    if (audio.role !== "bgm") return shiftItem(audio);
    if (!mediaGap || audio.end <= gapStart) return audio;
    if (audio.start >= downstream) return shiftItem(audio);
    const end = round(audio.end - delta);
    const fadeOutSec = Math.min(audio.fadeOutSec ?? 0, end - audio.start);
    return { ...audio, end, fadeOutSec };
  });
  const nextMix = mediaGap ? timeline.mixGainRanges?.map(shiftItem) : timeline.mixGainRanges;
  const nextDur = computeTimelineDurationSec(
    {
      motionTrack: nextMotion,
      mediaTrack: nextMedia,
      subtitleTrack: nextSubs,
      audioTracks: nextAudio,
      canvasOverlays: nextOverlays,
    },
    Math.max(mediaGap ? MIN_CLIP_DURATION_SEC : 2, round(timeline.durationSec - delta)),
    precision,
  );
  const adjustedAudio = nextAudio.map((a) =>
    a.role === "bgm"
      ? { ...a, end: round(Math.min(a.end, nextDur)) }
      : a,
  );

  if (locks?.audio && (adjustedAudio.some((audio, index) => audio.start !== timeline.audioTracks[index].start || audio.end !== timeline.audioTracks[index].end) ||
      nextMix?.some((range, index) => range !== mix[index]))) {
    return { ok: false, error: "音频轨道已锁定。请解锁后再消除空隙。" };
  }

  return {
    ok: true,
    shiftedSec: delta,
    timeline: {
      ...timeline,
      durationSec: nextDur,
      motionTrack: nextMotion,
      mediaTrack: nextMedia,
      subtitleTrack: nextSubs,
      audioTracks: adjustedAudio,
      canvasOverlays: nextOverlays,
      ...(nextMix ? { mixGainRanges: nextMix } : {}),
    },
  };
}

function shiftBoundSubtitles(
  timeline: MotionTimeline,
  oldStart: number,
  oldEnd: number,
  delta: number,
  clampStart?: number,
  clampEnd?: number,
): MotionTimeline["subtitleTrack"] {
  if (Math.abs(delta) < 0.001 && clampStart === undefined && clampEnd === undefined) {
    return timeline.subtitleTrack;
  }
  return timeline.subtitleTrack
    .map((s) => {
      const midpoint = (s.start + s.end) / 2;
      const overlaps = s.end > oldStart + 0.02 && s.start < oldEnd - 0.02;
      const bound =
        (midpoint >= oldStart - 0.05 && midpoint <= oldEnd + 0.05) ||
        (clampStart !== undefined && overlaps);
      if (!bound) return s;
      let nextStart = Number(Math.max(0, s.start + delta).toFixed(3));
      let nextEnd = Number(Math.max(nextStart + 0.1, s.end + delta).toFixed(3));
      if (clampStart !== undefined) nextStart = Math.max(clampStart, nextStart);
      if (clampEnd !== undefined) nextEnd = Math.min(clampEnd, nextEnd);
      if (nextEnd <= nextStart + 0.08) return null;

      // F05: When word-level timings are present and the cue was trimmed, drop trimmed words and rebuild cue text
      let nextWords = s.words;
      let nextText = s.text;
      if (s.words && s.words.length > 0) {
        const clipped = s.words
          .map((w) => ({
            ...w,
            start: Number(Math.max(nextStart, w.start + delta).toFixed(3)),
            end: Number(Math.min(nextEnd, w.end + delta).toFixed(3)),
          }))
          .filter((w) => w.end > w.start + 0.02);
        if (clipped.length === 0) return null;
        if (clipped.length < s.words.length) {
          const joined = clipped.map((w) => w.text).join("");
          nextText = joined.trim() || s.text;
        }
        nextWords = clipped;
      }

      return {
        ...s,
        start: Number(nextStart.toFixed(3)),
        end: Number(nextEnd.toFixed(3)),
        text: nextText,
        ...(nextWords ? { words: nextWords } : {}),
      };
    })
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
}

function shiftBoundNonBgmAudio(
  timeline: MotionTimeline,
  oldStart: number,
  oldEnd: number,
  delta: number,
  clampStart?: number,
  clampEnd?: number,
): MotionTimeline["audioTracks"] {
  if (Math.abs(delta) < 0.001 && clampStart === undefined && clampEnd === undefined) {
    return timeline.audioTracks;
  }
  const mediaById = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  return timeline.audioTracks
    .map((a) => {
      if (a.role === "bgm" || originalAudioMediaId(a, mediaById)) return a;
      const midpoint = (a.start + a.end) / 2;
      const bound = midpoint >= oldStart - 0.05 && midpoint <= oldEnd + 0.05;
      if (!bound) return a;
      let nextStart = Number(Math.max(0, a.start + delta).toFixed(3));
      let nextEnd = Number(Math.max(nextStart + 0.1, a.end + delta).toFixed(3));
      let nextSourceStart = a.sourceStart ?? 0;
      if (clampStart !== undefined && clampStart > nextStart) {
        nextSourceStart = Number((nextSourceStart + (clampStart - nextStart)).toFixed(3));
        nextStart = clampStart;
      }
      if (clampEnd !== undefined) nextEnd = Math.min(clampEnd, nextEnd);
      if (nextEnd <= nextStart + 0.08) return null;
      return {
        ...a,
        start: Number(nextStart.toFixed(3)),
        end: Number(nextEnd.toFixed(3)),
        sourceStart: nextSourceStart,
      };
    })
    .filter((a): a is NonNullable<typeof a> => Boolean(a));
}

/**
 * F03: Move a media or motion clip together with any subtitles and non-BGM audio bound to its time range.
 * Rejects cleanly when the target track, subtitle track, or audio track (if linked items exist) is locked.
 */
export function moveClipWithLinkedSubtitles(
  timeline: MotionTimeline,
  track: "motion" | "media",
  clipId: string,
  newStart: number,
  magnetic = true,
): { ok: true; timeline: MotionTimeline; movedSubtitles: number; movedAudio: number } | { ok: false; error: string } {
  if (timeline.lockedTracks?.[track]) {
    return { ok: false, error: `${track === "media" ? "视频" : "动效"}轨道已锁定，无法移动` };
  }
  const sourceClip =
    track === "media"
      ? timeline.mediaTrack.find((c) => c.id === clipId)
      : timeline.motionTrack.find((c) => c.id === clipId);
  if (!sourceClip) {
    return { ok: false, error: `未找到目标片段: ${clipId}` };
  }
  const boundSubs = timeline.subtitleTrack.filter((s) => {
    const mid = (s.start + s.end) / 2;
    return mid >= sourceClip.start - 0.05 && mid <= sourceClip.end + 0.05;
  });
  if (boundSubs.length > 0 && timeline.lockedTracks?.subtitle) {
    return {
      ok: false,
      error: "字幕轨道已锁定，开启「联动字幕」移动片段会导致音画与字幕失同步，已拒绝",
    };
  }
  const mediaById = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const boundAudio = timeline.audioTracks.filter((a) => {
    if (a.role === "bgm" || originalAudioMediaId(a, mediaById)) return false;
    const mid = (a.start + a.end) / 2;
    return mid >= sourceClip.start - 0.05 && mid <= sourceClip.end + 0.05;
  });
  if (boundAudio.length > 0 && timeline.lockedTracks?.audio) {
    return {
      ok: false,
      error: "音频轨道已锁定，联动移动关联人声/音效轨道会违反锁定规则，已拒绝",
    };
  }
  const movedTimeline =
    track === "media"
      ? moveMediaClip(timeline, clipId, newStart, magnetic)
      : moveMotionClip(timeline, clipId, newStart, magnetic);
  const movedClip =
    track === "media"
      ? movedTimeline.mediaTrack.find((c) => c.id === clipId)
      : movedTimeline.motionTrack.find((c) => c.id === clipId);
  if (!movedClip) {
    return { ok: true, timeline: movedTimeline, movedSubtitles: 0, movedAudio: 0 };
  }

  const delta = Number((movedClip.start - sourceClip.start).toFixed(3));
  const nextSubs = shiftBoundSubtitles(
    movedTimeline,
    sourceClip.start,
    sourceClip.end,
    delta,
  );
  const nextAudio = shiftBoundNonBgmAudio(
    movedTimeline,
    sourceClip.start,
    sourceClip.end,
    delta,
  );
  const nextDur = computeTimelineDurationSec(
    { ...movedTimeline, subtitleTrack: nextSubs, audioTracks: nextAudio },
    movedTimeline.durationSec,
  );
  return {
    ok: true,
    movedSubtitles: boundSubs.length,
    movedAudio: boundAudio.length,
    timeline: {
      ...movedTimeline,
      subtitleTrack: nextSubs,
      audioTracks: nextAudio,
      durationSec: nextDur,
    },
  };
}

/**
 * F03/F05: Trim a media or motion clip while keeping bound subtitles (including word-level cues)
 * and bound non-BGM audio clamped/aligned.
 */
export function trimClipWithLinkedSubtitles(
  timeline: MotionTimeline,
  track: "motion" | "media",
  clipId: string,
  newStart: number,
  newEnd: number,
  magnetic = true,
): { ok: true; timeline: MotionTimeline; adjustedSubtitles: number; adjustedAudio: number } | { ok: false; error: string } {
  if (timeline.lockedTracks?.[track]) {
    return { ok: false, error: `${track === "media" ? "视频" : "动效"}轨道已锁定，无法裁剪` };
  }
  const sourceClip =
    track === "media"
      ? timeline.mediaTrack.find((c) => c.id === clipId)
      : timeline.motionTrack.find((c) => c.id === clipId);
  if (!sourceClip) {
    return { ok: false, error: `未找到目标片段: ${clipId}` };
  }
  const boundSubs = timeline.subtitleTrack.filter((s) => {
    const mid = (s.start + s.end) / 2;
    return (
      (mid >= sourceClip.start - 0.05 && mid <= sourceClip.end + 0.05) ||
      (s.end > sourceClip.start + 0.02 && s.start < sourceClip.end - 0.02)
    );
  });
  if (boundSubs.length > 0 && timeline.lockedTracks?.subtitle) {
    return {
      ok: false,
      error: "字幕轨道已锁定，开启「联动字幕」裁剪会触发字幕重排，已拒绝",
    };
  }
  const mediaById = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const boundAudio = timeline.audioTracks.filter((a) => {
    if (a.role === "bgm" || originalAudioMediaId(a, mediaById)) return false;
    const mid = (a.start + a.end) / 2;
    return mid >= sourceClip.start - 0.05 && mid <= sourceClip.end + 0.05;
  });
  if (boundAudio.length > 0 && timeline.lockedTracks?.audio) {
    return {
      ok: false,
      error: "音频轨道已锁定，联动裁剪人声/音效轨道会违反锁定规则，已拒绝",
    };
  }
  const trimmed =
    track === "media"
      ? trimMediaClip(timeline, clipId, newStart, newEnd, magnetic)
      : trimMotionClip(timeline, clipId, newStart, newEnd, magnetic);
  if (!trimmed) return { ok: false, error: "片段最短时长不能低于 0.25s" };

  const afterClip =
    track === "media"
      ? trimmed.mediaTrack.find((c) => c.id === clipId)
      : trimmed.motionTrack.find((c) => c.id === clipId);
  if (!afterClip) {
    return { ok: true, timeline: trimmed, adjustedSubtitles: 0, adjustedAudio: 0 };
  }

  const shiftDelta = Number((afterClip.start - sourceClip.start).toFixed(3));
  const nextSubs = shiftBoundSubtitles(
    trimmed,
    sourceClip.start,
    sourceClip.end,
    magnetic ? shiftDelta : 0,
    afterClip.start,
    afterClip.end,
  );
  const nextAudio = shiftBoundNonBgmAudio(
    trimmed,
    sourceClip.start,
    sourceClip.end,
    magnetic ? shiftDelta : 0,
    afterClip.start,
    afterClip.end,
  );
  const nextDur = computeTimelineDurationSec(
    { ...trimmed, subtitleTrack: nextSubs, audioTracks: nextAudio },
    trimmed.durationSec,
  );
  return {
    ok: true,
    adjustedSubtitles: boundSubs.length,
    adjustedAudio: boundAudio.length,
    timeline: {
      ...trimmed,
      subtitleTrack: nextSubs,
      audioTracks: nextAudio,
      durationSec: nextDur,
    },
  };
}

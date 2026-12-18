import { sliceCanvasOverlay } from "./canvasOverlayClock.js";
import {
  MIN_CLIP_DURATION_SEC,
  type AudioClip,
  type MediaClip,
  type MotionTimeline,
  type MotionClip,
  type SubtitleCue,
} from "../motion/schema.js";

import type { HighlightSelection, HighlightSpan } from "./semanticHighlights.js";
import { originalAudioMediaId, retimeLinkedAudio } from "../motion/linkedAudio.js";

export interface AnnotatedTranscriptSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  fillers: string[];
  isPureFiller: boolean;
  leadingPauseSec: number;
  hasLongPause: boolean;
}

export interface RoughCutResult {
  nextTimeline: MotionTimeline;
  removedCount: number;
  savedSec: number;
  originalDurationSec: number;
  newDurationSec: number;
  cutRanges: Array<{ start: number; end: number; reason: "excluded" | "pause" }>;
}

const FILLER_REGEX =
  /(嗯+|啊+|呃+|额+|那个|就是说|然后呢|其实吧|\b(?:um+|uh+|er+|ah+|you know)\b)/gi;

export function detectFillers(text: string): string[] {
  const matches = text.match(FILLER_REGEX) || [];
  return Array.from(new Set(matches.map((m) => m.trim()).filter(Boolean)));
}

export function analyzeTranscriptSegments(
  timeline: MotionTimeline,
  pauseThresholdSec = 0.8,
): AnnotatedTranscriptSegment[] {
  const sorted = [...(timeline.subtitleTrack || [])].sort(
    (a, b) => a.start - b.start,
  );
  let prevEnd = 0;
  return sorted.map((cue) => {
    const leadingPauseSec = Number(Math.max(0, cue.start - prevEnd).toFixed(3));
    prevEnd = Math.max(prevEnd, cue.end);
    const fillers = detectFillers(cue.text);
    const stripped = cue.text
      .replace(FILLER_REGEX, "")
      .replace(/[，。！？、；：“”"'‘’（）()【】[\]\s,.!?]+/g, "");
    return {
      id: cue.id,
      start: cue.start,
      end: cue.end,
      text: cue.text,
      fillers,
      isPureFiller: fillers.length > 0 && stripped.length === 0,
      leadingPauseSec,
      hasLongPause: leadingPauseSec >= pauseThresholdSec,
    };
  });
}

function mergeRanges(
  ranges: Array<{ start: number; end: number; reason: "excluded" | "pause" }>,
) {
  const valid = ranges
    .filter((r) => r.end > r.start + 0.01)
    .sort((a, b) => a.start - b.start);
  const merged: typeof valid = [];
  for (const r of valid) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end + 0.005) {
      last.end = Math.max(last.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function mapTimestamp(
  t: number,
  cuts: Array<{ start: number; end: number }>,
  precision = 3,
): number {
  let removed = 0;
  for (const cut of cuts) {
    if (t <= cut.start) break;
    if (t >= cut.end) {
      removed += cut.end - cut.start;
    } else {
      removed += t - cut.start;
      break;
    }
  }
  return removed === 0 && precision > 3 ? t : Number(Math.max(0, t - removed).toFixed(precision));
}

function subtractCutRanges(
  segStart: number,
  segEnd: number,
  cuts: Array<{ start: number; end: number }>,
): Array<{ start: number; end: number }> {
  let kept = [{ start: segStart, end: segEnd }];
  for (const cut of cuts) {
    const next: Array<{ start: number; end: number }> = [];
    for (const seg of kept) {
      if (cut.end <= seg.start || cut.start >= seg.end) {
        next.push(seg);
      } else {
        if (cut.start > seg.start + 0.01) {
          next.push({ start: seg.start, end: cut.start });
        }
        if (cut.end < seg.end - 0.01) {
          next.push({ start: cut.end, end: seg.end });
        }
      }
    }
    kept = next;
  }
  return kept;
}

export function computeRoughCut(
  timeline: MotionTimeline,
  excludedIds: Set<string>,
  options: { trimLongPauses?: boolean; pauseThresholdSec?: number; maxPauseSec?: number } = {},
): RoughCutResult {
  const {
    trimLongPauses = true,
    pauseThresholdSec = 0.8,
    maxPauseSec = 0.35,
  } = options;

  const sortedSubs = [...(timeline.subtitleTrack || [])].sort(
    (a, b) => a.start - b.start,
  );
  const rawCuts: Array<{ start: number; end: number; reason: "excluded" | "pause" }> =
    [];

  let prevCueEnd = 0;
  let removedCount = 0;
  for (const cue of sortedSubs) {
    if (excludedIds.has(cue.id)) {
      removedCount++;
      rawCuts.push({ start: cue.start, end: cue.end, reason: "excluded" });
      prevCueEnd = Math.max(prevCueEnd, cue.end);
      continue;
    }
    const gap = cue.start - prevCueEnd;
    if (trimLongPauses && gap >= pauseThresholdSec) {
      const cutStart = Number((prevCueEnd + maxPauseSec).toFixed(3));
      if (cue.start > cutStart + 0.02) {
        rawCuts.push({ start: cutStart, end: cue.start, reason: "pause" });
      }
    }
    prevCueEnd = Math.max(prevCueEnd, cue.end);
  }

  return rippleCutTimeline(timeline, rawCuts, excludedIds, removedCount);
}

export interface MeasuredPauseCut {
  clipId: string;
  start: number;
  end: number;
  retake?: {
    cueId?: string;
    text: string;
    keepCueId?: string;
    keepText: string;
    keepStart: number;
    keepEnd: number;
  };
}

export function computeMeasuredPauseCut(timeline: MotionTimeline, cuts: MeasuredPauseCut[]): RoughCutResult {
  const media = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const subtitles = new Map(timeline.subtitleTrack.map((cue) => [cue.id, cue]));
  const anchoredCues = new Set(timeline.motionTrack.flatMap((clip) => clip.wordAnchor?.cueId ? [clip.wordAnchor.cueId] : []));
  const excluded = new Set<string>();
  let previousEnd = -1;
  const matchesCue = (id: string, text: string, start: number, end: number) => {
    const cue = subtitles.get(id);
    return cue?.start === start && cue.end === end && cue.text === text;
  };
  const ranges = cuts.map(({ clipId, start, end, retake }) => {
    const clip = media.get(clipId);
    if (clip?.type !== "video" || start < clip.start || end >= clip.end ||
        start < previousEnd || end <= start ||
        timeline.subtitleTrack.some((cue) => cue.start < end && cue.end > start && cue.id !== retake?.cueId)) {
      throw new Error("剪辑候选与当前素材或字幕不匹配，请重新查找。");
    }
    if (retake) {
      const { cueId, keepCueId, keepStart, keepEnd, text, keepText } = retake;
      if (keepStart < end || keepEnd <= keepStart || keepEnd > clip.end ||
          (cueId && (!matchesCue(cueId, text, start, end) || anchoredCues.has(cueId))) ||
          (keepCueId && !matchesCue(keepCueId, keepText, keepStart, keepEnd)) ||
          cuts.some((cut) => cut.start < keepEnd && cut.end > keepStart)) {
        throw new Error("重说候选会影响应保留的对白或动效，请重新查找。");
      }
      if (cueId) excluded.add(cueId);
    }
    previousEnd = end;
    return { start, end, reason: retake ? "excluded" as const : "pause" as const };
  });
  return rippleCutTimeline(timeline, ranges, excluded, excluded.size, true);
}

export function computeHighlightCut(
  timeline: MotionTimeline,
  scope: HighlightSpan,
  selected: HighlightSelection[],
  reorder = false,
): RoughCutResult {
  if (scope.start >= scope.end || scope.end > timeline.durationSec) {
    throw new Error("高光选择超出当前工程范围。");
  }
  const media = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const subtitles = new Map(timeline.subtitleTrack.map((cue) => [cue.id, cue]));
  const cuts: RoughCutResult["cutRanges"] = [];
  let cursor = scope.start;
  const sourceOrder = reorder ? [...selected].sort((a, b) => a.start - b.start) : selected;
  for (const segment of sourceOrder) {
    const clip = media.get(segment.clipId);
    if (clip?.type !== "video" || segment.start < cursor || segment.start < clip.start ||
        segment.end > scope.end || segment.end > clip.end || segment.end <= segment.start ||
        Math.abs(segment.sourceStart - ((clip.sourceStart ?? 0) + segment.start - clip.start)) > 0.001 ||
        Math.abs(segment.sourceEnd - ((clip.sourceStart ?? 0) + segment.end - clip.start)) > 0.001 ||
        segment.cues.some((item) => {
          const cue = subtitles.get(item.id);
          return !cue || cue.start !== item.start || cue.end !== item.end ||
            cue.start < segment.start || cue.end > segment.end || cue.text.trim() !== item.text;
        })) {
      throw new Error("高光的源时间或字幕已变化，请重新分析。");
    }
    if (segment.start > cursor) cuts.push({ start: cursor, end: segment.start, reason: "excluded" });
    cursor = segment.end;
  }
  if (cursor < scope.end) cuts.push({ start: cursor, end: scope.end, reason: "excluded" });

  const removed = new Set<string>();
  for (const cue of timeline.subtitleTrack) {
    const cut = cuts.find(({ start, end }) => start < cue.end && end > cue.start);
    if (!cut) continue;
    if (cue.start < cut.start || cue.end > cut.end) throw new Error("高光裁切会切断完整字幕。");
    removed.add(cue.id);
  }
  if (reorder && selected.some((segment, index) => segment !== sourceOrder[index])) {
    assertHighlightReorderable(timeline, scope);
    const parts = new Map<string, MediaClip[]>();
    let start = 0;
    const mediaTrack = selected.map((segment) => {
      const clip = media.get(segment.clipId)!;
      const end = Number((start + (segment.end - segment.start)).toFixed(9));
      const part = { ...clip, id: `highlight_${segment.id}`, start, end, sourceStart: segment.sourceStart };
      const linked = parts.get(clip.id) ?? [];
      linked.push(part);
      parts.set(clip.id, linked);
      start = end;
      return part;
    });
    return {
      nextTimeline: {
        ...timeline,
        mediaTrack,
        audioTracks: retimeLinkedAudio(timeline, mediaTrack, parts).sort((a, b) => a.start - b.start),
        durationSec: start,
      },
      removedCount: 0,
      savedSec: timeline.durationSec - start,
      originalDurationSec: timeline.durationSec,
      newDurationSec: start,
      cutRanges: cuts,
    };
  }
  return rippleCutTimeline(timeline, cuts, removed, removed.size, true, true);
}

export function assertHighlightReorderable(timeline: MotionTimeline, scope: HighlightSpan) {
  const media = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  if (scope.start !== 0 || scope.end !== timeline.durationSec ||
      timeline.mediaTrack.some((clip) => clip.type !== "video") ||
      timeline.subtitleTrack.length ||
      timeline.audioTracks.some((audio) => !media.has(originalAudioMediaId(audio, media) ?? "")) ||
      timeline.motionTrack.length || timeline.canvasOverlays?.length || timeline.mixGainRanges?.length) {
    throw new Error("按内容重排适用于只有原视频的全片。请先重排，再添加字幕、独立音轨或动效。");
  }
}

function rippleCutTimeline(
  timeline: MotionTimeline,
  rawCuts: RoughCutResult["cutRanges"],
  excludedIds: ReadonlySet<string>,
  removedCount: number,
  measured = false,
  highlight = false,
): RoughCutResult {
  const cutRanges = measured ? rawCuts : mergeRanges(rawCuts);
  const mapTime = (time: number) => mapTimestamp(time, cutRanges, measured ? 9 : 3);
  const sortedSubs = [...timeline.subtitleTrack].sort((a, b) => a.start - b.start);
  const nextSubtitles: SubtitleCue[] = [];
  for (const cue of sortedSubs) {
    if (excludedIds.has(cue.id)) continue;
    const start = mapTime(cue.start);
    const end = mapTime(cue.end);
    if (end > start + (measured ? 0 : 0.05)) {
      const mappedWords = cue.words
        ? cue.words
            .map((w) => ({
              ...w,
              start: mapTime(w.start),
              end: mapTime(w.end),
            }))
            .filter((w) => measured || w.end > w.start + 0.005)
        : undefined;
      nextSubtitles.push({
        ...cue,
        start,
        end,
        ...(mappedWords ? { words: mappedWords } : {}),
      });
    }
  }

  const nextMotionTrack: MotionClip[] = [];
  let cursor = 0;
  const sortedClips = [...(timeline.motionTrack || [])].sort(
    (a, b) => a.start - b.start,
  );
  for (const clip of sortedClips) {
    const mappedStart = mapTime(clip.start);
    const mappedEnd = mapTime(clip.end);
    if (measured) {
      if (mappedEnd > mappedStart) {
        const sfxAt = clip.sfx && Math.max(0, clip.start + clip.sfx.offsetMs / 1000);
        const adjustmentMs = sfxAt === undefined ? 0 : Math.round((mapTime(sfxAt) - sfxAt - (mappedStart - clip.start)) * 1000);
        nextMotionTrack.push({
          ...clip, start: mappedStart, end: mappedEnd,
          ...(!highlight && clip.sfx && adjustmentMs !== 0
            ? { sfx: { ...clip.sfx, offsetMs: clip.sfx.offsetMs + adjustmentMs } }
            : {}),
        });
      }
      continue;
    }
    if (mappedEnd - mappedStart < MIN_CLIP_DURATION_SEC) continue;
    const start = Number(Math.max(cursor, mappedStart).toFixed(3));
    const end = Number(Math.max(start + MIN_CLIP_DURATION_SEC, mappedEnd).toFixed(3));
    cursor = end;
    nextMotionTrack.push({ ...clip, start, end });
  }

  // Ripple mediaTrack around cutRanges while preserving exact sourceStart offsets
  const nextMediaTrack: MediaClip[] = [];
  const mediaParts = new Map<string, MediaClip[]>();
  let mediaCursor = 0;
  const sortedMedia = [...(timeline.mediaTrack || [])].sort(
    (a, b) => a.start - b.start,
  );
  for (const clip of sortedMedia) {
    const keptParts = subtractCutRanges(clip.start, clip.end, cutRanges);
    const children: MediaClip[] = [];
    mediaParts.set(clip.id, children);
    const baseSourceStart = clip.sourceStart ?? 0;
    keptParts.forEach((part, partIdx) => {
      const mappedStart = mapTime(part.start);
      const mappedEnd = mapTime(part.end);
      const dur = mappedEnd - mappedStart;
      if (!measured && dur < MIN_CLIP_DURATION_SEC - 0.000001) return;
      const start = measured ? mappedStart : Number(Math.max(mediaCursor, mappedStart).toFixed(3));
      const end = measured ? mappedEnd : Number((start + dur).toFixed(3));
      mediaCursor = end;
      const sourceStart = part.start === clip.start && measured
        ? clip.sourceStart
        : Number((baseSourceStart + Math.max(0, part.start - clip.start)).toFixed(measured ? 9 : 3));
      const child = {
        ...clip,
        id: keptParts.length === 1 ? clip.id : `${clip.id}_cut${partIdx + 1}`,
        start,
        end,
        sourceStart,
      };
      children.push(child);
      nextMediaTrack.push(child);
    });
  }

  // Ripple voice/sfx audio tracks around cutRanges; BGM tracks will be clamped to newDurationSec
  const mediaById = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const nextVoiceAndSfx = retimeLinkedAudio({
    mediaTrack: timeline.mediaTrack,
    audioTracks: timeline.audioTracks.filter((audio) => originalAudioMediaId(audio, mediaById)),
  }, nextMediaTrack, mediaParts);
  const bgmTracks: AudioClip[] = [];
  for (const track of timeline.audioTracks || []) {
    if (originalAudioMediaId(track, mediaById)) continue;
    if (track.role === "bgm") {
      bgmTracks.push(track);
      continue;
    }
    const keptParts = subtractCutRanges(track.start, track.end, cutRanges);
    const baseSourceStart = track.sourceStart ?? 0;
    keptParts.forEach((part, partIdx) => {
      const start = mapTime(part.start);
      const end = mapTime(part.end);
      if (measured && !highlight) {
        if (end > start) nextVoiceAndSfx.push({ ...track, start, end });
        return;
      }
      const duration = end - start;
      if (duration <= 0 || (!highlight && duration < 0.08)) return;
      const trimIn = Math.max(0, part.start - track.start);
      const trimOut = Math.max(0, track.end - part.end);
      const sourceStart = Number((baseSourceStart + trimIn).toFixed(highlight ? 9 : 3));
      const fadeIn = Math.min(duration, Math.max(0, (track.fadeInSec ?? 0) - trimIn));
      const fadeOut = Math.min(duration - fadeIn, Math.max(0, (track.fadeOutSec ?? 0) - trimOut));
      nextVoiceAndSfx.push({
        ...track,
        id: keptParts.length === 1 ? track.id : `${track.id}_cut${partIdx + 1}`,
        start,
        end,
        sourceStart,
        ...(highlight ? { fadeInSec: fadeIn, fadeOutSec: fadeOut } : {}),
      });
    });
  }

  const nextOverlays = measured
    ? timeline.canvasOverlays?.flatMap((overlay) => {
        const parts = subtractCutRanges(overlay.start, overlay.end, cutRanges);
        return parts.map((part, index) => {
          const start = mapTime(part.start);
          const end = mapTime(part.end);
          return part.start === overlay.start && part.end === overlay.end
            ? { ...overlay, start, end }
            : {
                ...sliceCanvasOverlay(overlay, part.start, start, end),
                id: index === 0 ? overlay.id : overlay.id + "_cut" + (index + 1),
              };
        }).filter(({ start, end }) => end > start);
      })
    : timeline.canvasOverlays;

  const originalDurationSec = measured ? timeline.durationSec : Number((timeline.durationSec || 0).toFixed(3));
  const totalCutSec = cutRanges.reduce((acc, r) => acc + (r.end - r.start), 0);
  const maxTrackEnd = Math.max(
    measured ? MIN_CLIP_DURATION_SEC : 1,
    ...(nextOverlays ?? []).map((overlay) => overlay.end),
    ...nextMotionTrack.map((c) => c.end),
    ...nextMediaTrack.map((m) => m.end),
    ...nextSubtitles.map((s) => s.end),
    ...nextVoiceAndSfx.map((a) => a.end),
  );
  const newDurationSec = Number(
    Math.max(maxTrackEnd, originalDurationSec - totalCutSec).toFixed(measured ? 9 : 3),
  );

  const nextBgmTracks: AudioClip[] = bgmTracks.flatMap((track) => {
    if (measured) {
      const start = mapTime(track.start);
      const end = Math.min(mapTime(track.end), newDurationSec);
      return end > start ? [{ ...track, start, end }] : [];
    }
    const start = Math.min(track.start, Math.max(0, newDurationSec - 0.5));
    const end = Number(Math.max(start + 0.5, Math.min(track.end, newDurationSec)).toFixed(3));
    return { ...track, start: Number(start.toFixed(3)), end };
  });

  const savedSec = Number(
    Math.max(0, originalDurationSec - newDurationSec).toFixed(3),
  );

  return {
    nextTimeline: {
      ...timeline,
      durationSec: newDurationSec,
      ...(measured && nextOverlays ? { canvasOverlays: nextOverlays } : {}),
      subtitleTrack: nextSubtitles,
      motionTrack: nextMotionTrack,
      mediaTrack: nextMediaTrack,
      audioTracks: [...nextVoiceAndSfx, ...nextBgmTracks],
    },
    removedCount,
    savedSec,
    originalDurationSec,
    newDurationSec,
    cutRanges,
  };
}

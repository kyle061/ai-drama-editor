import {
  MIN_CLIP_DURATION_SEC,
  type AudioClip,
  type MediaClip,
  type MotionTimeline,
  type MotionClip,
  type SubtitleCue,
} from "../motion/schema.js";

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
  return Number(Math.max(0, t - removed).toFixed(3));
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

  const cutRanges = mergeRanges(rawCuts);
  const nextSubtitles: SubtitleCue[] = [];
  for (const cue of sortedSubs) {
    if (excludedIds.has(cue.id)) continue;
    const start = mapTimestamp(cue.start, cutRanges);
    const end = mapTimestamp(cue.end, cutRanges);
    if (end > start + 0.05) {
      const mappedWords = cue.words
        ? cue.words
            .map((w) => ({
              ...w,
              start: mapTimestamp(w.start, cutRanges),
              end: mapTimestamp(w.end, cutRanges),
            }))
            .filter((w) => w.end > w.start + 0.005)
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
    const mappedStart = mapTimestamp(clip.start, cutRanges);
    const mappedEnd = mapTimestamp(clip.end, cutRanges);
    if (mappedEnd - mappedStart < MIN_CLIP_DURATION_SEC) continue;
    const start = Number(Math.max(cursor, mappedStart).toFixed(3));
    const end = Number(Math.max(start + MIN_CLIP_DURATION_SEC, mappedEnd).toFixed(3));
    cursor = end;
    nextMotionTrack.push({ ...clip, start, end });
  }

  // Ripple mediaTrack around cutRanges while preserving exact sourceStart offsets
  const nextMediaTrack: MediaClip[] = [];
  let mediaCursor = 0;
  const sortedMedia = [...(timeline.mediaTrack || [])].sort(
    (a, b) => a.start - b.start,
  );
  for (const clip of sortedMedia) {
    const keptParts = subtractCutRanges(clip.start, clip.end, cutRanges);
    const baseSourceStart = clip.sourceStart ?? 0;
    keptParts.forEach((part, partIdx) => {
      const mappedStart = mapTimestamp(part.start, cutRanges);
      const mappedEnd = mapTimestamp(part.end, cutRanges);
      const dur = mappedEnd - mappedStart;
      if (dur < MIN_CLIP_DURATION_SEC) return;
      const start = Number(Math.max(mediaCursor, mappedStart).toFixed(3));
      const end = Number((start + dur).toFixed(3));
      mediaCursor = end;
      const sourceStart = Number(
        (baseSourceStart + Math.max(0, part.start - clip.start)).toFixed(3),
      );
      nextMediaTrack.push({
        ...clip,
        id: keptParts.length === 1 ? clip.id : `${clip.id}_cut${partIdx + 1}`,
        start,
        end,
        sourceStart,
      });
    });
  }

  // Ripple voice/sfx audio tracks around cutRanges; BGM tracks will be clamped to newDurationSec
  const nextVoiceAndSfx: AudioClip[] = [];
  const bgmTracks: AudioClip[] = [];
  for (const track of timeline.audioTracks || []) {
    if (track.role === "bgm") {
      bgmTracks.push(track);
      continue;
    }
    const keptParts = subtractCutRanges(track.start, track.end, cutRanges);
    const baseSourceStart = track.sourceStart ?? 0;
    keptParts.forEach((part, partIdx) => {
      const start = mapTimestamp(part.start, cutRanges);
      const end = mapTimestamp(part.end, cutRanges);
      if (end - start < 0.08) return;
      const sourceStart = Number(
        (baseSourceStart + Math.max(0, part.start - track.start)).toFixed(3),
      );
      nextVoiceAndSfx.push({
        ...track,
        id: keptParts.length === 1 ? track.id : `${track.id}_cut${partIdx + 1}`,
        start,
        end,
        sourceStart,
      });
    });
  }

  const originalDurationSec = Number((timeline.durationSec || 0).toFixed(3));
  const totalCutSec = cutRanges.reduce((acc, r) => acc + (r.end - r.start), 0);
  const maxTrackEnd = Math.max(
    1,
    ...nextMotionTrack.map((c) => c.end),
    ...nextMediaTrack.map((m) => m.end),
    ...nextSubtitles.map((s) => s.end),
    ...nextVoiceAndSfx.map((a) => a.end),
  );
  const newDurationSec = Number(
    Math.max(maxTrackEnd, originalDurationSec - totalCutSec).toFixed(3),
  );

  const nextBgmTracks: AudioClip[] = bgmTracks.map((track) => {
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

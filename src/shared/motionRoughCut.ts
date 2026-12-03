import type { MotionTimeline, MotionClip, SubtitleCue } from "../motion/schema";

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

  let prevKeptEnd = 0;
  for (const cue of sortedSubs) {
    if (excludedIds.has(cue.id)) {
      rawCuts.push({ start: cue.start, end: cue.end, reason: "excluded" });
      continue;
    }
    const gap = cue.start - prevKeptEnd;
    if (trimLongPauses && gap >= pauseThresholdSec) {
      const cutStart = Number((prevKeptEnd + maxPauseSec).toFixed(3));
      if (cue.start > cutStart + 0.02) {
        rawCuts.push({ start: cutStart, end: cue.start, reason: "pause" });
      }
    }
    prevKeptEnd = Math.max(prevKeptEnd, cue.end);
  }

  const cutRanges = mergeRanges(rawCuts);
  const nextSubtitles: SubtitleCue[] = [];
  for (const cue of sortedSubs) {
    if (excludedIds.has(cue.id)) continue;
    const start = mapTimestamp(cue.start, cutRanges);
    const end = mapTimestamp(cue.end, cutRanges);
    if (end > start + 0.05) {
      nextSubtitles.push({ ...cue, start, end });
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
    if (mappedEnd - mappedStart < 0.25) continue;
    const start = Number(Math.max(cursor, mappedStart).toFixed(3));
    const end = Number(Math.max(start + 0.25, mappedEnd).toFixed(3));
    cursor = end;
    nextMotionTrack.push({ ...clip, start, end });
  }

  const originalDurationSec = Number((timeline.durationSec || 0).toFixed(3));
  const totalCutSec = cutRanges.reduce((acc, r) => acc + (r.end - r.start), 0);
  const maxTrackEnd = Math.max(
    1,
    ...nextMotionTrack.map((c) => c.end),
    ...nextSubtitles.map((s) => s.end),
  );
  const newDurationSec = Number(
    Math.max(maxTrackEnd, originalDurationSec - totalCutSec).toFixed(3),
  );
  const savedSec = Number(
    Math.max(0, originalDurationSec - newDurationSec).toFixed(3),
  );

  return {
    nextTimeline: {
      ...timeline,
      durationSec: newDurationSec,
      subtitleTrack: nextSubtitles,
      motionTrack: nextMotionTrack,
    },
    removedCount: excludedIds.size,
    savedSec,
    originalDurationSec,
    newDurationSec,
    cutRanges,
  };
}

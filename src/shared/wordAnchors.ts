import type { MotionClip, MotionTimeline } from "../motion/schema.js";

export interface AnchorResolutionReport {
  clipId: string;
  phrase: string;
  resolved: boolean;
  previousStart: number;
  newStart: number;
  reason: string;
}

/**
 * F09: Remap motion graphics (and attached SFX) bound to a spoken phrase (e.g. "破万")
 * whenever footage/subtitles shift (such as inserting a 4s intro or trimming).
 */
export function remapWordAnchors(timeline: MotionTimeline): {
  timeline: MotionTimeline;
  reports: AnchorResolutionReport[];
} {
  const reports: AnchorResolutionReport[] = [];
  const nextMotion: MotionClip[] = timeline.motionTrack.map((clip) => {
    if (!clip.wordAnchor?.phrase) return clip;
    const phrase = clip.wordAnchor.phrase.trim();
    const offset = clip.wordAnchor.offsetSec ?? 0;

    // 1. Prefer word-level timing match if available; otherwise match containing subtitle cue
    let matchedStart: number | null = null;
    for (const cue of timeline.subtitleTrack) {
      if (cue.words && cue.words.length > 0) {
        const w = cue.words.find((word) => word.text.includes(phrase));
        if (w) {
          matchedStart = w.start;
          break;
        }
      }
      if (cue.text.includes(phrase)) {
        const ratio = cue.text.indexOf(phrase) / Math.max(1, cue.text.length);
        matchedStart = cue.start + ratio * (cue.end - cue.start);
        break;
      }
    }

    if (matchedStart === null) {
      reports.push({
        clipId: clip.id,
        phrase,
        resolved: false,
        previousStart: clip.start,
        newStart: clip.start,
        reason: `当前字幕轨中未找到锚点词「${phrase}」（可能已被裁剪或修改）`,
      });
      return clip;
    }

    const dur = Math.max(0.25, clip.end - clip.start);
    const newStart = Number(Math.max(0, matchedStart + offset).toFixed(3));
    const newEnd = Number((newStart + dur).toFixed(3));
    reports.push({
      clipId: clip.id,
      phrase,
      resolved: true,
      previousStart: clip.start,
      newStart,
      reason: `已跟随「${phrase}」自动重映射到 ${newStart.toFixed(2)}s`,
    });
    return { ...clip, start: newStart, end: newEnd };
  });

  const maxEnd = Number(
    Math.max(
      timeline.durationSec,
      ...nextMotion.map((c) => c.end),
    ).toFixed(3),
  );

  return {
    timeline: { ...timeline, durationSec: maxEnd, motionTrack: nextMotion },
    reports,
  };
}

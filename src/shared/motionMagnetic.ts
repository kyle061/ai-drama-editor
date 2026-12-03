import { MIN_CLIP_DURATION_SEC } from "../motion/schema.js";

export interface TimedClip {
  id: string;
  start: number;
  end: number;
}

export interface SnapResult {
  snappedStart: number;
  guideSec: number | null;
  snappedEdge: "start" | "end" | null;
}

/**
 * Magnetically snap a dragged clip's start OR end edge to nearby clip boundaries,
 * playhead, or 0s.
 */
export function computeMagneticSnap(
  rawStart: number,
  clipDuration: number,
  otherClips: ReadonlyArray<Pick<TimedClip, "start" | "end">>,
  playheadSec: number,
  thresholdSec: number,
): SnapResult {
  const clampedStart = Math.max(0, rawStart);
  const rawEnd = clampedStart + clipDuration;

  const anchorPoints = [
    0,
    playheadSec,
    ...otherClips.flatMap((c) => [c.start, c.end]),
  ];

  let bestStart = clampedStart;
  let bestDist = thresholdSec;
  let guideSec: number | null = null;
  let snappedEdge: "start" | "end" | null = null;

  for (const pt of anchorPoints) {
    // Try snapping leading edge (start -> pt)
    const distStart = Math.abs(pt - clampedStart);
    if (distStart < bestDist) {
      bestDist = distStart;
      bestStart = Math.max(0, pt);
      guideSec = pt;
      snappedEdge = "start";
    }
    // Try snapping trailing edge (end -> pt => start = pt - clipDuration)
    const candidateFromEnd = pt - clipDuration;
    if (candidateFromEnd >= -0.001) {
      const distEnd = Math.abs(pt - rawEnd);
      if (distEnd < bestDist) {
        bestDist = distEnd;
        bestStart = Math.max(0, candidateFromEnd);
        guideSec = pt;
        snappedEdge = "end";
      }
    }
  }

  return {
    snappedStart: Number(bestStart.toFixed(3)),
    guideSec: guideSec !== null ? Number(guideSec.toFixed(3)) : null,
    snappedEdge,
  };
}

/**
 * Pack clips seamlessly end-to-end starting at 0s with zero gaps and zero overlaps.
 */
export function packClipsSeamlessly<T extends Pick<TimedClip, "start" | "end">>(
  clips: ReadonlyArray<T>,
  minDurationSec = MIN_CLIP_DURATION_SEC,
): T[] {
  let cursor = 0;
  return clips.map((clip) => {
    const dur = Math.max(
      minDurationSec,
      Number((clip.end - clip.start).toFixed(3)),
    );
    const start = Number(cursor.toFixed(3));
    const end = Number((start + dur).toFixed(3));
    cursor = end;
    return { ...clip, start, end };
  });
}

/**
 * Reorder a moved clip into its dropped timeline slot and magnetically join all
 * clips seamlessly end-to-end (Final Cut Pro Magnetic Timeline style).
 */
export function magneticMoveAndJoin<T extends TimedClip>(
  clips: ReadonlyArray<T>,
  movedId: string,
  targetStart: number,
  minDurationSec = MIN_CLIP_DURATION_SEC,
): T[] {
  const moving = clips.find((c) => c.id === movedId);
  if (!moving) return [...clips];

  const clampedStart = Math.max(0, targetStart);

  const others = [...clips]
    .filter((c) => c.id !== movedId)
    .sort((a, b) => a.start - b.start);

  let insertIndex = others.length;
  for (let i = 0; i < others.length; i++) {
    const otherMid = (others[i].start + others[i].end) / 2;
    if (clampedStart < otherMid) {
      insertIndex = i;
      break;
    }
  }

  const reordered = [
    ...others.slice(0, insertIndex),
    moving,
    ...others.slice(insertIndex),
  ];
  return packClipsSeamlessly(reordered, minDurationSec);
}

import { retimeUnlockedLinkedAudio } from "../motion/linkedAudio.js";
import type { MotionTimeline } from "../motion/schema.js";

export interface BeatAnalysisResult {
  bpm: number;
  beats: number[];
  durationSec: number;
}

/**
 * Deterministic onset-energy beat detector on mono float PCM samples (-1..1).
 * Works identically in Node (from FFmpeg PCM) and Browser (from Web Audio API).
 */
export function detectBeatsFromMonoPcm(
  samples: Float32Array,
  sampleRate: number,
  options?: { minGapSec?: number; sensitivity?: number },
): BeatAnalysisResult {
  const minGapSec = options?.minGapSec ?? 0.32;
  const sensitivity = options?.sensitivity ?? 1.38;
  if (!samples.length || sampleRate <= 0) {
    return { bpm: 0, beats: [], durationSec: 0 };
  }

  const durationSec = Number((samples.length / sampleRate).toFixed(3));
  const hopSize = Math.max(128, Math.round(sampleRate * 0.02)); // 20ms hop
  const winSize = hopSize * 2;
  const frameCount = Math.max(1, Math.floor((samples.length - winSize) / hopSize));
  const energies = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    const offset = i * hopSize;
    let sum = 0;
    for (let j = 0; j < winSize; j++) {
      const s = samples[offset + j];
      sum += s * s;
    }
    energies[i] = Math.sqrt(sum / winSize);
  }

  // Compute local flux (positive energy delta) and adaptive local mean
  const flux = new Float32Array(frameCount);
  for (let i = 1; i < frameCount; i++) {
    const diff = energies[i] - energies[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }

  const localRadius = 12; // ~0.24s window on each side
  const beats: number[] = [];
  let lastBeatTime = -minGapSec;

  for (let i = 2; i < frameCount - 1; i++) {
    const cur = flux[i];
    if (cur <= 0.012) continue;
    if (cur < flux[i - 1] || cur < flux[i + 1]) continue;

    const start = Math.max(0, i - localRadius);
    const end = Math.min(frameCount - 1, i + localRadius);
    let mean = 0;
    for (let k = start; k <= end; k++) mean += flux[k];
    mean /= end - start + 1;

    const t = Number(((i * hopSize) / sampleRate).toFixed(3));
    if (cur > mean * sensitivity && t - lastBeatTime >= minGapSec) {
      beats.push(t);
      lastBeatTime = t;
    }
  }

  // Estimate BPM from median inter-beat interval
  let bpm = 0;
  if (beats.length >= 2) {
    const intervals: number[] = [];
    for (let i = 1; i < beats.length; i++) {
      const dt = beats[i] - beats[i - 1];
      if (dt >= 0.28 && dt <= 1.5) intervals.push(dt);
    }
    if (intervals.length > 0) {
      intervals.sort((a, b) => a - b);
      const median = intervals[Math.floor(intervals.length / 2)];
      bpm = Math.round(60 / median);
      while (bpm > 175) bpm = Math.round(bpm / 2);
      while (bpm > 0 && bpm < 65) bpm = Math.round(bpm * 2);
    }
  }

  return { bpm, beats, durationSec };
}

/**
 * Snap motion/media clip cut boundaries to the nearest musical beat within maxSnapSec.
 */
export function snapTimelineCutsToBeats(
  timeline: MotionTimeline,
  beats: number[],
  maxSnapSec = 0.25,
): { timeline: MotionTimeline; snappedCount: number } {
  if (!beats.length) return { timeline, snappedCount: 0 };

  const nearestBeat = (sec: number): number | null => {
    let best: number | null = null;
    let bestDist = maxSnapSec;
    for (const b of beats) {
      const d = Math.abs(b - sec);
      if (d <= bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  };

  let snappedCount = 0;
  const snapList = <T extends { start: number; end: number }>(
    items: T[],
    adjustRight?: (clip: T, nextStart: number) => boolean,
  ): T[] => {
    const sorted = [...items].sort((a, b) => a.start - b.start);
    const out = sorted.map((c) => ({ ...c }));
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i];
      const b = out[i + 1];
      if (Math.abs(a.end - b.start) <= 0.05) {
        const beat = nearestBeat(a.end);
        if (
          beat !== null &&
          beat > a.start + 0.35 &&
          beat < b.end - 0.35 &&
          Math.abs(beat - a.end) > 0.005
        ) {
          const snapped = Number(beat.toFixed(3));
          if (adjustRight && !adjustRight(b, snapped)) continue;
          a.end = snapped;
          b.start = snapped;
          snappedCount++;
        }
      }
    }
    return out;
  };

  const nextMotion = timeline.lockedTracks?.motion
    ? timeline.motionTrack
    : snapList(timeline.motionTrack);
  const nextMedia = timeline.lockedTracks?.media
    ? timeline.mediaTrack
    : snapList(timeline.mediaTrack, (right, nextStart) => {
        if (right.type !== "video") return true;
        const sourceStart = Number(((right.sourceStart ?? 0) + nextStart - right.start).toFixed(3));
        if (sourceStart < 0) return false;
        right.sourceStart = sourceStart;
        return true;
      });
  const audioTracks = retimeUnlockedLinkedAudio(timeline, nextMedia);

  return {
    snappedCount,
    timeline: {
      ...timeline,
      motionTrack: nextMotion,
      mediaTrack: nextMedia,
      audioTracks,
    },
  };
}

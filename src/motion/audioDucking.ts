import { z } from "zod";
import { ClipGainPointsSchema } from "./clipGain.js";
import type { MotionTimeline } from "./schema.js";

const span = z.object({
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
});

export const DuckingVoiceSchema = span.extend({
  src: z.string().min(1).max(4096),
  sourceStart: z.number().finite().nonnegative(),
  volume: z.number().finite().positive().max(2),
  gainPoints: ClipGainPointsSchema.optional(),
  fadeInSec: z.number().finite().min(0).max(10),
  fadeOutSec: z.number().finite().min(0).max(10),
});
export type DuckingVoice = z.infer<typeof DuckingVoiceSchema>;

export interface DuckingPlan {
  ranges: Array<{ start: number; end: number }>;
  attackSec: number;
  releaseSec: number;
  gain: number;
  unresolved: number;
  filter?: string;
}

export function duckingVoices(timeline: MotionTimeline): DuckingVoice[] {
  if (timeline.audioDucking === false ||
      !timeline.audioTracks.some((track) => track.role === "bgm" && !track.muted && track.volume > 0)) {
    return [];
  }
  return timeline.audioTracks
    .filter((track) => track.role === "voice" && !track.muted && track.volume > 0 && track.end > track.start)
    .map(({ src, start, end, sourceStart, volume, fadeInSec, fadeOutSec, gainPoints }) => ({
      src, start, end, volume, gainPoints, sourceStart: sourceStart ?? 0, fadeInSec: fadeInSec ?? 0, fadeOutSec: fadeOutSec ?? 0,
    }));
}

export function duckingGain(plan: DuckingPlan | undefined, time: number): number {
  if (!plan) return 1;
  const range = plan.ranges.find(({ start, end }) =>
    time >= Math.max(0, start - plan.attackSec) && time <= end + plan.releaseSec);
  if (!range) return 1;
  const attackStart = Math.max(0, range.start - plan.attackSec);
  const recovery = time < range.start
    ? (range.start - time) / (range.start - attackStart)
    : Math.max(0, time - range.end) / plan.releaseSec;
  return plan.gain + (1 - plan.gain) * Math.min(1, recovery);
}

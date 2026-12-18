import { z } from "zod";

export const MAX_CLIP_GAIN_POINTS = 64;

export const ClipGainPointsSchema = z.array(z.object({
  sourceTime: z.number().finite().nonnegative(),
  gain: z.number().finite().min(0).max(1),
})).max(MAX_CLIP_GAIN_POINTS).refine(
  (points) => points.every((point, i) => i === 0 || point.sourceTime > points[i - 1].sourceTime),
  "音量点必须按源时间递增",
);

export type ClipGainPoints = z.infer<typeof ClipGainPointsSchema>;

export function clipGainAt(points: ClipGainPoints | undefined, sourceTime: number): number {
  if (!points?.length) return 1;
  const right = points.findIndex((point) => point.sourceTime >= sourceTime);
  if (right < 0) return points[points.length - 1].gain;
  const end = points[right];
  if (right === 0) return end.gain;
  const start = points[right - 1];
  return start.gain + (end.gain - start.gain) *
    ((sourceTime - start.sourceTime) / (end.sourceTime - start.sourceTime));
}

import { z } from "zod";

export const MixGainRangeSchema = z.object({
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  decibels: z.number().finite().min(-12).max(0),
}).refine((range) => range.end - range.start >= 0.05, "成片音量调整至少需要 0.05 秒");

export type MixGainRange = z.infer<typeof MixGainRangeSchema>;

export function mixGainRangeKey({ start, end }: MixGainRange): string {
  return `mix:${start}:${end}`;
}

export const MixGainRangesSchema = z.array(MixGainRangeSchema).max(32).refine(
  (ranges) => ranges.every((item, index) => item.decibels < 0 && (!index || ranges[index - 1].end <= item.start)),
  "成片音量区间必须按时间排序且互不重叠",
);

export function mixGainAt(ranges: MixGainRange[] | undefined, time: number): number {
  const current = ranges?.find(({ start, end }) => time >= start && time < end);
  if (!current) return 1;
  const fade = Math.min(0.08, (current.end - current.start) / 2);
  const blend = Math.min(1, Math.min(time - current.start, current.end - time) / fade);
  return 1 - (1 - 10 ** (current.decibels / 20)) * blend;
}

import { z } from "zod";
import { RestoredVersionTimelineSchema, VersionTargetSchema } from "./versions.js";

export const AudioBalanceInputSchema = VersionTargetSchema.extend({ apply: z.boolean() }).strict();

export const AudioBalanceRowsSchema = z.object({
  id: z.string().min(1),
  integratedLufs: z.number().finite().nullable(),
  truePeakDbtp: z.number().finite().nullable(),
  loudnessRangeLu: z.number().finite().nonnegative().nullable(),
  volume: z.number().finite().min(0).max(2),
  nextVolume: z.number().finite().min(0).max(2),
  targetLufs: z.number().nullable(),
  limited: z.boolean(),
  state: z.enum(["measured", "unavailable", "silent"]),
}).array();

export const AudioBalanceResultSchema = RestoredVersionTimelineSchema.extend({
  changed: z.boolean(),
  rows: AudioBalanceRowsSchema,
});
export type AudioBalanceResult = z.infer<typeof AudioBalanceResultSchema>;
export type AudioBalanceRows = z.infer<typeof AudioBalanceRowsSchema>;

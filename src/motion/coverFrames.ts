import { z } from "zod";
import { AspectFitModeSchema } from "./schema.js";

export const CoverFrameRequestSchema = z.object({
  projectId: z.string().min(1),
  timelineTag: z.string().min(1),
  width: z.number().int().positive().max(8192),
  height: z.number().int().positive().max(8192),
  fps: z.number().int().positive().max(120),
  fit: AspectFitModeSchema.or(z.literal("project")),
}).strict();

const CoverFrameSchema = z.object({
  atSec: z.number().nonnegative(),
  person: z.boolean(),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  jpeg: z.string().min(1),
});

export const CoverFrameResultSchema = z.object({
  frames: z.array(CoverFrameSchema).max(3),
  sampled: z.number().int().min(0).max(18),
});

export type CoverFrameRequest = z.infer<typeof CoverFrameRequestSchema>;
export type CoverFrame = z.infer<typeof CoverFrameSchema>;
export type CoverFrameResult = z.infer<typeof CoverFrameResultSchema>;

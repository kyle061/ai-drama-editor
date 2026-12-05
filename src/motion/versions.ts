import { z } from "zod";
import { TimelineSchema } from "./schema.js";

export const VersionIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const TimelineTagSchema = z.string().regex(/^"[a-f0-9]{64}"$/);
export const SnapshotMetaSchema = z.object({
  id: VersionIdSchema,
  createdAt: z.string(),
  reason: z.string(),
  clipCount: z.number().int().nonnegative(),
  projectId: VersionIdSchema.optional(),
});
export type SnapshotEntry = z.infer<typeof SnapshotMetaSchema>;

export const VersionTargetSchema = z.object({
  projectId: VersionIdSchema,
  timelineTag: TimelineTagSchema,
});
export type VersionTarget = z.infer<typeof VersionTargetSchema>;

export const CheckpointInputSchema = VersionTargetSchema.extend({
  reason: z.string().trim().min(1).max(100),
}).strict();

export const RestoreVersionSchema = VersionTargetSchema.extend({
  id: VersionIdSchema,
  snapshotTag: TimelineTagSchema,
}).strict();
export type RestoreVersion = z.infer<typeof RestoreVersionSchema>;

export const VersionComparisonSchema = z.object({
  snapshot: SnapshotMetaSchema,
  saved: TimelineSchema,
  current: TimelineSchema,
  restore: RestoreVersionSchema,
});
export type VersionComparison = z.infer<typeof VersionComparisonSchema>;

export const SavedVersionTimelineSchema = z.object({
  timeline: TimelineSchema,
  tag: TimelineTagSchema,
});

export async function readSavedProjectTimeline(projectId: string, timelineTag?: string) {
  const response = await fetch("/__motion/exports/timeline?projectId=" + encodeURIComponent(projectId), {
    cache: "no-store",
    headers: timelineTag ? { "If-Match": timelineTag } : {},
  });
  return readVersionResponse(response, SavedVersionTimelineSchema, "无法读取已保存的工程。");
}
export const RestoredVersionTimelineSchema = z.object({
  timeline: TimelineSchema,
  mtimeMs: z.number().positive(),
});

export async function readVersionResponse<T>(response: Response, schema: z.ZodType<T>, message: string): Promise<T> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const failure = z.object({ error: z.string() }).safeParse(payload);
    throw new Error(failure.success ? failure.data.error : message);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(message);
  return parsed.data;
}

export const InsertIntroResultSchema = RestoredVersionTimelineSchema.extend({
  clipId: VersionIdSchema,
  durationSec: z.number().positive(),
});

export const TalkingHeadInputSchema = VersionTargetSchema.extend({ assetId: VersionIdSchema.optional() }).strict();

export const TalkingHeadResultSchema = RestoredVersionTimelineSchema.extend({
  changed: z.boolean(),
  asrUsed: z.boolean(),
  captions: z.number().int().nonnegative(),
  effects: z.number().int().nonnegative(),
  exportTarget: VersionTargetSchema,
});
export type TalkingHeadSummary = Omit<z.infer<typeof TalkingHeadResultSchema>, "timeline" | "mtimeMs">;

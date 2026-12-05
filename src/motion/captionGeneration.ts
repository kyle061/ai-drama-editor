import { z } from "zod";
import { originalAudioMediaId } from "./linkedAudio.js";
import type { MotionTimeline } from "./schema.js";
import { RestoredVersionTimelineSchema } from "./versions.js";

export const CaptionLanguageSchema = z.enum(["zh-CN", "en-US", "ja-JP", "ko-KR", "es-ES", "ru-RU"]);
export const CAPTION_LANGUAGES = {
  "zh-CN": "中文",
  "en-US": "English",
  "ja-JP": "日本語",
  "ko-KR": "한국어",
  "es-ES": "Español",
  "ru-RU": "Русский",
} satisfies Record<z.infer<typeof CaptionLanguageSchema>, string>;

export const CaptionGenerationInputSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("transcribe"),
    sourceId: z.string().min(1).max(512).optional(),
    language: CaptionLanguageSchema.or(z.literal("auto")),
    translation: CaptionLanguageSchema.optional(),
    polish: z.boolean().default(false),
  }).strict(),
  z.object({ mode: z.literal("translate"), translation: CaptionLanguageSchema }).strict(),
]);
export type CaptionGenerationInput = z.infer<typeof CaptionGenerationInputSchema>;

export const CaptionGenerationResultSchema = RestoredVersionTimelineSchema.extend({
  changed: z.boolean(), captions: z.number().int().nonnegative(), translations: z.number().int().nonnegative(),
  sources: z.number().int().nonnegative(), cached: z.number().int().nonnegative(),
});
export type CaptionGenerationResult = z.infer<typeof CaptionGenerationResultSchema>;

export function captionSources(timeline: MotionTimeline) {
  const mediaById = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const originals = new Set(timeline.audioTracks.map((audio) => originalAudioMediaId(audio, mediaById)));
  const source = (clip: { id: string; label?: string; src: string; start: number; end: number; sourceStart?: number }, kind: "media" | "audio") => ({
    id: `${kind}:${clip.id}`,
    label: `${kind === "media" ? "视频" : "人声"} · ${clip.label || clip.id} (${clip.start.toFixed(1)}–${clip.end.toFixed(1)}s)`,
    src: clip.src, start: clip.start, end: clip.end, sourceStart: clip.sourceStart ?? 0,
  });
  return [
    ...timeline.mediaTrack.filter((clip) => clip.type === "video" && !originals.has(clip.id)).map((clip) => source(clip, "media")),
    ...timeline.audioTracks.filter((audio) => audio.role === "voice" && !audio.muted && audio.volume > 0).map((audio) => {
      const parent = originalAudioMediaId(audio, mediaById);
      return parent ? source({ ...audio, id: parent, label: mediaById.get(parent)?.label }, "media") : source(audio, "audio");
    }),
  ].sort((a, b) => a.start - b.start);
}

import { z } from "zod";

export const HighlightSpanSchema = z.object({
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
});
export type HighlightSpan = z.infer<typeof HighlightSpanSchema>;

export const HighlightCandidateSchema = HighlightSpanSchema.extend({
  id: z.string().min(1),
  clipId: z.string().min(1),
  assetId: z.string().min(1),
  sourceStart: z.number().finite().nonnegative(),
  sourceEnd: z.number().finite().positive(),
  cues: z.array(HighlightSpanSchema.extend({ id: z.string().min(1), text: z.string().min(1) })).min(1),
});
export type HighlightCandidate = z.infer<typeof HighlightCandidateSchema>;

export const HighlightSelectionSchema = HighlightCandidateSchema.extend({
  score: z.number().int().min(0).max(100),
  reason: z.string().trim().min(1).max(400),
});
export type HighlightSelection = z.infer<typeof HighlightSelectionSchema>;

export interface HighlightContext {
  candidates: HighlightCandidate[];
  sourceHashes: Record<string, string>;
}

export interface HighlightInput {
  scope: HighlightSpan;
  clips: Array<HighlightSpan & { id: string; src: string; sourceStart: number }>;
  cues: Array<HighlightSpan & { id: string; text: string }>;
}

export function semanticHighlightIntent(prompt: string) {
  const text = prompt.trim().replace(/^请\s*/, "").replace(/[。！!]+$/, "");
  const edit = text.match(/^(?:按字幕\s*)?(?:提取|剪出|保留|剪成)\s*(约\s*)?(\d+(?:\.\d+)?)\s*(?:秒|s)\s*(内|以内)?\s*的?\s*(?:字幕)?高光(?:集锦|片段)?(?:[，,]\s*(.+))?$/i);
  if (edit) {
    return {
      targetSec: Number(edit[2]),
      exact: !edit[1] && !edit[3],
      readonly: false,
      preference: edit[4] ?? "",
    };
  }
  const report = text.match(/^(?:分析|找出|列出)\s*(?:字幕)?高光(?:候选|片段)?(?:[，,]\s*(.+))?$/);
  return report ? { targetSec: 0, exact: false, readonly: true, preference: report[1] ?? "" } : undefined;
}

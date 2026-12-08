import { z } from "zod";

export const HighlightSpanSchema = z.object({
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
});
export type HighlightSpan = z.infer<typeof HighlightSpanSchema>;

const HighlightFrameSchema = z.object({
  sourceMs: z.number().finite().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const HighlightCandidateSchema = HighlightSpanSchema.extend({
  id: z.string().min(1),
  clipId: z.string().min(1),
  assetId: z.string().min(1),
  sourceStart: z.number().finite().nonnegative(),
  sourceEnd: z.number().finite().positive(),
  cues: z.array(HighlightSpanSchema.extend({ id: z.string().min(1), text: z.string().min(1) })),
  frames: z.array(HighlightFrameSchema).length(2).optional(),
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

export interface HighlightImage {
  data: string;
  label: string;
}

export const HighlightCoverageSchema = z.object({
  totalCandidates: z.number().int().positive(),
  sampledCandidates: z.number().int().positive().max(4),
  sceneScanCapped: z.boolean(),
  samples: z.array(z.object({
    candidateId: z.string().min(1),
    assetId: z.string().min(1),
    frames: z.array(HighlightFrameSchema).length(2),
  })).min(1).max(4),
});
export type HighlightCoverage = z.infer<typeof HighlightCoverageSchema>;

export interface VisualHighlightContext extends HighlightContext {
  images: HighlightImage[];
  totalCandidates: number;
  sceneScanCapped: boolean;
}

export interface HighlightReport {
  selected: HighlightSelection[];
  provider: string;
  model: string;
  coverage?: HighlightCoverage;
  usage?: Record<string, number>;
}

export interface HighlightInput {
  scope: HighlightSpan;
  clips: Array<HighlightSpan & { id: string; src: string; sourceStart: number }>;
  cues: Array<HighlightSpan & { id: string; text: string }>;
}

export function semanticHighlightIntent(prompt: string) {
  const text = prompt.trim().replace(/^请\s*/, "").replace(/[。！!]+$/, "");
  const edit = text.match(/^(?:按(字幕|画面|视觉)\s*)?(?:提取|剪出|保留|剪成)\s*(约\s*)?(\d+(?:\.\d+)?)\s*(?:秒|s)\s*(内|以内)?\s*的?\s*(字幕|画面|视觉)?高光(?:集锦|片段)?(并按内容重排)?(?:[，,]\s*(.+))?$/i);
  if (edit) {
    return {
      visual: /画面|视觉/.test(edit[1] ?? edit[5] ?? ""),
      targetSec: Number(edit[3]),
      exact: !edit[2] && !edit[4],
      readonly: false,
      reorder: Boolean(edit[6]),
      preference: edit[7] ?? "",
    };
  }
  const report = text.match(/^(?:分析|找出|列出)\s*(字幕|画面|视觉)?高光(?:候选|片段)?(?:[，,]\s*(.+))?$/);
  return report ? {
    visual: /画面|视觉/.test(report[1] ?? ""), targetSec: 0, exact: false, readonly: true, reorder: false, preference: report[2] ?? "",
  } : undefined;
}

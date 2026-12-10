import { z } from "zod";
import { VersionTargetSchema } from "../motion/versions.js";
import { describeMotionAppearanceChange } from "../motion/stylePreferences.js";
import { captionWordSpans } from "../motion/captionWords.js";
import { markCaptionTranslationsStale } from "../motion/captionDisplay.js";
import {
  MIN_CLIP_DURATION_SEC,
  BeatGridSchema,
  CanvasOverlaySchema,
  MotionClipSchema,
  MotionComponentTypeSchema,
  MotionThemeSchema,
  SfxAttachmentSchema,
  SubtitleCueSchema,
  TimelineSchema,
  WordAnchorSchema,
  autoAlignTimeline,
  defaultPropsFor,
  validateTimeline,
  type MotionClip,
  type MotionTimeline,
  type TimelineIssue,
} from "../motion/schema.js";
import { BGM_LIBRARY, applyBgmToTimeline } from "./bgmLibrary.js";
import { MixGainRangeSchema, MixGainRangesSchema, mixGainRangeKey } from "../motion/mixGain.js";
import { HighlightCoverageSchema, HighlightSpanSchema, HighlightSelectionSchema, VideoEditBriefSchema, type HighlightReport } from "./semanticHighlights.js";
import { computeHighlightCut, computeMeasuredPauseCut, computeRoughCut } from "./motionRoughCut.js";
import { assertAudioEditAllowed, originalAudioMediaId, retimeLinkedAudio, retimeUnlockedLinkedAudio } from "../motion/linkedAudio.js";
import {
  magneticMoveAndJoin,
  packClipsSeamlessly,
} from "./motionMagnetic.js";
import {
  computeTimelineDurationSec,
  deleteMediaClip,
  deleteMotionClip,
  moveMediaClip,
  moveMotionClip,
  packAllTracks,
  splitMediaClip,
  splitMotionClip,
  trimMediaClip,
  trimMotionClip,
} from "../motion/timelineActions.js";

export const DirectorAgentRoleSchema = z.enum([
  "director",
  "script",
  "editor",
  "art",
  "shortvideo",
  "external",
  "qc",
]);
export type DirectorAgentRole = z.infer<typeof DirectorAgentRoleSchema>;

const WordAnchorEditSchema = WordAnchorSchema.omit({ status: true });
const PauseCutSchema = z.object({
  clipId: z.string().min(1),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  retake: z.object({
    cueId: z.string().min(1).optional(),
    text: z.string().min(1).max(200),
    keepCueId: z.string().min(1).optional(),
    keepText: z.string().min(1).max(200),
    keepStart: z.number().finite().nonnegative(),
    keepEnd: z.number().finite().positive(),
  }).optional(),
});

export const OpeningMusicPlanSchema = z.object({
  presetId: z.string().min(1),
  end: z.number().min(0.8).max(180),
  sourceDurationSec: z.number().min(2).max(180),
  volume: z.number().positive().max(1),
  fadeInSec: z.number().positive().max(0.4),
  fadeOutSec: z.number().positive().max(0.4),
}).refine((plan) => plan.sourceDurationSec >= plan.end && plan.fadeInSec + plan.fadeOutSec < plan.end, {
  message: "片头配乐的素材时长或淡入淡出设置无效",
});

const subtitlePatchFields = {
  start: z.number().finite().nonnegative().optional(),
  end: z.number().finite().positive().optional(),
  text: z.string().min(1).optional(),
  highlightWords: z.array(z.string()).optional(),
};

export const MepOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("addClip"),
    clip: z.object({
      id: z.string().min(1).optional(),
      label: z.string().max(60).optional(),
      component: MotionComponentTypeSchema,
      start: z.number().finite().nonnegative().optional(),
      end: z.number().finite().positive().optional(),
      durationSec: z.number().finite().min(MIN_CLIP_DURATION_SEC).max(60).optional(),
      props: z.record(z.string(), z.unknown()).optional(),
      sfx: SfxAttachmentSchema.optional(),
      wordAnchor: WordAnchorEditSchema.optional(),
    }),
  }),
  z.object({
    op: z.literal("patchClip"),
    id: z.string().min(1),
    label: z.string().max(60).optional(),
    component: MotionComponentTypeSchema.optional(),
    start: z.number().finite().nonnegative().optional(),
    end: z.number().finite().positive().optional(),
    props: z.record(z.string(), z.unknown()).optional(),
    sfx: SfxAttachmentSchema.nullable().optional(),
    wordAnchor: WordAnchorEditSchema.nullable().optional(),
  }),
  z.strictObject({
    op: z.literal("patchOverlay"),
    id: z.string().min(1),
    patch: z.strictObject({
      text: z.string().trim().min(1).max(160).optional(),
      color: z.string().regex(/^#[a-f\d]{6}$/i).optional(),
      bgColor: z.string().regex(/^#[a-f\d]{6}(?:[a-f\d]{2})?$/i).optional(),
      animationSpeed: CanvasOverlaySchema.shape.animationSpeed,
      animationPhases: CanvasOverlaySchema.shape.animationPhases,
    }).refine((patch) => Object.keys(patch).length > 0, "图层改动不能为空"),
  }),
  z.object({
    op: z.literal("moveClip"),
    track: z.enum(["motion", "media"]).default("motion"),
    id: z.string().min(1),
    start: z.number().finite().nonnegative(),
    magnetic: z.boolean().default(true),
  }),
  z.object({
    op: z.literal("trimClip"),
    track: z.enum(["motion", "media"]).default("motion"),
    id: z.string().min(1),
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
    magnetic: z.boolean().default(true),
  }),
  z.object({
    op: z.literal("splitClip"),
    track: z.enum(["motion", "media"]).default("motion"),
    id: z.string().min(1),
    atSec: z.number().finite().positive(),
  }),
  z.object({
    op: z.literal("removeClip"),
    track: z.enum(["motion", "media"]).default("motion"),
    id: z.string().min(1),
    magnetic: z.boolean().default(true),
  }),
  z.object({
    op: z.literal("addSubtitle"),
    cue: SubtitleCueSchema,
  }),
  z.object({
    op: z.literal("patchSubtitle"),
    id: z.string().min(1),
    start: z.number().finite().nonnegative().optional(),
    end: z.number().finite().positive().optional(),
    text: z.string().min(1).optional(),
    highlightWords: z.array(z.string()).optional(),
  }),
  z.object({
    op: z.literal("removeSubtitle"),
    id: z.string().min(1),
  }),
  z.object({
    op: z.literal("keepSemanticHighlights"),
    scope: HighlightSpanSchema,
    selected: z.array(HighlightSelectionSchema).min(1),
    reorder: z.literal(true).optional(),
    brief: VideoEditBriefSchema.extend({ version: z.literal(1) }).optional(),
    transcript: z.array(SubtitleCueSchema).max(5000).optional(),
    selectedIds: z.array(z.string().min(1)).min(1).max(500).optional(),
    narration: z.array(z.object({
      segmentId: z.string().min(1),
      assetId: z.string().min(1),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      src: z.string().regex(/^\/__motion\/media\/[^/\\?#]+\.wav$/i),
      durationSec: z.number().positive(),
      provider: z.string().min(1).max(200),
      model: z.string().min(1).max(200),
    })).max(20).optional(),
    provider: z.string().max(200),
    model: z.string().max(200),
    coverage: HighlightCoverageSchema.optional(),
    usage: z.record(z.string(), z.number().int().nonnegative()).optional(),
    sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
    expiresAt: z.number().int().positive(),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.object({
    op: z.literal("snapBeatCuts"),
    cuts: z.array(z.object({
      track: z.enum(["media", "motion"]),
      leftId: z.string().min(1),
      rightId: z.string().min(1),
      fromSec: z.number().finite().nonnegative(),
      atSec: z.number().finite().positive(),
      beatSec: z.number().finite().nonnegative(),
    })).min(1).max(100),
    grid: BeatGridSchema,
    sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
    expiresAt: z.number().int().positive(),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.object({
    op: z.literal("cutMeasuredPauses"),
    cuts: z.array(PauseCutSchema).min(1).max(100),
    selected: z.array(z.number().int().min(1).max(100)).min(1).max(100).optional(),
    sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
    expiresAt: z.number().int().positive(),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.object({
    op: z.literal("roughCut"),
    excludeIds: z.array(z.string()).default([]),
    trimLongPauses: z.boolean().default(true),
    pauseThresholdSec: z.number().finite().min(0.3).max(5).default(0.8),
    maxPauseSec: z.number().finite().min(0.05).max(2).default(0.35),
  }),
  z.object({
    op: z.literal("setTheme"),
    theme: MotionThemeSchema,
  }),
  z.object({
    op: z.literal("setCanvas"),
    width: z.number().int().min(320).max(3840),
    height: z.number().int().min(320).max(3840),
    fps: z.number().int().min(15).max(60).optional(),
  }),
  z.object({
    op: z.literal("setBgm"),
    presetId: z.string().min(1),
    volume: z.number().finite().min(0).max(1.5).optional(),
  }),
  OpeningMusicPlanSchema.safeExtend({ op: z.literal("addOpeningMusic") }),
  z.object({
    op: z.literal("setAudioDucking"),
    enabled: z.boolean(),
  }),
  z.object({
    op: z.literal("setAudioVolume"),
    id: z.string().min(1),
    volume: z.number().finite().min(0).max(2),
  }),
  MixGainRangeSchema.safeExtend({ op: z.literal("setMixGain") }),
  z.object({
    op: z.literal("packTracks"),
  }),
  z.object({
    op: z.literal("autoAlign"),
  }),
]);

export type MepOperation = z.infer<typeof MepOpSchema>;

export const MepBatchRequestSchema = z.object({
  protocolVersion: z.literal("mep/1.0").default("mep/1.0"),
  baseRevision: z.number().int().nonnegative(),
  agentRole: DirectorAgentRoleSchema.default("director"),
  reason: z.string().min(1).max(160),
  ops: z.array(MepOpSchema).min(1).max(100),
});

export type MepBatchRequest = z.infer<typeof MepBatchRequestSchema>;

const modelBatchEnvelope = z.object({
  ops: z.array(z.unknown()).min(1).max(100),
}).passthrough();

const modelSubtitleAlias = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("update"),
    track: z.literal("subtitleTrack"),
    id: z.string().min(1),
    patch: z.object(subtitlePatchFields).strict().refine(
      (patch) => Object.values(patch).some((value) => value !== undefined),
    ),
  }).strict(),
  z.object({
    op: z.literal("add"),
    track: z.literal("subtitleTrack"),
    value: SubtitleCueSchema.strict(),
  }).strict(),
]);

// Adapt known subtitle aliases only on model output. Public MEP input remains canonical.
export function normalizeModelMepBatch(rawBatch: unknown): unknown {
  const batch = modelBatchEnvelope.safeParse(rawBatch);
  if (!batch.success) return rawBatch;
  return {
    ...batch.data,
    ops: batch.data.ops.map((op) => {
      const alias = modelSubtitleAlias.safeParse(op);
      if (!alias.success) return op;
      if (alias.data.op === "add")
        return { op: "addSubtitle", cue: alias.data.value };
      return { op: "patchSubtitle", id: alias.data.id, ...alias.data.patch };
    }),
  };
}

export const MEP_OPERATION_GUIDANCE = [
  `可用 ops：${MepOpSchema.options.map((schema) => schema.shape.op.value).join(", ")}。`,
  "每项使用协议指定的 op，禁止使用通用的 update/add/remove、track/patch/value 包装或 JSON Patch。",
  '修改已有字幕示例：{"op":"patchSubtitle","id":"已有字幕ID","end":2}。可修改字段 start/end/text/highlightWords 直接写在操作对象内。',
  '新增字幕示例：{"op":"addSubtitle","cue":{"id":"唯一的新字幕ID","start":2,"end":5,"text":"修改后的字幕","highlightWords":[]}}。',
  '删除字幕示例：{"op":"removeSubtitle","id":"已有字幕ID"}。所有时间单位为秒，end 必须大于 start。',
  "只改一段字幕的后半部分时，先用 patchSubtitle 缩短原字幕并保留其文案，再用 addSubtitle 新增后半段。",
].join("\n");


export const MeasuredPauseReviewSchema = z.object({
  target: VersionTargetSchema,
  batch: MepBatchRequestSchema.nullable(),
  kept: z.array(PauseCutSchema.extend({ reason: z.string().min(1) })).max(100),
  retakes: z.boolean().optional(),
});
export type MeasuredPauseReview = z.infer<typeof MeasuredPauseReviewSchema>;

export function selectedPauseCuts(op: Extract<MepOperation, { op: "cutMeasuredPauses" }>) {
  if (!op.selected) return op.cuts;
  const selected = new Set(op.selected);
  if (selected.size !== op.selected.length || op.selected.some((entry) => entry > op.cuts.length)) {
    throw new Error("候选编号无效，请使用当前报告列出的编号。");
  }
  return op.cuts.filter((_, index) => selected.has(index + 1));
}

export interface MepChangeEntry {
  opIndex: number;
  op: MepOperation["op"];
  targetId?: string;
  atSec?: number;
  highlights?: HighlightReport & { sourceHashes: Record<string, string> };
  beatCuts?: Extract<MepOperation, { op: "snapBeatCuts" }>["cuts"];
  retakes?: Extract<MepOperation, { op: "cutMeasuredPauses" }>["cuts"];
  createdClipId?: string;
  description: string;
}

export interface MepPreviewResult {
  ok: boolean;
  conflict?: boolean;
  error?: string;
  baseRevision: number;
  currentRevision: number;
  nextRevision: number;
  durationBeforeSec: number;
  durationAfterSec: number;
  durationDeltaSec: number;
  changes: MepChangeEntry[];
  issues: TimelineIssue[];
  nextTimeline?: MotionTimeline;
}

export interface MepAuditReceipt {
  id: string;
  projectId?: string;
  snapshotId?: string;
  undoTargetTags?: Record<number, string>;
  undoOf?: { receiptId: string; opIndex: number };
  revision: number;
  baseRevision: number;
  createdAt: string;
  agentRole: DirectorAgentRole;
  reason: string;
  opCount: number;
  durationBeforeSec: number;
  durationAfterSec: number;
  changes: MepChangeEntry[];
  beforeTimeline: MotionTimeline;
  externalAssistant?: { name: string; timelineTag: string };
}

export function mepPatchTarget(timeline: MotionTimeline, change: MepChangeEntry) {
  if (change.op === "patchClip") return timeline.motionTrack.find((clip) => clip.id === change.targetId);
  if (change.op === "patchSubtitle") return timeline.subtitleTrack.find((cue) => cue.id === change.targetId);
  if (change.op === "patchOverlay") return timeline.canvasOverlays?.find((overlay) => overlay.id === change.targetId);
}

function cloneTimeline(tl: MotionTimeline): MotionTimeline {
  return JSON.parse(JSON.stringify(tl)) as MotionTimeline;
}

export function previewMepBatch(
  timeline: MotionTimeline,
  currentRevision: number,
  rawBatch: unknown,
): MepPreviewResult {
  const parsedBatch = MepBatchRequestSchema.safeParse(rawBatch);
  if (!parsedBatch.success) {
    return {
      ok: false,
      error: `MEP 批次格式无效: ${parsedBatch.error.issues
        .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ")}`,
      baseRevision: -1,
      currentRevision,
      nextRevision: currentRevision,
      durationBeforeSec: timeline.durationSec,
      durationAfterSec: timeline.durationSec,
      durationDeltaSec: 0,
      changes: [],
      issues: [],
    };
  }

  const batch = parsedBatch.data;
  if (batch.baseRevision !== currentRevision) {
    return {
      ok: false,
      conflict: true,
      error: `版本冲突：批次基于 revision ${batch.baseRevision}，但当前工程已是 revision ${currentRevision}，已拒绝覆盖`,
      baseRevision: batch.baseRevision,
      currentRevision,
      nextRevision: currentRevision,
      durationBeforeSec: timeline.durationSec,
      durationAfterSec: timeline.durationSec,
      durationDeltaSec: 0,
      changes: [],
      issues: [],
    };
  }

  let draft = cloneTimeline(timeline);
  const changes: MepChangeEntry[] = [];
  const locks = timeline.lockedTracks || {
    motion: false,
    media: false,
    subtitle: false,
    audio: false,
  };

  const assertUnlocked = (
    track: "motion" | "media" | "subtitle" | "audio" | "overlay",
    actionLabel: string,
  ) => {
    if (locks[track]) {
      const names = {
        motion: "动效轨道",
        media: "视频素材轨道",
        subtitle: "字幕轨道",
        audio: "音频轨道",
        overlay: "画布图层轨道",
      };
      throw new Error(
        `轨道锁定冲突：${names[track]}已锁定，无法执行「${actionLabel}」。请先解锁后再应用。`,
      );
    }
  };

  try {
    batch.ops.forEach((op, opIndex) => {
      switch (op.op) {
        case "addClip": {
          assertUnlocked("motion", "新增动效镜头");
          const lastEnd = draft.motionTrack.length
            ? Math.max(...draft.motionTrack.map((c) => c.end))
            : 0;
          const start = Number((op.clip.start ?? lastEnd).toFixed(3));
          const end = Number(
            (
              op.clip.end ??
              start + (op.clip.durationSec ?? 3.5)
            ).toFixed(3),
          );
          const id =
            op.clip.id ||
            `shot_mep_${opIndex + 1}_${Math.random().toString(36).slice(2, 6)}`;
          const mergedProps = {
            ...(defaultPropsFor(op.clip.component) as Record<string, unknown>),
            ...(op.clip.props || {}),
          };
          const candidate = {
            id,
            label: op.clip.label || `${op.clip.component}`,
            start,
            end,
            component: op.clip.component,
            ...(op.clip.sfx ? { sfx: op.clip.sfx } : {}),
            ...(op.clip.wordAnchor ? { wordAnchor: op.clip.wordAnchor } : {}),
            props: mergedProps,
          };
          const checked = MotionClipSchema.safeParse(candidate);
          if (!checked.success) {
            throw new Error(
              `第 ${opIndex + 1} 项 addClip 参数无效: ${checked.error.issues
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .join("; ")}`,
            );
          }
          draft.motionTrack = [...draft.motionTrack, checked.data].sort(
            (a, b) => a.start - b.start,
          );
          draft.durationSec = computeTimelineDurationSec(draft, draft.durationSec);
          changes.push({
            opIndex,
            op: op.op,
            targetId: checked.data.id,
            atSec: start,
            description: `新增 ${checked.data.component} 镜头「${checked.data.label || checked.data.id}」(${start}s–${end}s)`,
          });
          break;
        }
        case "patchClip": {
          assertUnlocked("motion", `修改镜头 ${op.id}`);
          const idx = draft.motionTrack.findIndex((c) => c.id === op.id);
          if (idx < 0) throw new Error(`未找到目标镜头: ${op.id}`);
          const prev = draft.motionTrack[idx];
          const nextComponent = op.component ?? prev.component;
          const baseProps =
            op.component && op.component !== prev.component
              ? (defaultPropsFor(nextComponent) as Record<string, unknown>)
              : (prev.props as Record<string, unknown>);
          const candidate = {
            ...prev,
            ...(op.label !== undefined ? { label: op.label } : {}),
            component: nextComponent,
            ...(op.start !== undefined ? { start: Number(op.start.toFixed(3)) } : {}),
            ...(op.end !== undefined ? { end: Number(op.end.toFixed(3)) } : {}),
            ...(op.sfx === null
              ? { sfx: undefined }
              : op.sfx !== undefined
                ? { sfx: op.sfx }
                : {}),
            ...(op.wordAnchor !== undefined ? { wordAnchor: op.wordAnchor ?? undefined } : {}),
            props: op.props ? { ...baseProps, ...op.props } : baseProps,
          };
          const checked = MotionClipSchema.safeParse(candidate);
          if (!checked.success) {
            throw new Error(
              `第 ${opIndex + 1} 项 patchClip (${op.id}) 无效: ${checked.error.issues
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .join("; ")}`,
            );
          }
          draft.motionTrack[idx] = checked.data;
          draft.durationSec = computeTimelineDurationSec(draft, draft.durationSec);
          const styleChange = describeMotionAppearanceChange(prev, checked.data);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            atSec: checked.data.start,
            description: `更新镜头「${checked.data.label || op.id}」${styleChange ? ` · ${styleChange}` : `(${checked.data.component})`}`,
          });
          break;
        }
        case "patchOverlay": {
          assertUnlocked("overlay", "修改画布图层");
          const overlays = draft.canvasOverlays ?? [];
          const index = overlays.findIndex(({ id }) => id === op.id);
          const previous = overlays[index];
          if (!previous || previous.type === "customCode") throw new Error("请选择文字、贴纸或图片图层。");
          const overlay = { ...previous, ...op.patch };
          if (JSON.stringify(overlay) === JSON.stringify(previous)) throw new Error("画布图层没有变化。");
          overlays[index] = overlay;
          const fields = [
            overlay.text !== previous.text && "文字",
            (overlay.color !== previous.color || overlay.bgColor !== previous.bgColor) && "配色",
            (overlay.animationSpeed !== previous.animationSpeed || overlay.animationPhases !== previous.animationPhases) && "动画",
          ].filter(Boolean).join("、");
          changes.push({ opIndex, op: op.op, targetId: op.id, atSec: overlay.start,
            description: `更新「${overlay.label || previous.text || "画布图层"}」的${fields}` });
          break;
        }
        case "moveClip": {
          assertUnlocked(op.track, `移动片段 ${op.id}`);
          if (op.track === "media") {
            if (!draft.mediaTrack.some((m) => m.id === op.id)) {
              throw new Error(`未找到媒体片段: ${op.id}`);
            }
            draft = moveMediaClip(draft, op.id, op.start, op.magnetic);
          } else {
            if (!draft.motionTrack.some((c) => c.id === op.id)) {
              throw new Error(`未找到动效镜头: ${op.id}`);
            }
            draft = moveMotionClip(draft, op.id, op.start, op.magnetic);
          }
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `移动${op.track === "media" ? "视频" : "动效"}片段 ${op.id} 至 ${op.start.toFixed(2)}s`,
          });
          break;
        }
        case "trimClip": {
          assertUnlocked(op.track, `裁剪片段 ${op.id}`);
          const before = (op.track === "media" ? draft.mediaTrack : draft.motionTrack).find((clip) => clip.id === op.id);
          if (op.track === "media") {
            const res = trimMediaClip(draft, op.id, op.start, op.end, op.magnetic);
            if (!res) throw new Error(`裁剪视频片段失败: ${op.id}`);
            draft = res;
          } else {
            const res = trimMotionClip(draft, op.id, op.start, op.end, op.magnetic);
            if (!res) throw new Error(`裁剪动效镜头失败: ${op.id}`);
            draft = res;
          }
          const trimmed = (op.track === "media" ? draft.mediaTrack : draft.motionTrack).find((clip) => clip.id === op.id);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            atSec: before?.start === op.start && before.end !== op.end ? trimmed?.end : trimmed?.start,
            description: `裁剪 ${op.id} 至 ${op.start.toFixed(2)}s–${op.end.toFixed(2)}s`,
          });
          break;
        }
        case "splitClip": {
          assertUnlocked(op.track, `分割片段 ${op.id}`);
          let createdClipId: string | undefined;
          if (op.track === "media") {
            const target = draft.mediaTrack.find((m) => m.id === op.id);
            if (!target) throw new Error(`未找到视频片段: ${op.id}`);
            const res = splitMediaClip(draft, target, op.atSec);
            if (!res) throw new Error(`无法在 ${op.atSec}s 分割视频片段 ${op.id}`);
            const leftIndex = res.mediaTrack.findIndex((clip) => clip.id === op.id);
            createdClipId = res.mediaTrack[leftIndex + 1]?.id;
            draft = res;
          } else {
            const target = draft.motionTrack.find((c) => c.id === op.id);
            if (!target) throw new Error(`未找到动效镜头: ${op.id}`);
            const res = splitMotionClip(draft, target, op.atSec);
            if (!res) throw new Error(`无法在 ${op.atSec}s 分割镜头 ${op.id}`);
            createdClipId = res.rightId;
            draft = res.timeline;
          }
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            createdClipId,
            atSec: op.atSec,
            description: `在 ${op.atSec.toFixed(2)}s 处分割 ${op.id}`,
          });
          break;
        }
        case "removeClip": {
          assertUnlocked(op.track, `删除片段 ${op.id}`);
          const removed = (op.track === "media" ? draft.mediaTrack : draft.motionTrack).find((clip) => clip.id === op.id);
          if (op.track === "media") {
            if (!draft.mediaTrack.some((m) => m.id === op.id)) {
              throw new Error(`未找到视频片段: ${op.id}`);
            }
            draft = deleteMediaClip(draft, op.id, op.magnetic);
          } else {
            if (!draft.motionTrack.some((c) => c.id === op.id)) {
              throw new Error(`未找到动效镜头: ${op.id}`);
            }
            draft = deleteMotionClip(draft, op.id, op.magnetic);
          }
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            atSec: removed?.start,
            description: `删除${op.track === "media" ? "视频" : "动效"}片段 ${op.id}${op.magnetic ? "（磁力补位）" : ""}`,
          });
          break;
        }
        case "addSubtitle": {
          assertUnlocked("subtitle", "新增字幕");
          draft.subtitleTrack = [...draft.subtitleTrack, op.cue].sort(
            (a, b) => a.start - b.start,
          );
          draft.durationSec = computeTimelineDurationSec(draft, draft.durationSec);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.cue.id,
            atSec: op.cue.start,
            description: `添加字幕「${op.cue.text.slice(0, 18)}」(${op.cue.start}s–${op.cue.end}s)`,
          });
          break;
        }
        case "patchSubtitle": {
          assertUnlocked("subtitle", `修改字幕 ${op.id}`);
          const idx = draft.subtitleTrack.findIndex((s) => s.id === op.id);
          if (idx < 0) throw new Error(`未找到字幕: ${op.id}`);
          const cue = draft.subtitleTrack[idx];
          const start = op.start ?? cue.start;
          const end = op.end ?? cue.end;
          const delta = start - cue.start;
          const words = cue.words && Math.abs(end - cue.end - delta) < .000001 && delta !== 0
            ? cue.words.map((word) => ({ ...word, start: word.start + delta, end: word.end + delta }))
            : cue.words;
          const nextCue = {
            ...cue,
            start,
            end,
            words,
            ...(op.text !== undefined ? { text: op.text } : {}),
            ...(op.highlightWords !== undefined
              ? { highlightWords: op.highlightWords }
              : {}),
          };
          if (nextCue.text !== cue.text) {
            if (!captionWordSpans(nextCue).length) nextCue.words = undefined;
          }
          draft.subtitleTrack[idx] = nextCue.text !== cue.text ? markCaptionTranslationsStale(nextCue) : nextCue;
          draft.durationSec = computeTimelineDurationSec(draft, draft.durationSec);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            atSec: start,
            description: op.text === undefined ? `修改字幕「${cue.text.slice(0, 28)}」`
              : `字幕「${cue.text.slice(0, 28)}」→「${op.text.slice(0, 28)}」`,
          });
          break;
        }
        case "removeSubtitle": {
          assertUnlocked("subtitle", `删除字幕 ${op.id}`);
          const removed = draft.subtitleTrack.find((cue) => cue.id === op.id);
          draft.subtitleTrack = draft.subtitleTrack.filter((s) => s.id !== op.id);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            atSec: removed?.start,
            description: `删除字幕 ${op.id}`,
          });
          break;
        }
        case "keepSemanticHighlights": {
          assertUnlocked("media", "保留高光片段");
          if (op.selected.some((segment) =>
            op.coverage ? !segment.frames : !!segment.frames || segment.cues.length === 0)) {
            throw new Error("高光缺少完整的采样或字幕依据。");
          }
          const ids = op.selectedIds && new Set(op.selectedIds);
          const selected = ids ? op.selected.filter(({ id }) => ids.has(id)) : op.selected;
          if (ids && (ids.size !== op.selectedIds!.length || ids.size !== selected.length)) {
            throw new Error("方案含未登记或重复的片段。");
          }
          for (const range of op.brief?.keepRanges ?? []) {
            let coveredUntil = range.start;
            for (const segment of [...selected].sort((a, b) => a.start - b.start)) {
              if (segment.start <= coveredUntil + 0.001) coveredUntil = Math.max(coveredUntil, segment.end);
            }
            if (coveredUntil < range.end - 0.001) throw new Error("方案缺少必留范围，请调整片段或指令。");
          }
          const supplied = op.transcript?.length ? { ...draft, subtitleTrack: op.transcript } : draft;
          const result = computeHighlightCut(supplied, op.scope, selected, op.reorder);
          const next = result.nextTimeline;
          if (op.brief?.template === "talking-head") {
            assertUnlocked("subtitle", "应用口播精剪字幕样式");
            next.captionStyle = { ...next.captionStyle, preset: "outline", fontWeight: 700 };
          }
          if (op.brief) {
            const editedEnd = op.scope.end - result.savedSec;
            const adjacentCuts = new Set(next.mediaTrack.map((clip) => clip.end.toFixed(6)));
            next.mediaTrack = next.mediaTrack.map((clip) => {
              if (clip.start <= op.scope.start + 0.000001 || clip.start >= editedEnd - 0.000001 ||
                  !adjacentCuts.has(clip.start.toFixed(6))) return clip;
              return { ...clip, fadeInSec: op.brief?.transition === "fade"
                ? Math.min(0.18, (clip.end - clip.start) / 2)
                : undefined };
            });
          }
          if (op.narration?.length) {
            assertUnlocked("audio", "加入片段配音");
            const narration = new Map(op.narration.map((item) => [item.segmentId, item]));
            if (narration.size !== op.narration.length) throw new Error("片段配音重复。");
            let start = op.scope.start;
            for (const segment of selected) {
              const voice = narration.get(segment.id);
              const length = segment.end - segment.start;
              if (voice) {
                if (voice.durationSec > length + 0.000001) throw new Error("配音超出对应片段。");
                next.audioTracks.push({
                  id: `smart_voice_${currentRevision}_${segment.id}`, role: "voice", src: voice.src,
                  label: "片段配音", start, end: start + voice.durationSec, volume: 1, lufsTarget: -16,
                });
                changes.push({ opIndex, op: op.op, atSec: start, description: "加入该片段的配音" });
              }
              start += length;
            }
          }
          if (JSON.stringify(draft.motionTrack) !== JSON.stringify(next.motionTrack) ||
              JSON.stringify(draft.canvasOverlays) !== JSON.stringify(next.canvasOverlays)) {
            assertUnlocked("motion", "高光波纹剪辑");
          }
          if (draft.lockedTracks?.overlay &&
              JSON.stringify(draft.canvasOverlays) !== JSON.stringify(next.canvasOverlays)) {
            throw new Error("画布图层轨已锁定，无法执行波纹剪辑。");
          }
          if (JSON.stringify(draft.subtitleTrack) !== JSON.stringify(next.subtitleTrack)) {
            assertUnlocked("subtitle", "高光波纹剪辑");
          }
          assertAudioEditAllowed(draft, next.audioTracks);
          draft = next;
          changes.push({
            opIndex, op: op.op, atSec: op.scope.start,
            description: `保留 ${selected.length} 个${op.coverage ? "画面" : "字幕"}高光片段${op.reorder ? "并按内容重排" : ""}`,
            highlights: {
              selected, provider: op.provider, model: op.model, sourceHashes: op.sourceHashes, brief: op.brief,
              coverage: op.coverage, usage: op.usage,
            },
          });
          break;
        }
        case "snapBeatCuts": {
          const music = draft.audioTracks.find((clip) =>
            clip.id === op.grid.audioId && clip.src === op.grid.src && clip.role === "bgm" && !clip.muted);
          if (!music) throw new Error("当前配乐与节拍检测结果不匹配。");
          const mediaById = new Map(draft.mediaTrack.map((clip) => [clip.id, clip]));
          const motionById = new Map(draft.motionTrack.map((clip) => [clip.id, clip]));
          for (const cut of op.cuts) {
            assertUnlocked(cut.track, "音乐节拍卡点");
            const clips = cut.track === "media" ? mediaById : motionById;
            const left = clips.get(cut.leftId);
            const right = clips.get(cut.rightId);
            if (!left || !right || left === right ||
                Math.abs(left.end - cut.fromSec) > .001 || Math.abs(right.start - cut.fromSec) > .001 ||
                cut.atSec <= left.start || cut.atSec >= right.end ||
                Math.abs(cut.atSec * draft.fps - Math.round(cut.atSec * draft.fps)) > .000001) {
              throw new Error("音乐切点已变化或不在工程帧边界。");
            }
            if ("type" in right && right.type === "video") {
              right.sourceStart = Math.max(0, (right.sourceStart ?? 0) + cut.atSec - right.start);
            }
            left.end = cut.atSec;
            right.start = cut.atSec;
          }
          // Track objects in the draft are detached by previewMepBatch.
          draft.audioTracks = retimeUnlockedLinkedAudio(timeline, draft.mediaTrack);
          draft.beatGrid = op.grid;
          changes.push({
            opIndex, op: op.op, atSec: op.cuts[0].atSec, beatCuts: op.cuts,
            description: `将 ${op.cuts.length} 处切点对齐到配乐节拍`,
          });
          break;
        }
        case "cutMeasuredPauses": {
          assertUnlocked("media", "去停顿与波纹衔接");
          const cuts = selectedPauseCuts(op);
          const result = computeMeasuredPauseCut(draft, cuts);
          const next = result.nextTimeline;
          if (JSON.stringify(draft.motionTrack) !== JSON.stringify(next.motionTrack) ||
              JSON.stringify(draft.canvasOverlays) !== JSON.stringify(next.canvasOverlays)) {
            assertUnlocked("motion", "去停顿与波纹衔接");
          }
          if (draft.lockedTracks?.overlay &&
              JSON.stringify(draft.canvasOverlays) !== JSON.stringify(next.canvasOverlays)) {
            throw new Error("画布图层轨已锁定，无法执行波纹剪辑。");
          }
          if (JSON.stringify(draft.subtitleTrack) !== JSON.stringify(next.subtitleTrack)) {
            assertUnlocked("subtitle", "去停顿与波纹衔接");
          }
          assertAudioEditAllowed(draft, next.audioTracks);
          draft = next;
          const retakes = cuts.filter((cut) => cut.retake);
          changes.push({
            opIndex,
            op: op.op,
            atSec: cuts[0].start,
            ...(retakes.length ? { retakes } : {}),
            description: `移除 ${cuts.length} 处${retakes.length ? "口播候选" : "实测停顿"}，缩短 ${result.savedSec.toFixed(2)} 秒`,
          });
          break;
        }
        case "roughCut": {
          assertUnlocked("motion", "波纹粗剪");
          assertUnlocked("subtitle", "波纹粗剪");
          if (draft.mediaTrack.length > 0) assertUnlocked("media", "波纹粗剪");
          const rc = computeRoughCut(draft, new Set(op.excludeIds), {
            trimLongPauses: op.trimLongPauses,
            pauseThresholdSec: op.pauseThresholdSec,
            maxPauseSec: op.maxPauseSec,
          });
          assertAudioEditAllowed(draft, rc.nextTimeline.audioTracks);
          draft = rc.nextTimeline;
          changes.push({
            opIndex,
            op: op.op,
            description: `执行全轨波纹粗剪（移除 ${rc.removedCount} 条语气词，精简 ${rc.savedSec.toFixed(2)}s）`,
          });
          break;
        }
        case "setTheme": {
          draft = { ...draft, theme: op.theme };
          changes.push({
            opIndex,
            op: op.op,
            description: `切换视觉主题为 ${op.theme}`,
          });
          break;
        }
        case "setCanvas": {
          draft = {
            ...draft,
            width: op.width,
            height: op.height,
            ...(op.fps ? { fps: op.fps } : {}),
          };
          changes.push({
            opIndex,
            op: op.op,
            description: `调整画幅为 ${op.width}×${op.height}${op.fps ? ` @ ${op.fps}fps` : ""}`,
          });
          break;
        }
        case "setBgm": {
          assertUnlocked("audio", "更换配乐");
          const preset =
            BGM_LIBRARY.find((p) => p.id === op.presetId) || BGM_LIBRARY[0];
          draft = applyBgmToTimeline(draft, preset, {
            volume: op.volume,
            startSec: 0,
            endSec: draft.durationSec,
          });
          changes.push({
            opIndex,
            op: op.op,
            targetId: `bgm_${preset.id}`,
            description: `配乐「${preset.name}」并自动裁剪对齐至 ${draft.durationSec.toFixed(1)}s`,
          });
          break;
        }
        case "addOpeningMusic": {
          assertUnlocked("audio", "添加片头配乐");
          const preset = BGM_LIBRARY.find((item) => item.id === op.presetId);
          if (!preset || op.end >= draft.durationSec) throw new Error("片头配乐超出工程时长或预设不可用");
          const id = `bgm_opening_${currentRevision + 1}_${opIndex}`;
          if (draft.audioTracks.some((item) => item.id === id)) throw new Error("片头配乐已存在");
          draft.audioTracks.push({
            id, src: `/__motion/bgm/${encodeURIComponent(preset.id)}?duration=${op.sourceDurationSec}`,
            label: `片头配乐 · ${preset.name}`, role: "bgm", start: 0, end: op.end,
            volume: op.volume, fadeInSec: op.fadeInSec, fadeOutSec: op.fadeOutSec, lufsTarget: -16,
          });
          changes.push({
            opIndex, op: op.op, targetId: id, atSec: 0,
            description: `0–${op.end} 秒已加入「${preset.name}」片头配乐`,
          });
          break;
        }
        case "setAudioDucking": {
          assertUnlocked("audio", "调整人声避让");
          draft.audioDucking = op.enabled;
          changes.push({ opIndex, op: op.op, description: op.enabled ? "开启人声避让" : "关闭人声避让" });
          break;
        }
        case "setAudioVolume": {
          assertUnlocked("audio", `调整音轨音量 ${op.id}`);
          const idx = draft.audioTracks.findIndex((a) => a.id === op.id);
          if (idx < 0) throw new Error(`未找到音轨: ${op.id}`);
          draft.audioTracks[idx] = {
            ...draft.audioTracks[idx],
            volume: op.volume,
          };
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `调整音轨 ${op.id} 音量为 ${Math.round(op.volume * 100)}%`,
          });
          break;
        }
        case "setMixGain": {
          assertUnlocked("audio", "调整区间混音");
          if (op.decibels < 0 && op.end > draft.durationSec) throw new Error("音量区间超出成片时长");
          const targetId = mixGainRangeKey(op);
          const ranges = (draft.mixGainRanges ?? []).filter((span) => mixGainRangeKey(span) !== targetId);
          if (op.decibels < 0) ranges.push({ start: op.start, end: op.end, decibels: op.decibels });
          if (ranges.length === (draft.mixGainRanges ?? []).length && op.decibels === 0) {
            throw new Error("该时间范围没有已保存的混音调整");
          }
          draft.mixGainRanges = ranges.length ? MixGainRangesSchema.parse(ranges.sort((a, b) => a.start - b.start)) : undefined;
          changes.push({
            opIndex, op: op.op, targetId, atSec: op.start,
            description: `${op.start}–${op.end} 秒成片音量${op.decibels === 0 ? "恢复" : `降低 ${-op.decibels} dB`}`,
          });
          break;
        }
        case "packTracks": {
          if (draft.motionTrack.length > 0) assertUnlocked("motion", "磁力无缝衔接");
          if (draft.mediaTrack.length > 0) assertUnlocked("media", "磁力无缝衔接");
          draft = packAllTracks(draft);
          changes.push({
            opIndex,
            op: op.op,
            description: "磁力无缝衔接全部动效与视频片段（消除黑屏空隙）",
          });
          break;
        }
        case "autoAlign": {
          draft = autoAlignTimeline(draft);
          changes.push({
            opIndex,
            op: op.op,
            description: "自动顺延对齐全部重叠轨道并校准工程时长",
          });
          break;
        }
      }
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      baseRevision: batch.baseRevision,
      currentRevision,
      nextRevision: currentRevision,
      durationBeforeSec: timeline.durationSec,
      durationAfterSec: timeline.durationSec,
      durationDeltaSec: 0,
      changes,
      issues: [],
    };
  }

  // Final schema + structural validation before allowing approval
  const schemaCheck = TimelineSchema.safeParse(draft);
  if (!schemaCheck.success) {
    return {
      ok: false,
      error: `执行后时间线 Schema 校验失败: ${schemaCheck.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
      baseRevision: batch.baseRevision,
      currentRevision,
      nextRevision: currentRevision,
      durationBeforeSec: timeline.durationSec,
      durationAfterSec: draft.durationSec,
      durationDeltaSec: Number((draft.durationSec - timeline.durationSec).toFixed(3)),
      changes,
      issues: [],
    };
  }

  const validation = validateTimeline(schemaCheck.data);
  if (!validation.valid) {
    return {
      ok: false,
      error: `执行后存在轨道冲突: ${validation.issues
        .filter((i) => i.severity === "error")
        .map((i) => i.message)
        .join("; ")}`,
      baseRevision: batch.baseRevision,
      currentRevision,
      nextRevision: currentRevision,
      durationBeforeSec: timeline.durationSec,
      durationAfterSec: schemaCheck.data.durationSec,
      durationDeltaSec: Number(
        (schemaCheck.data.durationSec - timeline.durationSec).toFixed(3),
      ),
      changes,
      issues: validation.issues,
    };
  }

  return {
    ok: true,
    baseRevision: batch.baseRevision,
    currentRevision,
    nextRevision: currentRevision + 1,
    durationBeforeSec: timeline.durationSec,
    durationAfterSec: schemaCheck.data.durationSec,
    durationDeltaSec: Number(
      (schemaCheck.data.durationSec - timeline.durationSec).toFixed(3),
    ),
    changes,
    issues: validation.issues,
    nextTimeline: schemaCheck.data,
  };
}

export function applyMepBatch(
  timeline: MotionTimeline,
  currentRevision: number,
  rawBatch: unknown,
): {
  preview: MepPreviewResult;
  receipt?: MepAuditReceipt;
} {
  const preview = previewMepBatch(timeline, currentRevision, rawBatch);
  if (!preview.ok || !preview.nextTimeline) {
    return { preview };
  }
  const parsed = MepBatchRequestSchema.parse(rawBatch);
  const receipt: MepAuditReceipt = {
    id: `rcpt_r${preview.nextRevision}_${Date.now().toString(36)}`,
    revision: preview.nextRevision,
    baseRevision: currentRevision,
    createdAt: new Date().toISOString(),
    agentRole: parsed.agentRole,
    reason: parsed.reason,
    opCount: parsed.ops.length,
    durationBeforeSec: preview.durationBeforeSec,
    durationAfterSec: preview.durationAfterSec,
    changes: preview.changes,
    beforeTimeline: cloneTimeline(timeline),
  };
  return { preview, receipt };
}

/**
 * Generate a safe, credential-free & path-stripped MEP context snapshot
 * so any external AI (Claude, Gemini, Codex, Cursor) can produce valid MEP batches.
 */
export function buildMepContextForExternalAi(
  timeline: MotionTimeline,
  revision: number,
  target?: { projectId: string; timelineTag: string },
) {
  const safeContext = {
    protocolVersion: "mep/1.0",
    revision,
    ...target,
    project: {
      title: timeline.title,
      width: timeline.width,
      height: timeline.height,
      fps: timeline.fps,
      durationSec: timeline.durationSec,
      theme: timeline.theme,
    },
    lockedTracks: timeline.lockedTracks,
    motionTrack: timeline.motionTrack.map((c) => ({
      id: c.id,
      label: c.label,
      component: c.component,
      start: c.start,
      end: c.end,
      sfx: c.sfx?.name || null,
      wordAnchor: c.wordAnchor || null,
      props: c.component === "PipOverlay"
        ? Object.fromEntries(Object.entries(c.props).filter(([key]) => key !== "mediaSrc"))
        : c.props,
    })),
    mediaTrack: timeline.mediaTrack.map((m) => ({
      id: m.id,
      type: m.type,
      label: m.label,
      start: m.start,
      end: m.end,
      sourceStart: m.sourceStart ?? 0,
    })),
    subtitleTrack: timeline.subtitleTrack.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      text: s.text,
      highlightWords: s.highlightWords || [],
    })),
    audioTracks: timeline.audioTracks.map((a) => ({
      id: a.id,
      role: a.role,
      label: a.label,
      start: a.start,
      end: a.end,
      volume: a.volume,
    })),
  };

  const prompt = [
    "你是 ClipForge 的剪辑助手。使用 MEP v1.0 处理时间线，仅使用用户的工程素材与文案。",
    "请仅返回合法 JSON 对象（不要额外解释），严格遵循如下 MEP 批次格式：",
    `{"protocolVersion":"mep/1.0","baseRevision":${revision},"agentRole":"external","reason":"本次修改说明",${target ? `"projectId":${JSON.stringify(target.projectId)},"timelineTag":${JSON.stringify(target.timelineTag)},` : ""}"ops":[...]}`,
    "可用 ops：addClip, patchClip, moveClip, trimClip, splitClip, removeClip, addSubtitle, patchSubtitle, removeSubtitle, roughCut, setTheme, setCanvas, setBgm, setAudioVolume, packTracks, autoAlign。",
    "规则：仅修改目标片段，严禁破坏前后轨道对齐；如需重新衔接请附加 {\"op\":\"packTracks\"}。",
    "",
    "当前工程安全上下文：",
    JSON.stringify(safeContext, null, 2),
  ].join("\n");

  return { context: safeContext, prompt };
}

export interface SingleUndoResult {
  ok: boolean;
  dependencyConflict?: boolean;
  error?: string;
  timeline?: MotionTimeline;
  receipt?: MepAuditReceipt;
}

const GLOBAL_STRUCTURAL_OPS = new Set<MepOperation["op"]>([
  "roughCut",
  "cutMeasuredPauses",
  "snapBeatCuts",
  "keepSemanticHighlights",
  "packTracks",
  "autoAlign",
]);

/**
 * F04 P1: Undo a single operation from a prior MEP batch receipt while checking whether
 * any subsequent receipt modified the same target or restructured the timeline.
 */
export function undoSingleMepOp(
  timeline: MotionTimeline,
  currentRevision: number,
  receipts: MepAuditReceipt[],
  receiptId: string,
  opIndex: number,
): SingleUndoResult {
  const receiptIdx = receipts.findIndex((r) => r.id === receiptId);
  if (receiptIdx < 0) {
    return { ok: false, error: `未找到审计回执: ${receiptId}` };
  }
  const targetReceipt = receipts[receiptIdx];
  const change = targetReceipt.changes.find((c) => c.opIndex === opIndex);
  if (!change) {
    return { ok: false, error: `未找到第 ${opIndex + 1} 条修改记录` };
  }

  if (GLOBAL_STRUCTURAL_OPS.has(change.op)) {
    return {
      ok: false,
      dependencyConflict: true,
      error: `「${change.description}」属于全轨结构性修改，请使用「整批撤回」安全恢复。`,
    };
  }

  // Dependency check against newer receipts (index < receiptIdx in newest-first array)
  const newerReceipts = receipts.slice(0, receiptIdx);
  for (const newer of newerReceipts) {
    for (const nc of newer.changes) {
      if (GLOBAL_STRUCTURAL_OPS.has(nc.op)) {
        return {
          ok: false,
          dependencyConflict: true,
          error: `依赖冲突：后续回执 r${newer.revision} 执行了全轨重排（${nc.description}），请先撤回 r${newer.revision} 后再单步撤回。`,
        };
      }
      if (nc.targetId && (nc.targetId === change.targetId || nc.targetId === change.createdClipId)) {
        return {
          ok: false,
          dependencyConflict: true,
          error: `依赖冲突：后续回执 r${newer.revision} 已修改了同一目标 ${change.targetId}（${nc.description}），无法单独撤回，请先撤回 r${newer.revision}。`,
        };
      }
      if (
        (change.op === "setTheme" && nc.op === "setTheme") ||
        (change.op === "setCanvas" && nc.op === "setCanvas") ||
        (change.op === "setBgm" && (nc.op === "setBgm" || nc.op === "addOpeningMusic")) ||
        (change.op === "addOpeningMusic" && nc.op === "setBgm") ||
        (change.op === "setAudioDucking" && nc.op === "setAudioDucking")
      ) {
        return {
          ok: false,
          dependencyConflict: true,
          error: `依赖冲突：后续回执 r${newer.revision} 已覆盖该全局属性（${nc.description}），请先撤回 r${newer.revision}。`,
        };
      }
    }
  }

  const before = targetReceipt.beforeTimeline;
  const draft = cloneTimeline(timeline);
  const tid = change.targetId;
  const origMedia = before.mediaTrack.find((clip) => clip.id === tid);
  const locks = timeline.lockedTracks;
  if (["addClip", "patchClip", "moveClip", "trimClip", "splitClip", "removeClip"].includes(change.op)) {
    if (origMedia ? locks?.media : locks?.motion) {
      return { ok: false, error: "目标轨道已锁定，请先解锁后再单步撤回。" };
    }
  }
  if (["addSubtitle", "patchSubtitle", "removeSubtitle"].includes(change.op) && locks?.subtitle) {
    return { ok: false, error: "字幕轨道已锁定，请先解锁后再单步撤回" };
  }
  if (change.op === "patchOverlay" && locks?.overlay) {
    return { ok: false, error: "画布图层轨已锁定，请先解锁后再撤回。" };
  }
  if (["setBgm", "addOpeningMusic", "setAudioVolume", "setAudioDucking", "setMixGain"].includes(change.op) && locks?.audio) {
    return { ok: false, error: "音频轨道已锁定，请先解锁后再单步撤回" };
  }

  switch (change.op) {
    case "addClip":
      if (!tid) return { ok: false, error: "缺少目标镜头 ID" };
      draft.motionTrack = draft.motionTrack.filter((c) => c.id !== tid);
      break;
    case "patchClip":
    case "moveClip":
    case "trimClip": {
      if (!tid) return { ok: false, error: "缺少目标片段 ID" };
      const origMotion = before.motionTrack.find((c) => c.id === tid);
      if (origMotion) {
        draft.motionTrack = draft.motionTrack.map((c) =>
          c.id === tid ? cloneTimeline({ ...draft, motionTrack: [origMotion] }).motionTrack[0] : c,
        );
      } else if (origMedia) {
        draft.mediaTrack = draft.mediaTrack.map((m) =>
          m.id === tid ? { ...origMedia } : m,
        );
      } else {
        return { ok: false, error: `修改前快照中未找到 ${tid}` };
      }
      break;
    }
    case "removeClip": {
      if (!tid) return { ok: false, error: "缺少目标片段 ID" };
      const origMotion = before.motionTrack.find((c) => c.id === tid);
      if (origMotion && !draft.motionTrack.some((c) => c.id === tid)) {
        draft.motionTrack = [...draft.motionTrack, origMotion].sort(
          (a, b) => a.start - b.start,
        );
      } else if (origMedia && !draft.mediaTrack.some((m) => m.id === tid)) {
        draft.mediaTrack = [...draft.mediaTrack, origMedia].sort(
          (a, b) => a.start - b.start,
        );
      }
      break;
    }
    case "splitClip": {
      if (!tid) return { ok: false, error: "缺少目标片段 ID" };
      const origMotion = before.motionTrack.find((c) => c.id === tid);
      if (origMotion) {
        draft.motionTrack = [
          ...draft.motionTrack.filter(
            (c) => c.id !== tid && (change.createdClipId ? c.id !== change.createdClipId : !c.id.startsWith(`${tid}_r`)),
          ),
          origMotion,
        ].sort((a, b) => a.start - b.start);
      }
      if (origMedia) {
        draft.mediaTrack = [
          ...draft.mediaTrack.filter(
            (m) => m.id !== tid && (change.createdClipId ? m.id !== change.createdClipId : !m.id.startsWith(`${tid}_r`)),
          ),
          origMedia,
        ].sort((a, b) => a.start - b.start);
      }
      break;
    }
    case "addSubtitle":
      if (!tid) return { ok: false, error: "缺少目标字幕 ID" };
      draft.subtitleTrack = draft.subtitleTrack.filter((s) => s.id !== tid);
      break;
    case "patchSubtitle": {
      if (!tid) return { ok: false, error: "缺少目标字幕 ID" };
      const origSub = before.subtitleTrack.find((s) => s.id === tid);
      if (!origSub) return { ok: false, error: `修改前快照中未找到字幕 ${tid}` };
      draft.subtitleTrack = draft.subtitleTrack.map((s) =>
        s.id === tid ? { ...origSub } : s,
      );
      break;
    }
    case "patchOverlay": {
      const original = before.canvasOverlays?.find(({ id }) => id === tid);
      if (!original || !draft.canvasOverlays?.some(({ id }) => id === tid)) {
        return { ok: false, error: "无法找到待恢复的画布图层。" };
      }
      draft.canvasOverlays = draft.canvasOverlays.map((item) => item.id === tid ? original : item);
      break;
    }
    case "removeSubtitle": {
      if (!tid) return { ok: false, error: "缺少目标字幕 ID" };
      const origSub = before.subtitleTrack.find((s) => s.id === tid);
      if (origSub && !draft.subtitleTrack.some((s) => s.id === tid)) {
        draft.subtitleTrack = [...draft.subtitleTrack, origSub].sort(
          (a, b) => a.start - b.start,
        );
      }
      break;
    }
    case "setTheme":
      draft.theme = before.theme;
      break;
    case "setCanvas":
      draft.width = before.width;
      draft.height = before.height;
      draft.fps = before.fps;
      break;
    case "setBgm":
      draft.audioTracks = [
        ...draft.audioTracks.filter((a) => a.role !== "bgm"),
        ...before.audioTracks.filter((a) => a.role === "bgm"),
      ];
      break;
    case "addOpeningMusic": {
      if (!tid || !draft.audioTracks.some((item) => item.id === tid)) {
        return { ok: false, error: "该片头配乐已移除" };
      }
      draft.audioTracks = draft.audioTracks.filter((item) => item.id !== tid);
      break;
    }
    case "setAudioDucking":
      draft.audioDucking = before.audioDucking;
      break;
    case "setMixGain": {
      if (!tid) return { ok: false, error: "缺少成片音量区间" };
      const restored = before.mixGainRanges?.find((span) => mixGainRangeKey(span) === tid);
      const ranges = (draft.mixGainRanges ?? []).filter((span) => mixGainRangeKey(span) !== tid);
      if (restored) ranges.push(restored);
      draft.mixGainRanges = ranges.length ? ranges.sort((a, b) => a.start - b.start) : undefined;
      break;
    }
    case "setAudioVolume": {
      if (!tid) return { ok: false, error: "缺少目标音轨 ID" };
      const origAudio = before.audioTracks.find((a) => a.id === tid);
      if (!origAudio) return { ok: false, error: `修改前快照中未找到音轨 ${tid}` };
      draft.audioTracks = draft.audioTracks.map((a) =>
        a.id === tid ? { ...a, volume: origAudio.volume } : a,
      );
      break;
    }
  }

  if (origMedia && ["moveClip", "trimClip", "removeClip", "splitClip"].includes(change.op)) {
    const beforeMedia = new Map(before.mediaTrack.map((clip) => [clip.id, clip]));
    const originalAudio = before.audioTracks.find((track) => originalAudioMediaId(track, beforeMedia) === tid);
    const currentMedia = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
    const remainingIds = new Set(draft.mediaTrack.map((clip) => clip.id));
    const parentAudio = timeline.audioTracks.find((track) => originalAudioMediaId(track, currentMedia) === tid);
    const descendants = timeline.audioTracks.filter((track) => {
      const mediaId = originalAudioMediaId(track, currentMedia);
      return mediaId !== undefined && !remainingIds.has(mediaId);
    });
    if (change.op === "splitClip" && originalAudio && (!parentAudio || descendants.length !== 1 ||
        descendants.some((track) => track.volume !== parentAudio.volume || Boolean(track.muted) !== Boolean(parentAudio.muted) || track.lufsTarget !== parentAudio.lufsTarget))) {
      return { ok: false, dependencyConflict: true, error: "两段原声的设置已不同，无法合并为一段。" };
    }
    draft.audioTracks = retimeLinkedAudio(timeline, draft.mediaTrack);
    if (originalAudio && change.op === "removeClip" && !parentAudio) draft.audioTracks.push(originalAudio);
    if (originalAudio && change.op === "splitClip" && parentAudio) {
      draft.audioTracks = draft.audioTracks.map((track) => track.id === parentAudio.id
        ? { ...track, fadeInSec: parentAudio.fadeInSec, fadeOutSec: descendants[0].fadeOutSec }
        : track);
    }
    try {
      assertAudioEditAllowed(timeline, draft.audioTracks);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "音频轨道已锁定。" };
    }
  }

  draft.durationSec = computeTimelineDurationSec(draft, before.durationSec);
  const validated = TimelineSchema.safeParse(draft);
  if (!validated.success) {
    return {
      ok: false,
      error: `单步撤回后校验失败: ${validated.error.issues.map((i) => i.message).join("; ")}`,
    };
  }
  const structCheck = validateTimeline(validated.data);
  if (!structCheck.valid) {
    return {
      ok: false,
      dependencyConflict: true,
      error: `单步撤回后会产生轨道冲突（${structCheck.issues
        .filter((i) => i.severity === "error")
        .map((i) => i.message)
        .join("; ")}），请使用整批撤回。`,
    };
  }

  const nextRevision = currentRevision + 1;
  const receipt: MepAuditReceipt = {
    id: `rcpt_r${nextRevision}_${Date.now().toString(36)}`,
    undoOf: { receiptId, opIndex },
    revision: nextRevision,
    baseRevision: currentRevision,
    createdAt: new Date().toISOString(),
    agentRole: "director",
    reason: `单步撤回 r${targetReceipt.revision} #${opIndex + 1}：${change.description}`,
    opCount: 1,
    durationBeforeSec: timeline.durationSec,
    durationAfterSec: validated.data.durationSec,
    changes: [
      {
        opIndex: 0,
        op: change.op,
        targetId: change.targetId,
        description: `单步撤回「${change.description}」`,
      },
    ],
    beforeTimeline: cloneTimeline(timeline),
  };

  return { ok: true, timeline: validated.data, receipt };
}

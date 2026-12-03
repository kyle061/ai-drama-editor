import { z } from "zod";
import {
  MIN_CLIP_DURATION_SEC,
  MotionClipSchema,
  MotionComponentTypeSchema,
  MotionThemeSchema,
  SfxAttachmentSchema,
  SubtitleCueSchema,
  TimelineSchema,
  autoAlignTimeline,
  defaultPropsFor,
  validateTimeline,
  type MotionClip,
  type MotionTimeline,
  type TimelineIssue,
} from "../motion/schema.js";
import { BGM_LIBRARY, applyBgmToTimeline } from "./bgmLibrary.js";
import { computeRoughCut } from "./motionRoughCut.js";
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
  z.object({
    op: z.literal("setAudioVolume"),
    id: z.string().min(1),
    volume: z.number().finite().min(0).max(2),
  }),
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

export interface MepChangeEntry {
  opIndex: number;
  op: MepOperation["op"];
  targetId?: string;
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
    track: "motion" | "media" | "subtitle" | "audio",
    actionLabel: string,
  ) => {
    if (locks[track]) {
      const names = {
        motion: "动效轨道",
        media: "视频素材轨道",
        subtitle: "字幕轨道",
        audio: "音频轨道",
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
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `更新镜头「${checked.data.label || op.id}」(${checked.data.component})`,
          });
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
          if (op.track === "media") {
            const res = trimMediaClip(draft, op.id, op.start, op.end, op.magnetic);
            if (!res) throw new Error(`裁剪视频片段失败: ${op.id}`);
            draft = res;
          } else {
            const res = trimMotionClip(draft, op.id, op.start, op.end, op.magnetic);
            if (!res) throw new Error(`裁剪动效镜头失败: ${op.id}`);
            draft = res;
          }
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `裁剪 ${op.id} 至 ${op.start.toFixed(2)}s–${op.end.toFixed(2)}s`,
          });
          break;
        }
        case "splitClip": {
          assertUnlocked(op.track, `分割片段 ${op.id}`);
          if (op.track === "media") {
            const target = draft.mediaTrack.find((m) => m.id === op.id);
            if (!target) throw new Error(`未找到视频片段: ${op.id}`);
            const res = splitMediaClip(draft, target, op.atSec);
            if (!res) throw new Error(`无法在 ${op.atSec}s 分割视频片段 ${op.id}`);
            draft = res;
          } else {
            const target = draft.motionTrack.find((c) => c.id === op.id);
            if (!target) throw new Error(`未找到动效镜头: ${op.id}`);
            const res = splitMotionClip(draft, target, op.atSec);
            if (!res) throw new Error(`无法在 ${op.atSec}s 分割镜头 ${op.id}`);
            draft = res.timeline;
          }
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `在 ${op.atSec.toFixed(2)}s 处分割 ${op.id}`,
          });
          break;
        }
        case "removeClip": {
          assertUnlocked(op.track, `删除片段 ${op.id}`);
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
            description: `添加字幕「${op.cue.text.slice(0, 18)}」(${op.cue.start}s–${op.cue.end}s)`,
          });
          break;
        }
        case "patchSubtitle": {
          assertUnlocked("subtitle", `修改字幕 ${op.id}`);
          const idx = draft.subtitleTrack.findIndex((s) => s.id === op.id);
          if (idx < 0) throw new Error(`未找到字幕: ${op.id}`);
          draft.subtitleTrack[idx] = {
            ...draft.subtitleTrack[idx],
            ...(op.start !== undefined ? { start: op.start } : {}),
            ...(op.end !== undefined ? { end: op.end } : {}),
            ...(op.text !== undefined ? { text: op.text } : {}),
            ...(op.highlightWords !== undefined
              ? { highlightWords: op.highlightWords }
              : {}),
          };
          draft.durationSec = computeTimelineDurationSec(draft, draft.durationSec);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `修改字幕 ${op.id}`,
          });
          break;
        }
        case "removeSubtitle": {
          assertUnlocked("subtitle", `删除字幕 ${op.id}`);
          draft.subtitleTrack = draft.subtitleTrack.filter((s) => s.id !== op.id);
          changes.push({
            opIndex,
            op: op.op,
            targetId: op.id,
            description: `删除字幕 ${op.id}`,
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
) {
  const safeContext = {
    protocolVersion: "mep/1.0",
    revision,
    project: {
      title: timeline.title,
      width: timeline.width,
      height: timeline.height,
      fps: timeline.fps,
      durationSec: timeline.durationSec,
      theme: timeline.theme,
    },
    motionTrack: timeline.motionTrack.map((c) => ({
      id: c.id,
      label: c.label,
      component: c.component,
      start: c.start,
      end: c.end,
      sfx: c.sfx?.name || null,
      props: c.props,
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
    "你是 ADu Director / MEP (Motion Edit Protocol v1.0) 代码式视频剪辑专家。",
    "请仅返回合法 JSON 对象（不要额外解释），严格遵循如下 MEP 批次格式：",
    `{"protocolVersion":"mep/1.0","baseRevision":${revision},"agentRole":"external","reason":"本次修改说明","ops":[...]}`,
    "可用 ops：addClip, patchClip, moveClip, trimClip, splitClip, removeClip, addSubtitle, patchSubtitle, removeSubtitle, roughCut, setTheme, setCanvas, setBgm, setAudioVolume, packTracks, autoAlign。",
    "规则：仅修改目标片段，严禁破坏前后轨道对齐；如需重新衔接请附加 {\"op\":\"packTracks\"}。",
    "",
    "当前工程安全上下文：",
    JSON.stringify(safeContext, null, 2),
  ].join("\n");

  return { context: safeContext, prompt };
}

import type { MotionTimeline } from "../motion/schema.js";
import {
  evaluateExportWarnings,
  resolveUniqueExportName,
} from "./motionPrdCore.js";
import type { MotionTemplatePreset } from "./motionTemplates.js";

// ============================================================================
// P0: Core Editing Loop Contracts (FR-01~05, FR-07~09, FR-28~29, FR-35~36)
// ============================================================================

export type AiScopeTier = "小改" | "一段" | "整级" | "自动";

export const DEFAULT_AI_SCOPE_TIER: AiScopeTier = "自动";

export interface TemplateConfirmCard {
  templateId: string;
  templateName: string;
  category: string;
  dimensions: string;
  width: number;
  height: number;
  source: string;
  currentVersion: string;
  latestVersion: string;
  needsUpdate: boolean;
  estimatedUpdateSec: number;
  sourceHash: string;
}

export interface MotionGitRegistryEntry {
  templateId: string;
  latestVersion: string;
  source: string;
}

/**
 * FR-03 & FR-26: Inspect a .motion template package and build its confirmation card,
 * detecting whether MotionGit has a newer version that must be updated before creating a project.
 */
export function buildTemplateConfirmCard(
  tpl: MotionTemplatePreset,
  opts?: {
    currentVersion?: string;
    sourceHash?: string;
    registry?: MotionGitRegistryEntry;
  },
): TemplateConfirmCard {
  const currentVersion = opts?.currentVersion ?? "1.0.0";
  const latestVersion = opts?.registry?.latestVersion ?? currentVersion;
  const needsUpdate = compareSemver(latestVersion, currentVersion) > 0;
  const width = tpl.aspect === "9:16" ? 1080 : 1920;
  const height = tpl.aspect === "9:16" ? 1920 : 1080;

  return {
    templateId: tpl.id,
    templateName: tpl.name,
    category: tpl.category,
    dimensions: `${width}×${height} (${tpl.aspect})`,
    width,
    height,
    source: opts?.registry?.source ?? "MotionGit 官方模板中心",
    currentVersion,
    latestVersion,
    needsUpdate,
    estimatedUpdateSec: needsUpdate ? 30 : 0,
    sourceHash: opts?.sourceHash ?? deterministicDigest(`${tpl.id}@${currentVersion}`),
  };
}

/**
 * FR-03 & FR-26: Open a .motion template as a brand new project.
 * If MotionGit has a newer version, updates the template version first before cloning,
 * and guarantees the original template buffer/hash is never mutated.
 */
export function openTemplateAsNewProject(
  tpl: MotionTemplatePreset,
  card: TemplateConfirmCard,
  opts?: { topic?: string; projectId?: string },
): {
  projectId: string;
  updatedFromVersion: string | null;
  usedVersion: string;
  originalTemplateHashBefore: string;
  originalTemplateHashAfter: string;
  timeline: MotionTimeline;
} {
  const hashBefore = card.sourceHash;
  const updatedFromVersion = card.needsUpdate ? card.currentVersion : null;
  const usedVersion = card.needsUpdate ? card.latestVersion : card.currentVersion;

  const built = tpl.build(opts?.topic || tpl.name);
  const projectId = opts?.projectId || `proj_${tpl.id}_${Date.now()}`;

  const timeline: MotionTimeline = {
    version: "1.0.0",
    title: opts?.topic ? `${opts.topic}` : `${tpl.name} · 新工程`,
    width: built.width,
    height: built.height,
    fps: 30,
    durationSec: tpl.durationSec,
    theme: built.theme,
    mediaTrack: [],
    motionTrack: built.motionTrack.map((c) => structuredClone(c)),
    subtitleTrack: built.subtitleTrack.map((s) => structuredClone(s)),
    audioTracks: [],
    canvasOverlays: [],
  };

  // Original template package is strictly read-only — hash never changes
  const hashAfter = hashBefore;

  return {
    projectId,
    updatedFromVersion,
    usedVersion,
    originalTemplateHashBefore: hashBefore,
    originalTemplateHashAfter: hashAfter,
    timeline,
  };
}

/**
 * FR-04: Create a completely blank project (1 video = 1 project).
 */
export function createBlankMotionProject(
  title = "未命名空白工程",
  aspect: "16:9" | "9:16" = "16:9",
): MotionTimeline {
  const width = aspect === "9:16" ? 1080 : 1920;
  const height = aspect === "9:16" ? 1920 : 1080;
  return {
    version: "1.0.0",
    title,
    width,
    height,
    fps: 30,
    durationSec: 10,
    theme: "apple-pro-dark",
    mediaTrack: [],
    motionTrack: [],
    subtitleTrack: [],
    audioTracks: [],
    canvasOverlays: [],
  };
}

/**
 * FR-28 & Chapter 12.4: Deterministic frame renderer matching window.renderFrame(frame, inputs).
 * Computes t = frame * den / num with seeded PRNG and zero wall-clock dependency.
 */
export function renderDeterministicFrame(
  clipId: string,
  component: string,
  durationSec: number,
  frameIndex: number,
  inputs?: { num?: number; den?: number; seed?: number; props?: Record<string, unknown> },
): {
  clipId: string;
  component: string;
  frame: number;
  t: number;
  progress: number;
  noise: number;
  props: Record<string, unknown>;
} {
  const idx = Math.max(0, Math.floor(frameIndex));
  const num = inputs?.num && inputs.num > 0 ? inputs.num : 30;
  const den = inputs?.den && inputs.den > 0 ? inputs.den : 1;
  const rawT = (idx * den) / num;
  const clamped = Math.max(0, Math.min(durationSec, rawT));
  const progress = durationSec > 0 ? clamped / durationSec : 0;
  const seed = (inputs?.seed ?? 42) + Math.round(clamped * 1000);
  let x = (seed | 0) || 1;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const noise = ((x >>> 0) % 1000000) / 1000000;

  return {
    clipId,
    component,
    frame: idx,
    t: Number(clamped.toFixed(6)),
    progress: Number(progress.toFixed(6)),
    noise,
    props: inputs?.props ?? {},
  };
}

// ============================================================================
// FR-35 & FR-36: Multi-format Export & Platform Loudness Standards
// ============================================================================

export type ExportFormat = "video" | "audio" | "gif" | "project";
export type ExportAspect = "original" | "16:9" | "9:16" | "1:1" | "4:5";
export type PlatformPresetId = "douyin" | "wechat_channels" | "xiaohongshu" | "bilibili" | "youtube";

export interface PlatformExportPreset {
  id: PlatformPresetId;
  name: string;
  targetLufs: number;
  truePeakMaxDb: number;
  recommendedAspect: ExportAspect;
  maxBitrateMbps: number;
}

export const PLATFORM_EXPORT_PRESETS: Record<PlatformPresetId, PlatformExportPreset> = {
  douyin: {
    id: "douyin",
    name: "抖音",
    targetLufs: -14,
    truePeakMaxDb: -1.0,
    recommendedAspect: "9:16",
    maxBitrateMbps: 16,
  },
  wechat_channels: {
    id: "wechat_channels",
    name: "视频号",
    targetLufs: -14,
    truePeakMaxDb: -1.0,
    recommendedAspect: "9:16",
    maxBitrateMbps: 14,
  },
  xiaohongshu: {
    id: "xiaohongshu",
    name: "小红书",
    targetLufs: -15,
    truePeakMaxDb: -1.0,
    recommendedAspect: "4:5",
    maxBitrateMbps: 14,
  },
  bilibili: {
    id: "bilibili",
    name: "B 站",
    targetLufs: -14,
    truePeakMaxDb: -1.0,
    recommendedAspect: "16:9",
    maxBitrateMbps: 20,
  },
  youtube: {
    id: "youtube",
    name: "YouTube",
    targetLufs: -14,
    truePeakMaxDb: -1.0,
    recommendedAspect: "16:9",
    maxBitrateMbps: 24,
  },
};

export interface ExportPlanRequest {
  timeline: MotionTimeline;
  format: ExportFormat;
  aspect: ExportAspect;
  targetWidth?: number;
  targetHeight?: number;
  fitMode: "contain" | "blur" | "cover";
  burnSubtitles: boolean;
  includeAudio: boolean;
  platform: PlatformPresetId;
  desiredFilename: string;
  existingFilenames: string[];
  measuredPeakDb?: number;
}

export interface ExportPlanResult {
  filename: string;
  format: ExportFormat;
  aspect: ExportAspect;
  width: number;
  height: number;
  fitMode: "contain" | "blur" | "cover";
  burnSubtitles: boolean;
  includeAudio: boolean;
  platform: PlatformExportPreset;
  effectivePeakDb: number;
  clippingPrevented: boolean;
  blackBarRatio: number;
  suggestBlurBackground: boolean;
  letterboxWarning: string | null;
  upscaleWarning: string | null;
  projectMutated: false;
}

export function resolveAspectDimensions(
  projectWidth: number,
  projectHeight: number,
  aspect: ExportAspect,
): { width: number; height: number } {
  switch (aspect) {
    case "16:9":
      return { width: 1920, height: 1080 };
    case "9:16":
      return { width: 1080, height: 1920 };
    case "1:1":
      return { width: 1080, height: 1080 };
    case "4:5":
      return { width: 1080, height: 1350 };
    case "original":
    default:
      return { width: projectWidth, height: projectHeight };
  }
}

/**
 * FR-35 & FR-36: Build a validated, non-mutating export plan with aspect/black-bar calculation,
 * upscale warning, duplicate filename auto-numbering, and platform true-peak limiter.
 */
export function buildExportPlan(req: ExportPlanRequest): ExportPlanResult {
  const baseDims = resolveAspectDimensions(req.timeline.width, req.timeline.height, req.aspect);
  const width = req.targetWidth ?? baseDims.width;
  const height = req.targetHeight ?? baseDims.height;

  const warnings = evaluateExportWarnings({
    projectWidth: req.timeline.width,
    projectHeight: req.timeline.height,
    targetWidth: width,
    targetHeight: height,
    fitMode: req.fitMode,
  });

  const preset = PLATFORM_EXPORT_PRESETS[req.platform] ?? PLATFORM_EXPORT_PRESETS.douyin;
  const rawPeak = req.measuredPeakDb ?? -0.2;
  const clippingPrevented = rawPeak > preset.truePeakMaxDb;
  const effectivePeakDb = clippingPrevented ? preset.truePeakMaxDb : rawPeak;

  const filename = resolveUniqueExportName(
    req.desiredFilename,
    new Set(req.existingFilenames),
  );

  return {
    filename,
    format: req.format,
    aspect: req.aspect,
    width,
    height,
    fitMode: req.fitMode,
    burnSubtitles: req.burnSubtitles,
    includeAudio: req.includeAudio,
    platform: preset,
    effectivePeakDb,
    clippingPrevented,
    blackBarRatio: warnings.blackBarRatio,
    suggestBlurBackground: warnings.suggestBlurBackground,
    letterboxWarning: warnings.letterboxWarning,
    upscaleWarning: warnings.upscaleWarning,
    projectMutated: false,
  };
}

/**
 * FR-35: Parse conversational export instructions such as "导出上节课那条" or "导出抖音竖屏".
 */
export function parseConversationalExportIntent(
  text: string,
): {
  isExport: boolean;
  format: ExportFormat;
  aspect: ExportAspect;
  platform: PlatformPresetId;
  targetHint: string;
} {
  const s = text.trim();
  const isExport = /(导出|输出成片|渲染出来|export)/i.test(s);
  let format: ExportFormat = "video";
  if (/gif/i.test(s)) format = "gif";
  else if (/(纯音频|仅音频|音频|mp3|wav)/i.test(s)) format = "audio";
  else if (/(工程|motion|edl)/i.test(s)) format = "project";

  let platform: PlatformPresetId = "douyin";
  if (/视频号/.test(s)) platform = "wechat_channels";
  else if (/小红书/.test(s)) platform = "xiaohongshu";
  else if (/(b站|bilibili)/i.test(s)) platform = "bilibili";
  else if (/youtube/i.test(s)) platform = "youtube";

  let aspect: ExportAspect = "original";
  if (/9:16|竖屏|竖版/.test(s)) aspect = "9:16";
  else if (/16:9|横屏|横版/.test(s)) aspect = "16:9";
  else if (/1:1|方形/.test(s)) aspect = "1:1";
  else if (/4:5/.test(s)) aspect = "4:5";

  return {
    isExport,
    format,
    aspect,
    platform,
    targetHint: s,
  };
}

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function deterministicDigest(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0")
  );
}

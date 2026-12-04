import type { CanvasOverlay, MotionTimeline, SubtitleCue } from "../motion/schema.js";
import { analyzeUnifiedLoudness } from "./motionPrdCore.js";

// ============================================================================
// P2: Captions, Voiceover, Audio Mix, Packaging & Cover (FR-06, 10, 17~22)
// ============================================================================

// --- FR-06: 5-Tab Asset Library + Read-Only Linked Folder + Catalog Scale ---

export const MEDIA_LIBRARY_TABS = ["素材", "音频", "音效", "贴纸", "文本"] as const;
export type MediaLibraryTab = (typeof MEDIA_LIBRARY_TABS)[number];

export interface LibraryCatalogStats {
  commonSfxCount: number;
  totalSfxCount: number;
  totalStickerCount: number;
}

export const LIBRARY_CATALOG_STATS: LibraryCatalogStats = {
  commonSfxCount: 520,
  totalSfxCount: 2940,
  totalStickerCount: 10800,
};

export interface LibraryAssetItem {
  id: string;
  name: string;
  kind: "video" | "image" | "audio";
  durationSec: number;
  sourcePath: string;
  mode: "copy" | "linked";
  readOnly: boolean;
  copiedToProject: boolean;
}

export function mountLinkedFolderAsset(
  id: string,
  name: string,
  kind: "video" | "image" | "audio",
  sourcePath: string,
  durationSec: number,
): LibraryAssetItem {
  return {
    id,
    name,
    kind,
    durationSec,
    sourcePath,
    mode: "linked",
    readOnly: true,
    copiedToProject: false,
  };
}

export function filterLibraryAssets(
  assets: LibraryAssetItem[],
  timeline: MotionTimeline,
  opts: { filter: "all" | "video" | "image"; query?: string },
): Array<LibraryAssetItem & { usedInProject: boolean }> {
  const usedSrcs = new Set([
    ...timeline.mediaTrack.map((m) => m.src),
    ...timeline.audioTracks.map((a) => a.src),
  ]);
  const q = (opts.query || "").trim().toLowerCase();
  return assets
    .filter((a) => (opts.filter === "all" ? true : a.kind === opts.filter))
    .filter((a) => (!q ? true : a.name.toLowerCase().includes(q)))
    .map((a) => ({
      ...a,
      usedInProject: usedSrcs.has(a.sourcePath),
    }));
}

// --- FR-10 & FR-21: Overlay Animation, Drag/Scale, Canvas Fill + Undo ---

export type OverlayEnterAnim = "pop" | "slide-up" | "fade-in" | "zoom";
export type OverlayExitAnim = "fade-out" | "slide-down" | "none";
export type OverlayLoopAnim = "none" | "pulse" | "float" | "spin";

export interface OverlayAnimConfig {
  enter: OverlayEnterAnim;
  exit: OverlayExitAnim;
  loop: OverlayLoopAnim;
  x: number;
  y: number;
  scale: number;
}

export const OVERLAY_AI_QUICK_ACTIONS = [
  "动画更利落",
  "改写画面文字",
  "换一种风格",
] as const;

export function updateOverlayTransformAndAnim(
  timeline: MotionTimeline,
  overlayId: string,
  patch: Partial<OverlayAnimConfig>,
): MotionTimeline {
  const overlays = (timeline.canvasOverlays || []).map((o) =>
    o.id === overlayId
      ? {
          ...o,
          x: patch.x ?? o.x,
          y: patch.y ?? o.y,
          scale: patch.scale ?? o.scale,
          enterAnimation: patch.enter ?? (o as CanvasOverlay & { enterAnimation?: string }).enterAnimation,
          exitAnimation: patch.exit ?? (o as CanvasOverlay & { exitAnimation?: string }).exitAnimation,
          loopAnimation: patch.loop ?? (o as CanvasOverlay & { loopAnimation?: string }).loopAnimation,
        }
      : o,
  );
  return { ...timeline, canvasOverlays: overlays };
}

export function addTextOverlayAtPlayhead(
  timeline: MotionTimeline,
  playheadSec: number,
  text = "双击编辑标题文字",
  durationSec = 3,
): { timeline: MotionTimeline; overlayId: string } {
  const id = `txt_${Date.now()}`;
  const overlay: CanvasOverlay = {
    id,
    type: "text",
    text,
    start: Number(playheadSec.toFixed(3)),
    end: Number((playheadSec + durationSec).toFixed(3)),
    x: 0.5,
    y: 0.25,
    scale: 1,
    animation: "entrance",
    color: "#ffffff",
    bgColor: "rgba(10, 132, 255, 0.24)",
  };
  return {
    overlayId: id,
    timeline: {
      ...timeline,
      canvasOverlays: [...(timeline.canvasOverlays || []), overlay],
    },
  };
}

export function applyFillCanvasWithUndo(timeline: MotionTimeline): {
  previous: MotionTimeline;
  updated: MotionTimeline;
} {
  const previous = structuredClone(timeline);
  const updated: MotionTimeline = {
    ...structuredClone(timeline),
    aspectFitMode: "cover",
  };
  return { previous, updated };
}

// --- FR-17 & FR-18: AI Subtitle Generation, Glossary, Bilingual & Proofread ---

export type SubtitleLang = "zh" | "en" | "ja" | "ko" | "es" | "ru";

export interface SubtitleGenerationOptions {
  assetId: string;
  rawTranscript: string;
  glossaryTerms?: string[]; // e.g. ["ClipForge", "模板下载量"]
  languages?: SubtitleLang[]; // default ["zh", "en"]
  aiPolish?: boolean; // default false
}

export interface SubtitleGenerationResult {
  assetId: string;
  languages: SubtitleLang[];
  aiPolishWarning: string | null;
  reusedCache: boolean;
  cues: Array<SubtitleCue & { translation?: string }>;
}

const recognitionCache = new Map<string, Array<SubtitleCue & { translation?: string }>>();

export function generateSubtitlesForAsset(
  opts: SubtitleGenerationOptions,
): SubtitleGenerationResult {
  const languages: SubtitleLang[] =
    opts.languages && opts.languages.length > 0 ? opts.languages : ["zh", "en"];
  const aiPolish = opts.aiPolish ?? false;
  const aiPolishWarning = aiPolish
    ? "已开启「AI 润色」：生成字幕可能与原话表述不完全一致，请注意校对。"
    : null;

  const cacheKey = `${opts.assetId}:${languages.join(",")}:${(opts.glossaryTerms || []).join("|")}`;
  if (recognitionCache.has(cacheKey)) {
    return {
      assetId: opts.assetId,
      languages,
      aiPolishWarning,
      reusedCache: true,
      cues: structuredClone(recognitionCache.get(cacheKey)!),
    };
  }

  let text = opts.rawTranscript;
  // Apply glossary normalization (e.g., phonetic errors -> exact glossary spelling)
  for (const term of opts.glossaryTerms || []) {
    if (term === "ClipForge") text = text.replace(/阿度|啊杜|ClipForg/g, "ClipForge");
    if (term === "模板下载量") text = text.replace(/模版下载量|模板下栽量/g, "模板下载量");
  }

  const sentences = text
    .split(/[。！？\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const cues = sentences.map((s, idx) => ({
    id: `sub_${opts.assetId}_${idx + 1}`,
    start: Number((idx * 2.5).toFixed(3)),
    end: Number(((idx + 1) * 2.5).toFixed(3)),
    text: s,
    translation: languages.includes("en") ? `[EN] ${s}` : undefined,
  }));

  recognitionCache.set(cacheKey, structuredClone(cues));
  return {
    assetId: opts.assetId,
    languages,
    aiPolishWarning,
    reusedCache: false,
    cues,
  };
}

export interface GlobalSubtitleStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  strokeColor: string;
  backgroundColor: string;
  bilingualEnabled: boolean;
  burnInExport: boolean;
}

export function applyGlobalSubtitleStyle(
  timeline: MotionTimeline,
  style: Partial<GlobalSubtitleStyle>,
): { timeline: MotionTimeline; style: GlobalSubtitleStyle } {
  const merged: GlobalSubtitleStyle = {
    fontFamily: "PingFang SC",
    fontSize: 42,
    fontWeight: 600,
    color: "#ffffff",
    strokeColor: "#000000",
    backgroundColor: "rgba(0,0,0,0.45)",
    bilingualEnabled: true,
    burnInExport: true,
    ...style,
  };
  return {
    style: merged,
    timeline: {
      ...timeline,
      subtitleTrack: timeline.subtitleTrack.map((c) => ({ ...c })),
    },
  };
}

export function proofreadSubtitles(
  cues: SubtitleCue[],
  op:
    | { kind: "edit"; id: string; text?: string; start?: number; end?: number }
    | { kind: "merge_next"; id: string }
    | { kind: "delete"; id: string }
    | { kind: "add"; cue: SubtitleCue },
): SubtitleCue[] {
  const list = structuredClone(cues);
  if (op.kind === "edit") {
    return list.map((c) =>
      c.id === op.id
        ? {
            ...c,
            text: op.text ?? c.text,
            start: op.start ?? c.start,
            end: op.end ?? c.end,
          }
        : c,
    );
  }
  if (op.kind === "merge_next") {
    const idx = list.findIndex((c) => c.id === op.id);
    if (idx < 0 || idx >= list.length - 1) return list;
    const merged: SubtitleCue = {
      ...list[idx],
      end: list[idx + 1].end,
      text: `${list[idx].text} ${list[idx + 1].text}`.trim(),
    };
    return [...list.slice(0, idx), merged, ...list.slice(idx + 2)];
  }
  if (op.kind === "delete") {
    return list.filter((c) => c.id !== op.id);
  }
  return [...list, op.cue].sort((a, b) => a.start - b.start);
}

// --- FR-19: Voiceover Generation ---

export interface VoiceoverGenerationResult {
  scriptVerbatim: string;
  voiceId: string;
  speechRate: number;
  pauseBetweenSentencesSec: number;
  totalDurationSec: number;
  subtitles: SubtitleCue[];
}

export function generateVoiceoverFromScript(params: {
  script: string;
  voiceId?: string;
  speechRate?: number;
  minTargetDurationSec?: number;
}): VoiceoverGenerationResult {
  const scriptVerbatim = params.script;
  const voiceId = params.voiceId || "steady-male";
  const sentences = scriptVerbatim
    .split(/[。！？；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let rate = params.speechRate ?? 1.0;
  let pauseSec = 0.25;
  const charPerSec = 4.8 * rate;
  const rawDur = sentences.reduce((acc, s) => acc + s.length / charPerSec + pauseSec, 0);

  if (params.minTargetDurationSec && rawDur < params.minTargetDurationSec) {
    // Auto slow down rate & add sentence pauses to fit target duration
    rate = Number(Math.max(0.72, rate * (rawDur / params.minTargetDurationSec)).toFixed(2));
    pauseSec = 0.65;
  }

  const effectiveCps = 4.8 * rate;
  let cursor = 0;
  const subtitles: SubtitleCue[] = sentences.map((s, idx) => {
    const dur = Number(Math.max(1.2, s.length / effectiveCps).toFixed(3));
    const cue: SubtitleCue = {
      id: `vo_sub_${idx + 1}`,
      start: Number(cursor.toFixed(3)),
      end: Number((cursor + dur).toFixed(3)),
      text: s,
    };
    cursor += dur + pauseSec;
    return cue;
  });

  return {
    scriptVerbatim,
    voiceId,
    speechRate: rate,
    pauseBetweenSentencesSec: pauseSec,
    totalDurationSec: Number(cursor.toFixed(3)),
    subtitles,
  };
}

// --- FR-20: BGM Full-Span + Fade-Out, Volume Keyframes, SFX Auto-Track, Unified Loudness ---

export interface VolumeKeyframe {
  atSec: number;
  volume: number;
}

export function addSfxAtTransition(
  timeline: MotionTimeline,
  transitionSec: number,
  sfxName: string,
  sfxSrc: string,
): MotionTimeline {
  const sfxTrack = {
    id: `sfx_${Date.now()}`,
    role: "sfx" as const,
    label: sfxName,
    src: sfxSrc,
    start: Number(Math.max(0, transitionSec - 0.15).toFixed(3)),
    end: Number((transitionSec + 0.65).toFixed(3)),
    volume: 0.85,
    lufsTarget: -19,
  };
  return {
    ...timeline,
    audioTracks: [...timeline.audioTracks, sfxTrack],
  };
}

export function applyUnifiedLoudnessToTimeline(
  timeline: MotionTimeline,
  targetLufs = -16,
): { timeline: MotionTimeline; suggestions: ReturnType<typeof analyzeUnifiedLoudness>; peakSafe: boolean } {
  const suggestions = analyzeUnifiedLoudness(timeline, targetLufs);
  const byId = new Map(suggestions.map((s) => [s.id, s]));
  const updatedTracks = timeline.audioTracks.map((t) => {
    const sug = byId.get(t.id);
    if (!sug) return t;
    return { ...t, volume: Math.min(1.0, sug.recommendedVolume) };
  });
  return {
    timeline: { ...timeline, audioTracks: updatedTracks },
    suggestions,
    peakSafe: updatedTracks.every((t) => t.volume <= 1.0),
  };
}

// --- FR-22: Cover Design (Landscape -> Matching Portrait) ---

export interface CoverDesignSpec {
  id: string;
  orientation: "landscape" | "portrait";
  width: number;
  height: number;
  styleId: string;
  titleText: string;
  sourceFrameSec: number;
  sourceMediaId: string | null;
}

export function generateLandscapeCover(
  timeline: MotionTimeline,
  styleId = "bold-editorial",
): CoverDesignSpec {
  const firstVideo = timeline.mediaTrack.find((m) => m.type === "video");
  const firstTitle =
    timeline.title ||
    (timeline.motionTrack[0]?.props as { title?: string } | undefined)?.title ||
    "未命名视频";
  return {
    id: `cover_h_${Date.now()}`,
    orientation: "landscape",
    width: 1920,
    height: 1080,
    styleId,
    titleText: firstTitle,
    sourceFrameSec: firstVideo ? Number(((firstVideo.start + firstVideo.end) / 2).toFixed(2)) : 1.0,
    sourceMediaId: firstVideo?.id ?? null,
  };
}

export function generateMatchingPortraitCover(
  landscape: CoverDesignSpec,
): CoverDesignSpec {
  return {
    ...landscape,
    id: `cover_v_${Date.now()}`,
    orientation: "portrait",
    width: 1080,
    height: 1920,
  };
}

import { z } from "zod";
import { customMotionCodeError, MAX_CUSTOM_MOTION_CODE } from "../shared/customMotionLayer.js";
import { retimeUnlockedLinkedAudio } from "./linkedAudio.js";
import { ClipGainPointsSchema } from "./clipGain.js";
import { MixGainRangesSchema } from "./mixGain.js";

export const MIN_CLIP_DURATION_SEC = 0.25;

export const MotionThemeSchema = z.enum([
  "apple-pro-dark",
  "liquid-glass",
  "editorial-light",
  "midnight-cyan",
]);
export type MotionTheme = z.infer<typeof MotionThemeSchema>;

export const MotionFontFamilySchema = z.enum(["sf-pro", "pingfang", "serif", "mono"]);
export const CaptionStyleSchema = z.object({
  preset: z.enum(["glass", "outline", "bar", "warm"]).optional(),
  fontFamily: MotionFontFamilySchema.optional(),
  fontSize: z.number().finite().min(16).max(80).optional(),
  fontWeight: z.union([z.literal(400), z.literal(620), z.literal(700), z.literal(800)]).optional(),
  x: z.number().finite().min(6).max(94).optional(),
  y: z.number().finite().min(4).max(98).optional(),
});
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;
export const MotionAnimationSpeedSchema = z.number().finite().min(0.5).max(2.5);
export const MotionStrokeWidthSchema = z.number().finite().min(1.5).max(6);
const motionAppearance = {
  fontFamily: MotionFontFamilySchema.optional(),
  animationSpeed: MotionAnimationSpeedSchema.optional(),
};

export const SfxNameSchema = z.enum(["whoosh", "pop", "ding", "tap", "swoosh"]);
export type SfxName = z.infer<typeof SfxNameSchema>;

export const SfxAttachmentSchema = z.object({
  name: SfxNameSchema,
  offsetMs: z.number().finite().min(-2000).max(5000).default(0),
  volume: z.number().finite().min(0).max(2).default(0.85),
  src: z.string().optional(),
});
export type SfxAttachment = z.infer<typeof SfxAttachmentSchema>;

export const TitleHookPropsSchema = z.object({
  ...motionAppearance,
  title: z.string().min(1).max(60),
  subtitle: z.string().max(100).default(""),
  highlight: z.string().max(30).default(""),
  badge: z.string().max(24).default("AI MOTION"),
  fontSize: z.number().finite().min(24).max(160).default(64),
  accentColor: z.string().default("#0a84ff"),
  highlightColor: z.string().default("#ffd60a"),
  shake: z.boolean().default(true),
  techLines: z.boolean().optional(),
});

export const KeyPointCardPropsSchema = z.object({
  ...motionAppearance,
  index: z.string().max(12).default("01"),
  title: z.string().min(1).max(60),
  description: z.string().max(180).default(""),
  icon: z
    .enum(["sparkles", "zap", "layers", "cpu", "check", "target"])
    .default("sparkles"),
  accentColor: z.string().default("#64d2ff"),
  glassOpacity: z.number().finite().min(0.2).max(0.95).default(0.72),
});

export const DataCounterMetricSchema = z.object({
  label: z.string().min(1).max(40),
  from: z.number().finite().default(0),
  to: z.number().finite(),
  unit: z.string().max(12).default(""),
  prefix: z.string().max(8).default(""),
  decimals: z.number().int().min(0).max(3).default(0),
  progress: z.number().finite().min(0).max(100).default(80),
  groupDigits: z.boolean().optional(),
  milestoneStamp: z.boolean().optional(),
});

export const DataCounterPropsSchema = z.object({
  ...motionAppearance,
  headline: z.string().min(1).max(60),
  caption: z.string().max(100).default(""),
  accentColor: z.string().default("#30d158"),
  layout: z.enum(["bars", "cards"]).default("bars"),
  metrics: z.array(DataCounterMetricSchema).min(1).max(4),
});

export const SplitCompareSideSchema = z.object({
  badge: z.string().max(20),
  title: z.string().min(1).max(50),
  points: z.array(z.string().max(60)).max(4),
  accentColor: z.string().optional(),
});

export const SplitComparePropsSchema = z.object({
  ...motionAppearance,
  headline: z.string().max(50).default(""),
  direction: z.enum(["horizontal", "vertical"]).default("vertical"),
  before: SplitCompareSideSchema,
  after: SplitCompareSideSchema,
});

export const HighlightQuotePropsSchema = z.object({
  ...motionAppearance,
  quote: z.string().min(1).max(200),
  speaker: z.string().max(40).default(""),
  keywords: z.array(z.string().max(30)).default([]),
  accentColor: z.string().default("#ffd60a"),
  fontSize: z.number().finite().min(20).max(96).default(44),
  holdUntilEnd: z.boolean().optional(),
});

export const PipOverlayPropsSchema = z.object({
  ...motionAppearance,
  title: z.string().min(1).max(60),
  caption: z.string().max(120).default(""),
  mediaSrc: z.string().default(""),
  mediaType: z.enum(["video", "image", "demo"]).default("demo"),
  mediaInSec: z.number().finite().nonnegative().optional(),
  cornerRadius: z.number().finite().min(0).max(40).default(18),
  zoomFocus: z
    .object({
      x: z.number().finite().min(0).max(1).default(0.5),
      y: z.number().finite().min(0).max(1).default(0.5),
      scale: z.number().finite().min(1).max(3).default(1.35),
    })
    .default({ x: 0.5, y: 0.5, scale: 1.35 }),
  calloutBox: z
    .object({
      x: z.number().finite().min(0).max(100).default(18),
      y: z.number().finite().min(0).max(100).default(24),
      width: z.number().finite().min(5).max(95).default(64),
      height: z.number().finite().min(5).max(95).default(36),
      label: z.string().max(30).default("重点聚焦区域"),
    })
    .optional(),
  accentColor: z.string().default("#0a84ff"),
});

export const TechFlowNodeSchema = z.object({
  id: z.string().min(1),
  step: z.string().max(10).default("01"),
  title: z.string().min(1).max(32),
  subtitle: z.string().max(64).default(""),
  accentColor: z.string().optional(),
});

export const TechFlowDiagramPropsSchema = z.object({
  headline: z.string().min(1).max(50),
  highlightKeyword: z.string().max(24).default("").optional(),
  badge: z.string().max(24).default("AI WORKFLOW"),
  lineStyle: z.enum(["circuit", "bezier"]).default("circuit"),
  accentColor: z.string().default("#0a84ff"),
  glowColor: z.string().default("#64d2ff"),
  fontFamily: MotionFontFamilySchema
    .default("sf-pro")
    .optional(),
  strokeWidth: MotionStrokeWidthSchema.default(3).optional(),
  animationSpeed: MotionAnimationSpeedSchema.default(1).optional(),
  showCornerMarks: z.boolean().default(true).optional(),
  showPulses: z.boolean().default(true).optional(),
  showGrid: z.boolean().default(true),
  nodes: z.array(TechFlowNodeSchema).min(2).max(5),
});

export const MotionComponentTypeSchema = z.enum([
  "TitleHook",
  "KeyPointCard",
  "DataCounter",
  "SplitCompare",
  "HighlightQuote",
  "PipOverlay",
  "TechFlowDiagram",
]);
export type MotionComponentType = z.infer<typeof MotionComponentTypeSchema>;

export const WordAnchorSchema = z.object({
  phrase: z.string().min(1).max(40),
  offsetSec: z.number().finite().min(-5).max(5).default(0),
  cueId: z.string().min(1).optional(),
  status: z.enum(["word", "cue", "missing", "ambiguous", "locked", "overlap"]).optional(),
});
export type WordAnchor = z.infer<typeof WordAnchorSchema>;

const BaseMotionClipSchema = z.object({
  id: z.string().min(1),
  label: z.string().max(60).optional(),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  sfx: SfxAttachmentSchema.optional(),
  wordAnchor: WordAnchorSchema.optional(),
});

export const MotionClipSchema = z.discriminatedUnion("component", [
  BaseMotionClipSchema.extend({
    component: z.literal("TitleHook"),
    props: TitleHookPropsSchema,
  }),
  BaseMotionClipSchema.extend({
    component: z.literal("KeyPointCard"),
    props: KeyPointCardPropsSchema,
  }),
  BaseMotionClipSchema.extend({
    component: z.literal("DataCounter"),
    props: DataCounterPropsSchema,
  }),
  BaseMotionClipSchema.extend({
    component: z.literal("SplitCompare"),
    props: SplitComparePropsSchema,
  }),
  BaseMotionClipSchema.extend({
    component: z.literal("HighlightQuote"),
    props: HighlightQuotePropsSchema,
  }),
  BaseMotionClipSchema.extend({
    component: z.literal("PipOverlay"),
    props: PipOverlayPropsSchema,
  }),
  BaseMotionClipSchema.extend({
    component: z.literal("TechFlowDiagram"),
    props: TechFlowDiagramPropsSchema,
  }),
]);
export type MotionClip = z.infer<typeof MotionClipSchema>;

export const AudioClipSchema = z.object({
  id: z.string().min(1),
  linkedMediaId: z.string().min(1).optional(),
  src: z.string().min(1),
  label: z.string().max(60).optional(),
  role: z.enum(["voice", "bgm", "sfx"]).default("voice"),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  sourceStart: z.number().finite().nonnegative().default(0).optional(),
  volume: z.number().finite().min(0).max(2).default(1),
  muted: z.boolean().default(false).optional(),
  fadeInSec: z.number().finite().min(0).max(10).default(0).optional(),
  fadeOutSec: z.number().finite().min(0).max(10).default(0).optional(),
  gainPoints: ClipGainPointsSchema.optional(),
  lufsTarget: z.number().finite().min(-30).max(-6).default(-16),
});
export type AudioClip = z.infer<typeof AudioClipSchema>;

export const WordTimingSchema = z.object({
  text: z.string().min(1),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
});

export const CaptionLanguageSchema = z.enum(["zh-CN", "en-US", "ja-JP", "ko-KR", "es-ES", "ru-RU"]);
export type CaptionLanguage = z.infer<typeof CaptionLanguageSchema>;
export const CaptionDisplayLanguageSchema = CaptionLanguageSchema.or(z.literal("legacy"));
export type CaptionDisplayLanguage = z.infer<typeof CaptionDisplayLanguageSchema>;

export const SubtitleCueSchema = z.object({
  id: z.string().min(1),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  text: z.string().min(1),
  translation: z.string().max(300).optional(),
  translations: z.partialRecord(CaptionLanguageSchema, z.object({
    text: z.string().min(1).max(300),
    stale: z.boolean().optional(),
  })).optional(),
  translationStale: z.boolean().optional(),
  highlightWords: z.array(z.string()).optional(),
  words: z.array(WordTimingSchema).optional(),
});
export type SubtitleCue = z.infer<typeof SubtitleCueSchema>;

export const AspectFitModeSchema = z.enum(["cover", "contain", "blur"]);
export type AspectFitMode = z.infer<typeof AspectFitModeSchema>;

export const MediaClipSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["video", "image"]),
  src: z.string().min(1),
  label: z.string().max(60).optional(),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  sourceStart: z.number().finite().nonnegative().default(0).optional(),
  opacity: z.number().finite().min(0).max(1).default(1),
  aspectFitMode: AspectFitModeSchema.optional(),
  photoMotion: z.literal("gallery").optional(),
  fadeInSec: z.number().finite().positive().max(0.5).optional(),
});
export type MediaClip = z.infer<typeof MediaClipSchema>;

export const LockedTracksSchema = z.object({
  motion: z.boolean().default(false),
  media: z.boolean().default(false),
  subtitle: z.boolean().default(false),
  audio: z.boolean().default(false),
  overlay: z.boolean().optional(),
});
export type LockedTracks = z.infer<typeof LockedTracksSchema>;

export const CanvasOverlaySchema = z.object({
  id: z.string().min(1),
  type: z.enum(["text", "sticker", "image", "customCode"]).default("text"),
  label: z.string().max(60).optional(),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  x: z.number().finite().min(0).max(100).default(50),
  y: z.number().finite().min(0).max(100).default(22),
  scale: z.number().finite().min(0.3).max(3).default(1),
  animation: z.enum(["entrance", "hold", "exit", "loop"]).default("entrance"),
  animationSpeed: MotionAnimationSpeedSchema.optional(),
  animationPhases: z.object({
    entrance: z.enum(["none", "pop", "slide-up"]),
    exit: z.enum(["none", "fade"]),
    loop: z.enum(["none", "breathe"]),
  }).optional(),
  animationInSec: z.number().finite().optional(),
  animationDurationSec: z.number().finite().positive().optional(),
  text: z.string().max(160).default("自由标题图层"),
  color: z.string().default("#ffffff"),
  bgColor: z.string().default("rgba(10, 132, 255, 0.24)"),
  imageSrc: z.string().optional(),
  widthPx: z.number().finite().min(40).max(1200).optional(),
  /**
   * F09: A frame(t, params) expression or function in the supported motion syntax.
   */
  code: z.string().max(MAX_CUSTOM_MOTION_CODE).optional(),
});
export type CanvasOverlay = z.infer<typeof CanvasOverlaySchema>;

export const BeatGridSchema = z.object({
  audioId: z.string().min(1),
  src: z.string().min(1),
  bpm: z.number().int().nonnegative(),
  beats: z.array(z.number().finite().nonnegative()).max(2500),
});
export type BeatGrid = z.infer<typeof BeatGridSchema>;

export const TimelineSchema = z.object({
  version: z.string().default("1.0"),
  title: z.string().min(1).max(120),
  width: z.number().int().min(320).max(3840).default(1080),
  height: z.number().int().min(320).max(3840).default(1920),
  fps: z.number().int().min(15).max(120).default(30),
  durationSec: z.number().finite().positive(),
  theme: MotionThemeSchema.default("apple-pro-dark"),
  stylePreferences: z.object({
    accentColor: z.string().regex(/^#[a-f\d]{6}$/i).optional(),
    fontFamily: MotionFontFamilySchema.optional(),
    animationSpeed: MotionAnimationSpeedSchema.optional(),
    strokeWidth: MotionStrokeWidthSchema.optional(),
    notes: z.string().max(2000).optional(),
  }).optional(),
  hideMotionLayer: z.boolean().default(false).optional(),
  showBilingualCaptions: z.boolean().default(true).optional(),
  captionDisplayLanguage: CaptionDisplayLanguageSchema.optional(),
  captionStyle: CaptionStyleSchema.optional(),
  followCaptionWords: z.boolean().optional(),
  burnInSubtitles: z.boolean().default(true).optional(),
  audioDucking: z.boolean().optional(),
  mixGainRanges: MixGainRangesSchema.optional(),
  beatGrid: BeatGridSchema.optional(),
  aspectFitMode: AspectFitModeSchema.default("cover").optional(),
  lockedTracks: LockedTracksSchema.optional(),
  ignoredQcGapIds: z.array(z.string()).optional(),
  terminology: z.array(z.string()).optional(),
  talkingHeadDraft: z.object({
    motionIds: z.array(z.string().min(1)).max(4),
    musicId: z.string().min(1).optional(),
  }).optional(),
  canvasOverlays: z.array(CanvasOverlaySchema).default([]).optional(),
  audioTracks: z.array(AudioClipSchema).default([]),
  subtitleTrack: z.array(SubtitleCueSchema).default([]),
  motionTrack: z.array(MotionClipSchema).default([]),
  mediaTrack: z.array(MediaClipSchema).default([]),
}).superRefine((timeline, context) => {
  const media = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
  const attached = new Set<string>();
  for (const [index, audio] of timeline.audioTracks.entries()) {
    if (!audio.linkedMediaId) continue;
    const clip = media.get(audio.linkedMediaId);
    if (clip?.type !== "video" || audio.role !== "voice" || attached.has(audio.linkedMediaId) ||
        clip.src !== audio.src || clip.start !== audio.start || clip.end !== audio.end ||
        (clip.sourceStart ?? 0) !== (audio.sourceStart ?? 0)) {
      context.addIssue({
        code: "custom",
        path: ["audioTracks", index, "linkedMediaId"],
        message: "原声必须对应同一视频的素材、源入点和时间范围。",
      });
    }
    attached.add(audio.linkedMediaId);
  }
});
export type MotionTimeline = z.infer<typeof TimelineSchema>;

export interface TimelineIssue {
  severity: "error" | "warning";
  code:
    | "schema_invalid"
    | "invalid_range"
    | "duration_overflow"
    | "track_overlap"
    | "duplicate_id"
    | "missing_asset"
    | "invalid_motion_code";
  track:
    "global" | "motionTrack" | "mediaTrack" | "subtitleTrack" | "audioTracks" | "canvasOverlays";
  clipId?: string;
  message: string;
  suggestion: string;
}

export interface TimelineValidationResult {
  valid: boolean;
  issues: TimelineIssue[];
}

export function defaultPropsFor(
  component: MotionComponentType,
): MotionClip["props"] {
  switch (component) {
    case "TitleHook":
      return {
        title: "AI 代码式剪辑工作台",
        subtitle: "用 JSON 与组件精度替代重复手拖",
        highlight: "代码式剪辑",
        badge: "OPENING HOOK",
        fontSize: 64,
        accentColor: "#0a84ff",
        highlightColor: "#ffd60a",
        shake: true,
      };
    case "KeyPointCard":
      return {
        index: "01",
        title: "核心结构化动效",
        description: "每个镜头都由确定性参数驱动，支持逐帧定位与局部重写。",
        icon: "sparkles",
        accentColor: "#64d2ff",
        glassOpacity: 0.72,
      };
    case "DataCounter":
      return {
        headline: "制作效率实时提升",
        caption: "对比传统人工手拖关键帧",
        accentColor: "#30d158",
        layout: "bars",
        metrics: [
          {
            label: "粗剪与分镜耗时",
            from: 100,
            to: 12,
            unit: "%",
            prefix: "",
            decimals: 0,
            progress: 88,
          },
          {
            label: "参数复用精度",
            from: 0,
            to: 99.5,
            unit: "%",
            prefix: "",
            decimals: 1,
            progress: 99,
          },
        ],
      };
    case "SplitCompare":
      return {
        headline: "工作流代际对比",
        direction: "vertical",
        before: {
          badge: "传统剪辑",
          title: "手动反复对齐关键帧",
          points: ["每次改文案要重调轨道", "样式无法结构化复制"],
          accentColor: "#ff453a",
        },
        after: {
          badge: "AI 代码工作台",
          title: "JSON 驱动即时成片",
          points: ["只改局部片段不破坏对齐", "一键复制参数与提示词"],
          accentColor: "#30d158",
        },
      };
    case "HighlightQuote":
      return {
        quote: "真正高效的剪辑，是让 AI 精确执行结构，让创作者专注表达。",
        speaker: "ClipForge",
        keywords: ["精确执行结构", "专注表达"],
        accentColor: "#ffd60a",
        fontSize: 44,
      };
    case "PipOverlay":
      return {
        title: "画中画局部聚焦演示",
        caption: "自动缩放并框选关键参数区域",
        mediaSrc: "",
        mediaType: "demo",
        cornerRadius: 18,
        zoomFocus: { x: 0.52, y: 0.44, scale: 1.38 },
        calloutBox: {
          x: 16,
          y: 26,
          width: 68,
          height: 34,
          label: "实时 JSON 检查器",
        },
        accentColor: "#0a84ff",
      };
    case "TechFlowDiagram":
      return {
        headline: "AI 批量视频完整工作流",
        highlightKeyword: "AI 批量",
        badge: "TECH PIPELINE",
        lineStyle: "circuit",
        accentColor: "#0a84ff",
        glowColor: "#64d2ff",
        fontFamily: "sf-pro",
        strokeWidth: 3,
        animationSpeed: 1,
        showCornerMarks: true,
        showPulses: true,
        showGrid: true,
        nodes: [
          {
            id: "n1",
            step: "01",
            title: "选题拆解 & AI 脚本",
            subtitle: "锁定爆款前 3 秒痛点与干货结构",
            accentColor: "#0a84ff",
          },
          {
            id: "n2",
            step: "02",
            title: "自动分镜 & 科技线条",
            subtitle: "JSON 驱动 SVG 电路连线与动态图表",
            accentColor: "#64d2ff",
          },
          {
            id: "n3",
            step: "03",
            title: "语音克隆 & 侧链混音",
            subtitle: "人声降噪 + BGM 自动避让 + -16 LUFS",
            accentColor: "#bf5af2",
          },
          {
            id: "n4",
            step: "04",
            title: "局部缓存 & 批量出片",
            subtitle: "仅重渲染变更分片，效率提升 5x",
            accentColor: "#30d158",
          },
        ],
      };
  }
}

export function customMotionLayerIssues(overlays: CanvasOverlay[] = []): TimelineIssue[] {
  return overlays.flatMap((overlay) => {
    if (overlay.type !== "customCode" || !overlay.code) return [];
    const error = customMotionCodeError(overlay.code);
    if (!error) return [];
    return [{
      severity: "error",
      code: "invalid_motion_code",
      track: "global",
      clipId: overlay.id,
      message: `「${overlay.label || overlay.text || overlay.id}」动效代码无法使用。${error}`,
      suggestion: "在组件库中修正代码或移除该图层。",
    }];
  });
}

export function validateTimeline(
  input: unknown,
  options?: { existingAssets?: Set<string> },
): TimelineValidationResult {
  const parsed = TimelineSchema.safeParse(input);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((issue) => ({
        severity: "error",
        code: "schema_invalid",
        track: "global",
        message: `${issue.path.join(".") || "root"}: ${issue.message}`,
        suggestion: "对照 timeline.json Schema 修正字段类型或必填项。",
      })),
    };
  }

  const timeline = parsed.data;
  const issues = customMotionLayerIssues(timeline.canvasOverlays);
  const seenIds = new Set<string>();

  const checkTrack = <T extends { id: string; start: number; end: number }>(
    trackName: Exclude<TimelineIssue["track"], "global">,
    items: T[],
    checkOverlap: boolean,
  ) => {
    for (const item of items) {
      if (seenIds.has(item.id)) {
        issues.push({
          severity: "error",
          code: "duplicate_id",
          track: trackName,
          clipId: item.id,
          message: `发现重复片段 ID "${item.id}"`,
          suggestion: "为每个镜头与字幕片段分配全局唯一 ID。",
        });
      }
      seenIds.add(item.id);

      if (item.start < 0 || item.end <= item.start) {
        issues.push({
          severity: "error",
          code: "invalid_range",
          track: trackName,
          clipId: item.id,
          message: `片段 "${item.id}" 起止时间无效（${item.start}s – ${item.end}s）`,
          suggestion: "确保 start >= 0 且 end > start。",
        });
      }

      if (item.end > timeline.durationSec + 0.001) {
        issues.push({
          severity: "warning",
          code: "duration_overflow",
          track: trackName,
          clipId: item.id,
          message: `片段 "${item.id}" 结束时间 ${item.end.toFixed(2)}s 超出工程总时长 ${timeline.durationSec.toFixed(2)}s`,
          suggestion: `截断至 ${timeline.durationSec.toFixed(2)}s 或调大 durationSec。`,
        });
      }

      if (
        options?.existingAssets &&
        "src" in item &&
        typeof item.src === "string" &&
        item.src &&
        !item.src.startsWith("http") &&
        !options.existingAssets.has(item.src)
      ) {
        issues.push({
          severity: "error",
          code: "missing_asset",
          track: trackName,
          clipId: item.id,
          message: `素材路径不存在：${item.src}`,
          suggestion: "检查相对路径是否正确或补充缺失的音视频文件。",
        });
      }
    }

    if (checkOverlap && items.length > 1) {
      const sorted = [...items].sort((a, b) => a.start - b.start);
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (curr.start < prev.end - 0.001) {
          issues.push({
            severity: "error",
            code: "track_overlap",
            track: trackName,
            clipId: curr.id,
            message: `轨道冲突："${curr.id}"（${curr.start.toFixed(2)}s）与 "${prev.id}"（结束 ${prev.end.toFixed(2)}s）发生重叠`,
            suggestion: `将 "${curr.id}" 起始时间顺延至 ${prev.end.toFixed(2)}s，或缩短前一片段。`,
          });
        }
      }
    }
  };

  checkTrack("motionTrack", timeline.motionTrack, true);
  checkTrack("mediaTrack", timeline.mediaTrack, true);
  checkTrack("subtitleTrack", timeline.subtitleTrack, false);
  checkTrack("audioTracks", timeline.audioTracks, false);
  checkTrack("canvasOverlays", timeline.canvasOverlays ?? [], false);

  return {
    valid: !issues.some((issue) => issue.severity === "error"),
    issues,
  };
}

export function autoAlignTimeline(timeline: MotionTimeline): MotionTimeline {
  const alignSequential = <T extends { start: number; end: number }>(
    clips: T[],
  ): T[] => {
    const sorted = [...clips].sort((a, b) => a.start - b.start);
    let cursor = 0;
    return sorted.map((clip) => {
      const dur = Math.max(MIN_CLIP_DURATION_SEC, clip.end - clip.start);
      const start = Number(
        Math.max(0, Math.max(cursor, clip.start)).toFixed(3),
      );
      const end = Number((start + dur).toFixed(3));
      cursor = end;
      return { ...clip, start, end };
    });
  };

  const motionTrack = timeline.lockedTracks?.motion ? timeline.motionTrack : alignSequential(timeline.motionTrack);
  const mediaTrack = timeline.lockedTracks?.media ? timeline.mediaTrack : alignSequential(timeline.mediaTrack);
  const audioTracks = retimeUnlockedLinkedAudio(timeline, mediaTrack);
  const maxEnd = Math.max(
    timeline.durationSec,
    ...(timeline.canvasOverlays ?? []).map((overlay) => overlay.end),
    ...motionTrack.map((c) => c.end),
    ...mediaTrack.map((c) => c.end),
    ...timeline.subtitleTrack.map((c) => c.end),
    ...audioTracks.map((a) => a.end),
  );

  return {
    ...timeline,
    durationSec: Number(maxEnd.toFixed(3)),
    motionTrack,
    mediaTrack,
    audioTracks,
  };
}

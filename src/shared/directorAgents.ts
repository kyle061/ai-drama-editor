import {
  MIN_CLIP_DURATION_SEC,
  MotionAnimationSpeedSchema,
  MotionStrokeWidthSchema,
  type MediaClip,
  type MotionClip,
  type MotionComponentType,
  type MotionTheme,
  type MotionTimeline,
} from "../motion/schema.js";
import { originalAudioMediaId } from "../motion/linkedAudio.js";
import { MOTION_FONT_LABELS, type MotionAppearance } from "../motion/stylePreferences.js";
import { recommendBgmForTimeline } from "./bgmLibrary.js";
import {
  MepBatchRequestSchema,
  type DirectorAgentRole,
  type MepBatchRequest,
  type MepOperation,
  previewMepBatch,
} from "./mepProtocol.js";
import { analyzeTranscriptSegments } from "./motionRoughCut.js";

export interface AgentPersona {
  role: Exclude<DirectorAgentRole, "external" | "qc">;
  name: string;
  title: string;
  color: string;
  description: string;
  quickPrompts: string[];
}

export const DIRECTOR_AGENTS: AgentPersona[] = [
  {
    role: "director",
    name: "导演 Agent",
    title: "全局结构 · 节奏把控",
    color: "#0a84ff",
    description: "统筹画面节奏、主题风格、BGM 情绪与全轨无缝衔接。",
    quickPrompts: [
      "切换到午夜青主题、匹配科技感 BGM 并磁力无缝衔接",
      "去除长停顿并波纹衔接",
      "在结尾追加一个金句总结镜头并自动对齐",
    ],
  },
  {
    role: "script",
    name: "编剧 Agent",
    title: "文案拆解 · 黄金开场",
    color: "#bf5af2",
    description: "精炼口播台词、剔除冗余语气词、改写前 3 秒爆款钩子。",
    quickPrompts: [
      "去除口播中的长停顿",
      "把开场标题改为「3分钟搞定AI视频剪辑」",
      "把最后一句金句改为「让AI管执行，你只管创意」",
    ],
  },
  {
    role: "editor",
    name: "剪辑 Agent",
    title: "精准裁切 · 时间线控制",
    color: "#ff9f0a",
    description: "按秒数精准分割、裁切时长、重排镜头顺序与音频平衡。",
    quickPrompts: [
      "把当前镜头调整为 2.8 秒并无缝衔接",
      "在 5.5 秒处剪开当前镜头",
      "删除当前镜头并自动磁吸补位",
    ],
  },
  {
    role: "art",
    name: "美术动效 Agent",
    title: "组件视觉 · 配色排版",
    color: "#30d158",
    description: "切换动效组件类型（电路图/数据卡/分屏对比）与强调色。",
    quickPrompts: [
      "把当前镜头换成科技线条流程图",
      "把当前镜头换成数据增长对比，强调色改绿色",
      "切换为极简浅色风格主题",
    ],
  },
  {
    role: "shortvideo",
    name: "短视频 Agent",
    title: "竖屏爆款 · 完播优化",
    color: "#ff375f",
    description: "针对抖音/Reels/Shorts 优化 9:16 竖屏、3秒强钩子与高燃节奏。",
    quickPrompts: [
      "切换 9:16 竖屏、强化 3 秒开场并配高燃卡点 BGM",
      "把节奏调快为 2.5 秒快切并开启无缝衔接",
      "切换 16:9 横屏发布会风格并配极简 BGM",
    ],
  },
];

export interface TimelineSearchHit {
  kind: "motion" | "media" | "subtitle";
  id: string;
  label: string;
  detail: string;
  start: number;
  end: number;
  accentColor?: string;
}

const COLOR_ALIASES: Record<string, string[]> = {
  蓝: ["#0a84ff", "#64d2ff", "blue", "cyan"],
  blue: ["#0a84ff", "#64d2ff"],
  绿: ["#30d158", "#32d74b", "green"],
  green: ["#30d158", "#32d74b"],
  黄: ["#ffd60a", "yellow", "gold"],
  金: ["#ffd60a", "gold"],
  红: ["#ff453a", "#ff375f", "red"],
  red: ["#ff453a", "#ff375f"],
  紫: ["#bf5af2", "#5e5ce6", "purple"],
  purple: ["#bf5af2", "#5e5ce6"],
  橙: ["#ff9f0a", "orange"],
};

function parseTimestampQuery(q: string): number | null {
  const mmss = q.match(/^(\d{1,2}):(\d{2}(?:\.\d+)?)$/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  const sec = q.match(/^(\d+(?:\.\d+)?)\s*(?:s|秒)$/i);
  if (sec) return Number(sec[1]);
  return null;
}

/**
 * Precision Shot / Subtitle / Timestamp / Color Locator (ADu Director parity).
 */
export function locateTimelineTargets(
  timeline: MotionTimeline,
  rawQuery: string,
): TimelineSearchHit[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const lower = q.toLowerCase();
  const hits: TimelineSearchHit[] = [];

  const timeSec = parseTimestampQuery(q);
  if (timeSec !== null) {
    for (const c of timeline.motionTrack) {
      if (timeSec >= c.start && timeSec <= c.end) {
        hits.push({
          kind: "motion",
          id: c.id,
          label: c.label || c.component,
          detail: `位于 ${c.start.toFixed(1)}s–${c.end.toFixed(1)}s · ${c.component}`,
          start: c.start,
          end: c.end,
          accentColor: (c.props as { accentColor?: string }).accentColor,
        });
      }
    }
    for (const m of timeline.mediaTrack) {
      if (timeSec >= m.start && timeSec <= m.end) {
        hits.push({
          kind: "media",
          id: m.id,
          label: m.label || m.id,
          detail: `素材 · ${m.start.toFixed(1)}s–${m.end.toFixed(1)}s`,
          start: m.start,
          end: m.end,
        });
      }
    }
    for (const s of timeline.subtitleTrack) {
      if (timeSec >= s.start && timeSec <= s.end) {
        hits.push({
          kind: "subtitle",
          id: s.id,
          label: s.text.slice(0, 26),
          detail: `字幕 ${s.start.toFixed(1)}s–${s.end.toFixed(1)}s`,
          start: s.start,
          end: s.end,
        });
      }
    }
    return hits;
  }

  const colorTargets = COLOR_ALIASES[lower] || (lower.startsWith("#") ? [lower] : []);

  for (const c of timeline.motionTrack) {
    const propsText = JSON.stringify(c.props).toLowerCase();
    const accent = ((c.props as { accentColor?: string }).accentColor || "").toLowerCase();
    const matchesColor =
      colorTargets.length > 0 &&
      colorTargets.some((tok) => accent.includes(tok) || propsText.includes(tok));
    const matchesText =
      c.id.toLowerCase().includes(lower) ||
      (c.label || "").toLowerCase().includes(lower) ||
      c.component.toLowerCase().includes(lower) ||
      propsText.includes(lower);
    if (matchesColor || matchesText) {
      hits.push({
        kind: "motion",
        id: c.id,
        label: c.label || c.component,
        detail: `${c.component} · ${c.start.toFixed(1)}s–${c.end.toFixed(1)}s`,
        start: c.start,
        end: c.end,
        accentColor: accent || undefined,
      });
    }
  }

  for (const s of timeline.subtitleTrack) {
    if (s.text.toLowerCase().includes(lower) || s.id.toLowerCase().includes(lower)) {
      hits.push({
        kind: "subtitle",
        id: s.id,
        label: s.text.slice(0, 28),
        detail: `字幕 · ${s.start.toFixed(1)}s–${s.end.toFixed(1)}s`,
        start: s.start,
        end: s.end,
      });
    }
  }

  for (const m of timeline.mediaTrack) {
    if (
      (m.label || "").toLowerCase().includes(lower) ||
      m.id.toLowerCase().includes(lower) ||
      m.src.toLowerCase().includes(lower)
    ) {
      hits.push({
        kind: "media",
        id: m.id,
        label: m.label || m.id,
        detail: `视频素材 · ${m.start.toFixed(1)}s–${m.end.toFixed(1)}s`,
        start: m.start,
        end: m.end,
      });
    }
  }

  return hits.slice(0, 12);
}

export type ChatEditScope = "whole" | "clip" | "range";

type DirectorClipTarget =
  | { track: "motion"; clip: MotionClip }
  | { track: "media"; clip: MediaClip };

interface DirectorEditSelection {
  scope: ChatEditScope;
  selectedClipId?: string;
  rangeStartSec?: number;
  rangeEndSec?: number;
}

interface EditSpan {
  start: number;
  end: number;
}

export function resolveDirectorClipTarget(
  timeline: MotionTimeline,
  id?: string,
): DirectorClipTarget | undefined {
  if (!id) return undefined;
  const motion = timeline.motionTrack.find((clip) => clip.id === id);
  if (motion) return { track: "motion", clip: motion };
  const media = timeline.mediaTrack.find((clip) => clip.id === id);
  return media ? { track: "media", clip: media } : undefined;
}

function containsSpan(bounds: EditSpan, span: EditSpan): boolean {
  return span.start >= bounds.start && span.end <= bounds.end && span.end > span.start;
}

export function resolveDirectorEditBounds(
  timeline: MotionTimeline,
  selection: DirectorEditSelection,
): EditSpan | undefined {
  if (selection.scope === "clip") {
    return resolveDirectorClipTarget(timeline, selection.selectedClipId)?.clip ??
      timeline.canvasOverlays?.find(({ id }) => id === selection.selectedClipId);
  }
  const { rangeStartSec, rangeEndSec } = selection;
  if (rangeStartSec === undefined || rangeEndSec === undefined) return undefined;
  const bounds = { start: rangeStartSec, end: rangeEndSec };
  return containsSpan({ start: 0, end: timeline.durationSec }, bounds) ? bounds : undefined;
}

export function directorSelectionError(
  timeline: MotionTimeline,
  selection: DirectorEditSelection,
): string | undefined {
  if (selection.scope === "whole" || resolveDirectorEditBounds(timeline, selection)) {
    return undefined;
  }
  return selection.scope === "clip" ? "请先在时间线上选中一个片段。" : "请输入工程时长内的有效起止时间。";
}

export function directorBatchScopeError(
  timeline: MotionTimeline,
  selection: DirectorEditSelection,
  rawBatch: unknown,
): string | undefined {
  if (selection.scope === "whole") return undefined;
  const bounds = resolveDirectorEditBounds(timeline, selection);
  if (!bounds) return directorSelectionError(timeline, selection);
  const parsed = MepBatchRequestSchema.safeParse(rawBatch);
  if (!parsed.success) return undefined; // The normal MEP preview reports invalid batches.
  const selectedOverlay = selection.scope === "clip" &&
    timeline.canvasOverlays?.find(({ id }) => id === selection.selectedClipId);
  if (selectedOverlay && parsed.data.ops.some((op) => op.op !== "patchOverlay" || op.id !== selectedOverlay.id)) {
    return "图层指令只能修改选中的画布图层。";
  }

  const validTarget = (track: DirectorClipTarget["track"], id: string) => {
    if (selection.scope === "clip" && id !== selection.selectedClipId) return undefined;
    const target = resolveDirectorClipTarget(timeline, id);
    return target?.track === track && containsSpan(bounds, target.clip) ? target.clip : undefined;
  };
  const editStaysInside = (op: MepOperation): boolean => {
    switch (op.op) {
      case "addClip":
        return op.clip.component === "TitleHook" && op.clip.start !== undefined && op.clip.end !== undefined &&
          containsSpan(bounds, { start: op.clip.start, end: op.clip.end }) &&
          (selection.scope === "range" || Boolean(validTarget("media", selection.selectedClipId ?? "")));
      case "patchOverlay": {
        const overlay = timeline.canvasOverlays?.find(({ id }) => id === op.id);
        return Boolean(overlay && containsSpan(bounds, overlay) &&
          (selection.scope !== "clip" || overlay.id === selection.selectedClipId));
      }
      case "patchClip": {
        const clip = validTarget("motion", op.id);
        return !!clip && containsSpan(clip, { start: op.start ?? clip.start, end: op.end ?? clip.end });
      }
      case "trimClip": {
        const clip = validTarget(op.track, op.id);
        return !!clip && !op.magnetic && containsSpan(clip, op);
      }
      case "splitClip": {
        const clip = validTarget(op.track, op.id);
        return !!clip && op.atSec > clip.start && op.atSec < clip.end;
      }
      case "removeClip":
        return !op.magnetic && Boolean(validTarget(op.track, op.id));
      case "setAudioVolume": {
        const audio = timeline.audioTracks.find((item) => item.id === op.id);
        if (!audio || !containsSpan(bounds, audio)) return false;
        if (selection.scope === "range") return true;
        const media = new Map(timeline.mediaTrack.map((clip) => [clip.id, clip]));
        return originalAudioMediaId(audio, media) === selection.selectedClipId;
      }
      case "setMixGain":
        return containsSpan(bounds, op);
      case "addOpeningMusic":
        return containsSpan(bounds, { start: 0, end: op.end });
      case "keepSemanticHighlights":
        return containsSpan(bounds, op.scope) && op.selected.every((segment) =>
          containsSpan(op.scope, segment) && (selection.scope !== "clip" || segment.clipId === selection.selectedClipId));
      case "cutMeasuredPauses":
        return op.cuts.filter((_, index) => !op.selected || op.selected.includes(index + 1)).every((cut) => containsSpan(bounds, cut) &&
          (selection.scope !== "clip" || cut.clipId === selection.selectedClipId));
      case "addSubtitle":
        return containsSpan(bounds, op.cue);
      case "patchSubtitle":
      case "removeSubtitle": {
        const cue = timeline.subtitleTrack.find((item) => item.id === op.id);
        return !!cue && containsSpan(bounds, cue) && (op.op === "removeSubtitle" ||
          containsSpan(bounds, { start: op.start ?? cue.start, end: op.end ?? cue.end }));
      }
      default:
        return false;
    }
  };
  const outside = parsed.data.ops.find((op) => !editStaysInside(op));
  return outside ? `操作 ${outside.op} 超出当前作用范围，请调整指令或编辑范围。` : undefined;
}

export interface DirectorPlanResponse {
  agentRole: DirectorAgentRole;
  reply: string;
  focusSec?: number;
  needsClarification?: boolean;
  batch: MepBatchRequest | null;
  preview: ReturnType<typeof previewMepBatch> | null;
}

export const vagueDirectorFeedback = /^(感觉不太对|不太对|不好看|怪怪的|不太好|改一下|优化一下|再改改|不行)[。！!？?]*$/u;
export const directorClarification = "请补充时间点和具体改法，例如「把 3 秒处的字幕往上移」。";

function detectColorInPrompt(prompt: string): string | null {
  const hex = prompt.match(/#[0-9a-fA-F]{6}/);
  if (hex) return hex[0].toLowerCase();
  if (/绿色|绿|green/i.test(prompt)) return "#30d158";
  if (/蓝色|蓝|青色|青|blue|cyan/i.test(prompt)) return "#0a84ff";
  if (/金色|黄色|黄|gold|yellow/i.test(prompt)) return "#ffd60a";
  if (/紫色|紫|purple/i.test(prompt)) return "#bf5af2";
  if (/红色|红|粉|red|pink/i.test(prompt)) return "#ff375f";
  if (/橙色|橙|orange/i.test(prompt)) return "#ff9f0a";
  return null;
}

function detectThemeInPrompt(prompt: string): MotionTheme | null {
  if (/午夜青|科技蓝|cyber|midnight/i.test(prompt)) return "midnight-cyan";
  if (/浅色|白色|极简白|light|editorial/i.test(prompt)) return "editorial-light";
  if (/液态玻璃|玻璃|glass/i.test(prompt)) return "liquid-glass";
  if (/深色|暗色|dark|apple/i.test(prompt)) return "apple-pro-dark";
  return null;
}

function detectBgmPresetInPrompt(prompt: string, timeline: MotionTimeline): string | null {
  if (!/bgm|音乐|配乐|背景音|曲/i.test(prompt)) return null;
  if (/高燃|快节奏|卡点|cyber|drift/i.test(prompt)) return "cyber-drift";
  if (/科技|电路|pulse|tech/i.test(prompt)) return "tech-pulse";
  if (/极简|发布会|keynote|apple/i.test(prompt)) return "apple-minimal";
  if (/温和|口播|故事|warm/i.test(prompt)) return "warm-story";
  if (/反转|递进|大片|cinematic/i.test(prompt)) return "cinematic-rise";
  if (/教程|录屏|lofi|lo-fi|专注/i.test(prompt)) return "lofi-focus";
  return recommendBgmForTimeline(timeline).preset.id;
}

function extractQuotedText(prompt: string): string | null {
  const m =
    prompt.match(/[「『“"']([^」』”"']{1,140})[」』”"']/) ||
    prompt.match(/改为\s*([^\s，。！？,]{1,60})/);
  return m ? m[1].trim() : null;
}

function findInlineRange(prompt: string): EditSpan | undefined {
  const match =
    prompt.match(/(\d+(?:\.\d+)?)\s*(?:-|–|~|到|至)\s*(\d+(?:\.\d+)?)\s*(?:s|秒)/i) ||
    prompt.match(/seconds?\s+(\d+(?:\.\d+)?)\s+(?:to|and|-)\s+(\d+(?:\.\d+)?)/i);
  return match ? { start: Number(match[1]), end: Number(match[2]) } : undefined;
}

const MOTION_ACCENTS = new Map([
  ["蓝色", "#0a84ff"], ["青色", "#64d2ff"], ["绿色", "#30d158"],
  ["黄色", "#ffd60a"], ["橙色", "#ff9f0a"], ["红色", "#ff453a"], ["紫色", "#bf5af2"],
]);

export function directorAppearance(command: string): {
  appearance: MotionAppearance;
  speedFactor?: number;
  error?: string;
} | undefined {
  const appearance: MotionAppearance = {};
  let speedFactor: number | undefined;
  const clauses = command.split(/[，,、]/).map((item) => item.trim());
  const edit = "(?:改为|改成|改|换成|换为|调到|调整为|设为|调为|用)";
  const color = new RegExp("^(?:主色|配色|强调色|颜色)\\s*" + edit + "\\s*(#[0-9a-f]{6}|[\\u4e00-\\u9fa5]+)$", "i");
  const font = new RegExp("^(?:字体|字形)\\s*" + edit + "\\s*(系统无衬线|苹方|衬线|等宽)(?:字体)?$");
  const speed = new RegExp("^(?:动画倍速|动画速度|节奏)\\s*" + edit + "\\s*([0-9]+(?:\\.[0-9]+)?)\\s*(?:倍|x|×)$", "i");
  const width = new RegExp("^(?:线宽|线条宽度)\\s*" + edit + "\\s*([0-9]+(?:\\.[0-9]+)?)(?:\\s*(?:px|像素))?$", "i");
  for (const raw of clauses) {
    const clause = raw.replace(/^(?:把|将)?\s*(?:(?:整片|全部|所有|当前|选中的|所选|整体|模板)(?:的)?\s*)?(?:动效(?:的)?\s*)?/, "");
    const tint = color.exec(clause)?.[1];
    const family = font.exec(clause)?.[1];
    const rate = speed.exec(clause)?.[1];
    const stroke = width.exec(clause)?.[1];
    const relative = /^(?:动画(?:速度)?|节奏)(?:再|调|变)?\s*(快|慢)(?:一点|一些|半拍)$/.exec(clause)?.[1];
    if (tint) {
      const chosen = tint.startsWith("#") ? tint.toLowerCase() : MOTION_ACCENTS.get(tint);
      if (!chosen) return { appearance, error: "请输入六位颜色值，例如 #ff9f0a，或使用基础色名。" };
      appearance.accentColor = chosen;
    } else if (family) {
      appearance.fontFamily = (Object.keys(MOTION_FONT_LABELS) as Array<keyof typeof MOTION_FONT_LABELS>)
        .find((key) => MOTION_FONT_LABELS[key] === family);
    } else if (rate) {
      const parsed = MotionAnimationSpeedSchema.safeParse(Number(rate));
      if (!parsed.success) return { appearance, error: "动效速度须在 0.5–2.5 倍之间。" };
      appearance.animationSpeed = parsed.data;
      speedFactor = undefined;
    } else if (stroke) {
      const parsed = MotionStrokeWidthSchema.safeParse(Number(stroke));
      if (!parsed.success) return { appearance, error: "科技流程线宽须在 1.5–6 之间。" };
      appearance.strokeWidth = parsed.data;
    } else if (relative) {
      speedFactor = relative === "快" ? 1.2 : 0.8;
      delete appearance.animationSpeed;
    } else {
      return undefined;
    }
  }
  return { appearance, speedFactor };
}

export function directorPauseRange(
  timeline: MotionTimeline,
  selection: DirectorEditSelection,
  prompt: string,
): { bounds: EditSpan; review: boolean; retakes: boolean } | { error: string } | undefined {
  const command = prompt.trim().replace(/[。！!]+$/, "");
  const pause = "(?:长)?(?:停顿|静音)(?:段|区间)?";
  const verb = "(?:去除|去掉|移除|删除|剪掉|剪除|剪去|缩短)";
  const where = "(?:全部|所有|当前(?:选中)?片段(?:内的?)?|选中片段(?:内的?)?|选定范围(?:内的?)?|范围内(?:的)?|这段(?:里的?)?|口播(?:中的?)?|[0-9.]+\\s*(?:–|-|~|到|至)\\s*[0-9.]+\\s*(?:s|秒)(?:内的?|的)?)";
  const ripple = "(?:[，,]?\\s*(?:并|然后)?\\s*(?:波纹衔接|磁力无缝衔接|无缝衔接|前移下游|自动补位))?";
  const chinese = new RegExp(`^(?:请\\s*)?(?:${verb}\\s*(?:${where}\\s*)?${pause}|(?:把|将)\\s*(?:${where}\\s*)?${pause}\\s*${verb})${ripple}$`, "i");
  const english = /^(?:please +)?(?:remove|cut|trim) +(?:all +)?(?:long +)?(?:pauses?|silence)(?: +in +(?:the +)?(?:selected clip|range))?$/i;
  const inspect = new RegExp(`^(?:请\\s*)?(?:只)?(?:查找|找出?|检查|检测|列出)\\s*(?:${where}\\s*)?${pause}(?:[，,]\\s*先别改)?$`, "i");
  const inspectRetakes = new RegExp(`^(?:请\\s*)?(?:只)?(?:查找|找出?|检查|检测|列出)\\s*(?:${where}\\s*)?(?:${pause}(?:和|与|、)(?:口误|重说)|(?:口误|重说))(?:[，,]\\s*先别改)?$`, "i");
  const retakes = inspectRetakes.test(command);
  const review = retakes || inspect.test(command);
  if (!review && !chinese.test(command) && !english.test(command)) return undefined;
  const bounds = selection.scope === "whole"
    ? { start: 0, end: timeline.durationSec }
    : resolveDirectorEditBounds(timeline, selection);
  const inline = findInlineRange(command);
  if (!bounds || (inline && !containsSpan(bounds, inline))) {
    return { error: "指令中的时间超出当前作用范围。" };
  }
  const { start, end } = inline ?? bounds;
  return { bounds: { start, end }, review, retakes };
}

const splitInstruction = /(?:在\s*)?(\d+(?:\.\d+)?)\s*(?:s|秒)(?:处)?\s*(?:剪开|切开|分割|split)/i;

function planScopedDirectorEdit(
  timeline: MotionTimeline,
  revision: number,
  agentRole: DirectorAgentRole,
  text: string,
  selection: DirectorEditSelection,
): DirectorPlanResponse {
  const replyOnly = (reply: string) => ({ agentRole, reply, batch: null, preview: null });
  const bounds = resolveDirectorEditBounds(timeline, selection);
  if (!bounds) return replyOnly(directorSelectionError(timeline, selection) ?? "请检查编辑范围。");

  const command = text.replace(/[「『“"'][^」』”"']+[」』”"']/g, "");
  const inlineRange = findInlineRange(command);
  if (inlineRange && !containsSpan(bounds, inlineRange)) return replyOnly("指令中的时间超出当前作用范围。");
  const span = inlineRange ?? bounds;
  if (/bgm|配乐|切换.{0,8}主题|竖屏|横屏|无缝|磁[力吸]|波纹|停顿|静音|语气词|粗剪/i.test(command)) {
    return replyOnly("当前范围支持片段裁剪、分割、删除、动效样式及范围内字幕修改。配乐、主题、画幅和磁力粗剪请使用整条视频范围。");
  }

  let op: MepOperation | undefined;
  let focusSec = span.start;
  const quoted = extractQuotedText(text);
  if (/字幕|台词|caption|subtitle/i.test(command)) {
    const candidates = timeline.subtitleTrack
      .filter((cue) => containsSpan(span, cue))
      .sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
    const cue = candidates[0];
    if (/删除|移除|remove/i.test(command)) {
      const match = quoted
        ? candidates.find((cue) => cue.text.includes(quoted))
        : candidates.length === 1 ? cue : undefined;
      if (!match) return replyOnly("请输入范围内要删除的字幕原文，或将范围缩小到一条完整字幕。");
      op = { op: "removeSubtitle", id: match.id };
      focusSec = match.start;
    } else if (!quoted) {
      return replyOnly("请用引号写出完整的新字幕，例如「修正后的口播文案」。");
    } else if (cue) {
      const replacement = text.match(/(?:改[为成]|替换[为成])\s*[「『“"']([^」』”"']+)[」』”"']/)?.[1] ?? quoted;
      const target = candidates.find((item) => item.text.includes(quoted)) ?? cue;
      op = { op: "patchSubtitle", id: target.id, text: replacement };
      focusSec = target.start;
    } else if (timeline.subtitleTrack.some((item) => item.start < span.end && item.end > span.start)) {
      return replyOnly("已有字幕跨过范围边界，请扩大范围覆盖整条字幕。");
    } else {
      op = { op: "addSubtitle", cue: { id: `sub_ai_${Date.now().toString(36)}`, ...span, text: quoted } };
    }
  } else {
    const selected = resolveDirectorClipTarget(timeline, selection.selectedClipId);
    const split = command.match(splitInstruction);
    const candidates = [...timeline.motionTrack, ...timeline.mediaTrack]
      .filter((clip) => containsSpan(bounds, clip))
      .filter((clip) => !split || (Number(split[1]) > clip.start && Number(split[1]) < clip.end));
    const target = selection.scope === "clip" || (selected && containsSpan(bounds, selected.clip))
      ? selected
      : candidates.length === 1
        ? resolveDirectorClipTarget(timeline, candidates[0].id)
        : undefined;
    if (!target) return replyOnly("请在时间线上选中要编辑的片段，或指定仅覆盖该片段的时间范围。");
    const { track, clip } = target;
    focusSec = clip.start;

    if (split) {
      const atSec = Number(split[1]);
      if (atSec <= clip.start + MIN_CLIP_DURATION_SEC || atSec >= clip.end - MIN_CLIP_DURATION_SEC) {
        return replyOnly("分割点须在目标片段内，并在两端留出最短片段时长。");
      }
      op = { op: "splitClip", track, id: clip.id, atSec };
      focusSec = atSec;
    } else if (/删除|remove\s*clip/i.test(command)) {
      op = { op: "removeClip", track, id: clip.id, magnetic: false };
    } else if (/裁剪|裁切|裁到|缩短|时长|调整为|trim/i.test(command)) {
      const duration = command.match(/(\d+(?:\.\d+)?)\s*(?:s|秒)/i);
      const trim = inlineRange ?? (duration && { start: clip.start, end: clip.start + Number(duration[1]) });
      if (!trim || !containsSpan(clip, trim) || trim.end - trim.start < MIN_CLIP_DURATION_SEC) {
        return replyOnly("裁剪的起止点须位于目标片段内，并保留最短片段时长。");
      }
      op = { op: "trimClip", track, id: clip.id, ...trim, magnetic: false };
      focusSec = trim.start;
    } else if (track === "motion") {
      const component = detectClipComponent(command, clip.component);
      const props = buildClipStyleProps(component, quoted, detectColorInPrompt(command));
      if (component !== clip.component || Object.keys(props).length > 0) {
        op = { op: "patchClip", id: clip.id, component, props };
      }
    }
  }

  if (!op) return replyOnly("请输入具体修改，例如「在 5.5 秒处分割」或「把字幕改为『新的字幕』」。");
  const batch: MepBatchRequest = {
    protocolVersion: "mep/1.0",
    baseRevision: revision,
    agentRole,
    reason: text.slice(0, 120),
    ops: [op],
  };
  const outside = directorBatchScopeError(timeline, selection, batch);
  if (outside) return replyOnly(outside);
  const preview = previewMepBatch(timeline, revision, batch);
  return {
    agentRole,
    reply: preview.ok ? "已生成当前范围的剪辑方案。" : `方案预演未通过：${preview.error}`,
    focusSec,
    batch,
    preview,
  };
}

function detectClipComponent(text: string, current: MotionComponentType): MotionComponentType {
  if (/电路|科技线|流程图/i.test(text)) return "TechFlowDiagram";
  if (/数据|指标|增长/i.test(text)) return "DataCounter";
  if (/对比|分屏/i.test(text)) return "SplitCompare";
  if (/金句/i.test(text)) return "HighlightQuote";
  if (/画中画|录屏/i.test(text)) return "PipOverlay";
  return current;
}

function buildClipStyleProps(
  component: MotionComponentType,
  quoted: string | null,
  accentColor: string | null,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (accentColor && component !== "SplitCompare") props.accentColor = accentColor;
  if (quoted) {
    if (component === "HighlightQuote") props.quote = quoted.slice(0, 200);
    else if (component === "DataCounter" || component === "TechFlowDiagram" || component === "SplitCompare") {
      props.headline = quoted.slice(0, 50);
    } else {
      props.title = quoted.slice(0, 60);
    }
  }
  return props;
}

function resolveTargetClip(
  timeline: MotionTimeline,
  prompt: string,
  selectedClipId?: string,
): MotionClip | undefined {
  if (/开场|第一个|第1个|开头|片头|hook/i.test(prompt)) {
    return timeline.motionTrack[0];
  }
  if (/结尾|最后|片尾|收尾/i.test(prompt)) {
    return timeline.motionTrack[timeline.motionTrack.length - 1];
  }
  const nth = prompt.match(/第\s*(\d+)\s*个/);
  if (nth) {
    const idx = Number(nth[1]) - 1;
    if (idx >= 0 && idx < timeline.motionTrack.length) {
      return timeline.motionTrack[idx];
    }
  }
  if (selectedClipId) {
    const found = timeline.motionTrack.find((c) => c.id === selectedClipId);
    if (found) return found;
  }
  return timeline.motionTrack[0];
}

/**
 * Deterministic Natural-Language -> MEP Batch Planner for the 5 ADu Director Agents.
 * Always produces a reviewable, version-checked MEP batch before mutating any state.
 */
export function planDirectorPrompt({
  timeline,
  revision,
  agentRole,
  prompt,
  selectedClipId,
  scope = "whole",
  rangeStartSec,
  rangeEndSec,
}: {
  timeline: MotionTimeline;
  revision: number;
  agentRole: DirectorAgentRole;
  prompt: string;
  selectedClipId?: string;
  scope?: ChatEditScope;
  rangeStartSec?: number;
  rangeEndSec?: number;
}): DirectorPlanResponse {
  const text = prompt.trim();
  if (vagueDirectorFeedback.test(text)) {
    return { agentRole, reply: directorClarification, needsClarification: true, batch: null, preview: null };
  }
  if (!text) {
    return {
      agentRole,
      reply: "请输入你想对视频做的调整，例如「去除停顿」「把 2–5 秒的字幕改为…」「把开场改成 3 秒并配科技 BGM」。",
      batch: null,
      preview: null,
    };
  }
  if (scope !== "whole") {
    return planScopedDirectorEdit(timeline, revision, agentRole, text, {
      scope,
      selectedClipId,
      rangeStartSec,
      rangeEndSec,
    });
  }

  const ops: MepOperation[] = [];
  let focusSec: number | undefined;

  const inlineRange = findInlineRange(text);
  const effRangeStart = inlineRange?.start;
  const effRangeEnd = inlineRange?.end;
  const targetClip = resolveTargetClip(timeline, text, selectedClipId);

  const quoted = extractQuotedText(text);
  const accentColor = detectColorInPrompt(text);

  // 0. Scoped Subtitle / Caption Edit (F04: e.g., edit caption in seconds 2–5)
  if (/字幕|台词|caption|subtitle/i.test(text) && quoted) {
    const pickBestOverlap = (rStart: number, rEnd: number) => {
      let best = undefined as (typeof timeline.subtitleTrack)[number] | undefined;
      let bestOverlap = 0;
      for (const s of timeline.subtitleTrack) {
        const overlap = Math.min(s.end, rEnd) - Math.max(s.start, rStart);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          best = s;
        }
      }
      return best;
    };
    const targetSub =
      effRangeStart !== undefined && effRangeEnd !== undefined
        ? pickBestOverlap(effRangeStart, effRangeEnd)
        : targetClip
          ? pickBestOverlap(targetClip.start, targetClip.end)
          : timeline.subtitleTrack[0];
    if (targetSub) {
      ops.push({
        op: "patchSubtitle",
        id: targetSub.id,
        text: quoted,
      });
      focusSec = targetSub.start;
    } else {
      const start = Number((effRangeStart ?? targetClip?.start ?? 0).toFixed(2));
      const end = Number(
        (effRangeEnd ?? Math.min(timeline.durationSec, start + 3)).toFixed(2),
      );
      ops.push({
        op: "addSubtitle",
        cue: {
          id: `sub_ai_${Date.now().toString(36)}`,
          start,
          end: Math.max(start + 0.5, end),
          text: quoted,
        },
      });
      focusSec = start;
    }
  }

  // 1. Canvas aspect ratio
  if (/9\s*[:：]\s*16|竖屏|抖音|reels|shorts/i.test(text)) {
    ops.push({ op: "setCanvas", width: 1080, height: 1920 });
  } else if (/16\s*[:：]\s*9|横屏|b站|youtube|发布会/i.test(text)) {
    ops.push({ op: "setCanvas", width: 1920, height: 1080 });
  }

  // 2. Theme change
  const nextTheme = detectThemeInPrompt(text);
  if (nextTheme && nextTheme !== timeline.theme) {
    ops.push({ op: "setTheme", theme: nextTheme });
  }

  // 3. Filler / silence rough cut
  if (/语气词|停顿|去静音|粗剪|紧凑|cut\s*pause|filler/i.test(text)) {
    const segments = analyzeTranscriptSegments(timeline, 0.8);
    const fillerIds = segments
      .filter((s) => s.fillers.length > 0)
      .map((s) => s.id);
    ops.push({
      op: "roughCut",
      excludeIds: fillerIds,
      trimLongPauses: true,
      pauseThresholdSec: 0.8,
      maxPauseSec: 0.35,
    });
  }

  // 4. Split at specific second
  const splitMatch = text.match(splitInstruction);
  if (splitMatch && targetClip) {
    const atSec = Number(splitMatch[1]);
    const clipAt =
      timeline.motionTrack.find(
        (c) => atSec > c.start + MIN_CLIP_DURATION_SEC && atSec < c.end - MIN_CLIP_DURATION_SEC,
      ) || targetClip;
    if (
      atSec > clipAt.start + MIN_CLIP_DURATION_SEC &&
      atSec < clipAt.end - MIN_CLIP_DURATION_SEC
    ) {
      ops.push({ op: "splitClip", track: "motion", id: clipAt.id, atSec });
    }
  }

  // 5. Remove clip
  if (/删除(?:当前|这个|该)?镜头|remove\s*clip/i.test(text) && targetClip && timeline.motionTrack.length > 1) {
    ops.push({
      op: "removeClip",
      track: "motion",
      id: targetClip.id,
      magnetic: true,
    });
  }

  // 6. Add new clip at end (quote / tech flow / data / compare / card)
  const wantsAdd = /追加|新增|插入|加一个|添加(?:一个)?(?:金句|流程图|数据|对比|卡片|开场|镜头)/i.test(text);
  if (wantsAdd) {
    let comp: MotionComponentType = "KeyPointCard";
    if (/电路|流程|科技线/i.test(text)) comp = "TechFlowDiagram";
    else if (/数据|指标|增长/i.test(text)) comp = "DataCounter";
    else if (/对比|分屏/i.test(text)) comp = "SplitCompare";
    else if (/金句|总结|收尾/i.test(text)) comp = "HighlightQuote";
    else if (/画中画|录屏|演示/i.test(text)) comp = "PipOverlay";
    else if (/开场|标题|钩子/i.test(text)) comp = "TitleHook";

    const propsPatch: Record<string, unknown> = {};
    if (accentColor && comp !== "SplitCompare") propsPatch.accentColor = accentColor;
    if (quoted) {
      if (comp === "HighlightQuote") propsPatch.quote = quoted;
      else if (comp === "DataCounter" || comp === "TechFlowDiagram" || comp === "SplitCompare") {
        propsPatch.headline = quoted.slice(0, 50);
      } else {
        propsPatch.title = quoted.slice(0, 50);
      }
    }
    ops.push({
      op: "addClip",
      clip: {
        component: comp,
        durationSec: 3.5,
        label: quoted ? quoted.slice(0, 20) : `AI 新增 ${comp}`,
        props: propsPatch,
        sfx: { name: comp === "DataCounter" ? "ding" : "pop", offsetMs: 0, volume: 0.85 },
      },
    });
  } else if (targetClip && !ops.some((o) => o.op === "removeClip")) {
    // 7. Patch existing target clip (component swap, duration, title/quote, color)
    const captionEdited = ops.some((op) => op.op === "patchSubtitle" || op.op === "addSubtitle");
    const explicitMotion = /镜头|动效|标题|钩子/i.test(text);
    const secMatch = !splitMatch && (!captionEdited || explicitMotion)
      ? text.match(/(\d+(?:\.\d+)?)\s*(?:s|秒)/i)
      : null;
    let nextComp: MotionComponentType | undefined;
    if (/电路|科技线|流程图/i.test(text) && targetClip.component !== "TechFlowDiagram") {
      nextComp = "TechFlowDiagram";
    } else if (/数据|指标|增长/i.test(text) && targetClip.component !== "DataCounter") {
      nextComp = "DataCounter";
    } else if (/对比|分屏/i.test(text) && targetClip.component !== "SplitCompare") {
      nextComp = "SplitCompare";
    } else if (/金句/i.test(text) && targetClip.component !== "HighlightQuote" && !quoted) {
      nextComp = "HighlightQuote";
    } else if (/画中画|录屏/i.test(text) && targetClip.component !== "PipOverlay") {
      nextComp = "PipOverlay";
    }

    const effectiveComp = nextComp ?? targetClip.component;
    const patchProps = buildClipStyleProps(effectiveComp, captionEdited && !explicitMotion ? null : quoted, accentColor);

    const hasPropsPatch = Object.keys(patchProps).length > 0;
    const hasDurationPatch = Boolean(secMatch) && !/3\s*秒开场/i.test(text);
    const wantsStrongHook = /3\s*秒开场|强钩子|爆款开场/i.test(text);

    if (wantsStrongHook && timeline.motionTrack[0]) {
      const first = timeline.motionTrack[0];
      ops.push({
        op: "patchClip",
        id: first.id,
        component: "TitleHook",
        end: Number((first.start + 3).toFixed(3)),
        props: {
          badge: "3秒黄金钩子",
          shake: true,
          ...(quoted ? { title: quoted.slice(0, 60) } : {}),
          ...(accentColor ? { accentColor } : {}),
        },
        sfx: { name: "whoosh", offsetMs: 0, volume: 0.92 },
      });
    } else if (nextComp || hasPropsPatch || hasDurationPatch) {
      const dur = secMatch
        ? Math.max(0.5, Math.min(20, Number(secMatch[1])))
        : undefined;
      if (!(ops.some((o) => o.op === "patchSubtitle" || o.op === "addSubtitle") && !nextComp && !accentColor && dur === undefined)) {
        ops.push({
          op: "patchClip",
          id: targetClip.id,
          ...(nextComp ? { component: nextComp } : {}),
          ...(dur !== undefined ? { end: Number((targetClip.start + dur).toFixed(3)) } : {}),
          ...(hasPropsPatch ? { props: patchProps } : {}),
        });
        if (focusSec === undefined) focusSec = targetClip.start;
      }
    }
  }

  // 8. Fast-cut pacing override (e.g., "2.5秒快切")
  if (/快切|节奏调快/i.test(text) && timeline.motionTrack.length > 0) {
    const targetDur = Number(
      (text.match(/(\d+(?:\.\d+)?)\s*秒/)?.[1] || 2.5),
    );
    const clamped = Math.max(1.2, Math.min(5, targetDur));
    for (const c of timeline.motionTrack) {
      ops.push({
        op: "trimClip",
        track: "motion",
        id: c.id,
        start: c.start,
        end: Number((c.start + clamped).toFixed(3)),
        magnetic: true,
      });
    }
  }

  // 9. BGM matching
  const bgmId = detectBgmPresetInPrompt(text, timeline);
  if (bgmId) {
    ops.push({ op: "setBgm", presetId: bgmId });
  }

  // 10. Seamless magnetic packing if requested OR if durations changed
  if (
    /无缝|衔接|对齐|磁力|紧凑|pack|align/i.test(text) ||
    ops.some((o) => o.op === "patchClip" && o.end !== undefined)
  ) {
    ops.push({ op: "packTracks" });
  }

  if (ops.length === 0) {
    // Provide helpful inspection reply when user asks a read-only question
    const totalSec = timeline.durationSec.toFixed(1);
    const rec = recommendBgmForTimeline(timeline);
    return {
      agentRole,
      reply: `当前工程「${timeline.title}」共 ${timeline.motionTrack.length} 个动效镜头、${timeline.subtitleTrack.length} 条字幕、${timeline.mediaTrack.length} 段实拍视频，总时长 ${totalSec}s（${timeline.width}×${timeline.height}）。推荐配乐：${rec.preset.name}。你可以直接告诉我具体改法，例如「把开场改为 3 秒并配科技 BGM」或「去掉语气词和长停顿」。`,
      batch: null,
      preview: null,
    };
  }

  const batch: MepBatchRequest = {
    protocolVersion: "mep/1.0",
    baseRevision: revision,
    agentRole,
    reason: text.slice(0, 120),
    ops,
  };
  const preview = previewMepBatch(timeline, revision, batch);
  const persona =
    DIRECTOR_AGENTS.find((a) => a.role === agentRole) || DIRECTOR_AGENTS[0];

  if (!preview.ok) {
    return {
      agentRole,
      reply: `${persona.name} 预演未通过安全校验：${preview.error}`,
      batch,
      preview,
    };
  }

  const deltaStr =
    preview.durationDeltaSec === 0
      ? "总时长不变"
      : preview.durationDeltaSec < 0
        ? `精简 ${Math.abs(preview.durationDeltaSec).toFixed(2)}s`
        : `增加 ${preview.durationDeltaSec.toFixed(2)}s`;

  return {
    agentRole,
    reply: `${persona.name}已生成 ${ops.length} 步确定性 MEP 修改方案（${deltaStr}），轨道与锁定校验已通过。`,
    focusSec: focusSec ?? targetClip?.start ?? 0,
    batch,
    preview,
  };
}

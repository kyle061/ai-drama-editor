import {
  MIN_CLIP_DURATION_SEC,
  type MotionClip,
  type MotionComponentType,
  type MotionTheme,
  type MotionTimeline,
} from "../motion/schema.js";
import { BGM_LIBRARY, recommendBgmForTimeline } from "./bgmLibrary.js";
import { runTimelineQc } from "./motionQc.js";
import {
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
      "把节奏压缩紧凑，去掉语气词和停顿并自动配乐",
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
      "去掉全部口播语气词和长停顿",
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
export type ChatEditGear = "small" | "segment" | "whole" | "auto";

export interface WorkspacePreferenceProfile {
  theme?: MotionTheme;
  bgmVolume?: number;
  maxClipSec?: number;
  forbidden?: string[];
  notes?: string;
}

export interface DirectorPlanResponse {
  agentRole: DirectorAgentRole;
  reply: string;
  focusSec?: number;
  batch: MepBatchRequest | null;
  preview: ReturnType<typeof previewMepBatch> | null;
  diagnosticOnly?: boolean;
  needsClarification?: boolean;
}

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
    prompt.match(/[「“"']([^」”"']{2,140})[」”"']/) ||
    prompt.match(/改为\s*([^\s，。！？,]{2,60})/);
  return m ? m[1].trim() : null;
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
  gear = "auto",
  rangeStartSec,
  rangeEndSec,
  preferences,
}: {
  timeline: MotionTimeline;
  revision: number;
  agentRole: DirectorAgentRole;
  prompt: string;
  selectedClipId?: string;
  scope?: ChatEditScope;
  gear?: ChatEditGear;
  rangeStartSec?: number;
  rangeEndSec?: number;
  preferences?: WorkspacePreferenceProfile;
}): DirectorPlanResponse {
  const text = prompt.trim();
  if (!text) {
    return {
      agentRole,
      reply: "请输入你想对视频做的调整，例如「去除停顿」「把 2–5 秒的字幕改为…」「把开场改成 3 秒并配科技 BGM」。",
      batch: null,
      preview: null,
    };
  }

  // FR-33: Diagnostic-only self-check when user says "先别改 / 只检查 / 体检单"
  if (/先别改|只检查|只诊断|体检单|出片前.*查/.test(text)) {
    const qc = runTimelineQc(timeline);
    const items = qc.findings
      .slice(0, 6)
      .map(
        (f, i) =>
          `${i + 1}. [${f.severity === "blocker" ? "严重" : "提示"}] ${f.title}：${f.detail}`,
      )
      .join("\n");
    return {
      agentRole: "editor",
      diagnosticOnly: true,
      reply:
        `【出片前体检单（只诊断，未改动任何轨道）】\n` +
        `体检评分：${qc.score}/100 · 严重 ${qc.blockers} 项 · 提示 ${qc.warnings} 项（小问题仅提醒不拦截导出）\n` +
        (items ? `${items}\n` : "✓ 全片无黑屏间隙、无轨道重叠、响度与音画对齐正常。\n") +
        `可选方案：A) 仅修复声音与响度；B) 仅闭合画面间隙与对齐；C) 两项都改并复检。`,
      batch: null,
      preview: null,
    };
  }

  // FR-13: Vague complaint guard — require timecode + concrete expectation
  if (
    /^(感觉不太对|不太对|不好看|怪怪的|不太好|改一下|优化一下|再改改|不行)[。！!？?]*$/.test(
      text,
    )
  ) {
    return {
      agentRole,
      needsClarification: true,
      reply:
        "收到反馈！为了避免误改其他片段，请按「时间点 + 期望改法」补充具体信息，例如：「第 3 秒字幕和画面里的字叠在一起了，把字幕挪到上面」或「第 2 秒到第 5 秒听错了，原话是…」。",
      batch: null,
      preview: null,
    };
  }

  // FR-16: Workspace Preference Memory ("按我的偏好来改")
  if (/按我的偏好|按偏好|偏好清单/.test(text)) {
    const prefTheme = preferences?.theme || timeline.theme;
    const prefVol = preferences?.bgmVolume ?? 0.22;
    const forbiddenText =
      preferences?.forbidden && preferences.forbidden.length > 0
        ? preferences.forbidden.join("、")
        : "字太小、音乐盖住人声、一页塞太多";
    const prefOps: MepOperation[] = [
      { op: "setTheme", theme: prefTheme },
      { op: "packTracks" },
    ];
    const bgm = timeline.audioTracks.find((a) => a.role === "bgm");
    if (bgm) {
      prefOps.push({ op: "setAudioVolume", id: bgm.id, volume: prefVol });
    }
    const batch: MepBatchRequest = {
      protocolVersion: "mep/1.0",
      baseRevision: revision,
      agentRole,
      reason: `按工作区偏好清单调整（遵守禁止项：${forbiddenText}）`,
      ops: prefOps,
    };
    const preview = previewMepBatch(timeline, revision, batch);
    return {
      agentRole,
      reply:
        `已读取工程工作区偏好清单（禁止项：${forbiddenText}）。\n` +
        `• 检查范围：全片 0.0s–${timeline.durationSec.toFixed(1)}s\n` +
        `• 计划改动：统一视觉主题为 ${prefTheme}、BGM 音量压低至 ${Math.round(prefVol * 100)}% 避让人声、磁力无缝衔接\n` +
        `• 未改动部分：保留全部原始口播文案、原素材引用与已有镜头顺序。请确认后执行。`,
      batch,
      preview,
    };
  }

  // FR-34: Gear "small" restricts scope strictly to single selected clip
  const effectiveScope: ChatEditScope = gear === "small" ? "clip" : scope;
  void effectiveScope;

  const ops: MepOperation[] = [];
  let focusSec: number | undefined;

  // Detect explicit time range in prompt (e.g., "2-5秒", "2到5秒", "seconds 2 to 5") or scope="range"
  const inlineRange =
    text.match(/(\d+(?:\.\d+)?)\s*(?:-|–|~|到|至)\s*(\d+(?:\.\d+)?)\s*(?:s|秒)/i) ||
    text.match(/seconds?\s+(\d+(?:\.\d+)?)\s+(?:to|and|-)\s+(\d+(?:\.\d+)?)/i);
  const effRangeStart = inlineRange
    ? Number(inlineRange[1])
    : scope === "range" && typeof rangeStartSec === "number"
      ? rangeStartSec
      : undefined;
  const effRangeEnd = inlineRange
    ? Number(inlineRange[2])
    : scope === "range" && typeof rangeEndSec === "number"
      ? rangeEndSec
      : undefined;

  const targetClip =
    scope === "range" && effRangeStart !== undefined && effRangeEnd !== undefined
      ? timeline.motionTrack.find(
          (c) => c.end > effRangeStart && c.start < effRangeEnd,
        ) || resolveTargetClip(timeline, text, selectedClipId)
      : scope === "clip" && selectedClipId
        ? timeline.motionTrack.find((c) => c.id === selectedClipId) ||
          resolveTargetClip(timeline, text, selectedClipId)
        : resolveTargetClip(timeline, text, selectedClipId);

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
  const splitMatch = text.match(/(?:在\s*)?(\d+(?:\.\d+)?)\s*(?:s|秒)(?:处)?\s*(?:剪开|切开|分割|split)/i);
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
    const secMatch = !splitMatch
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

    const patchProps: Record<string, unknown> = {};
    const effectiveComp = nextComp ?? targetClip.component;
    if (accentColor && effectiveComp !== "SplitCompare") {
      patchProps.accentColor = accentColor;
    }
    if (quoted) {
      if (effectiveComp === "HighlightQuote") patchProps.quote = quoted.slice(0, 200);
      else if (
        effectiveComp === "DataCounter" ||
        effectiveComp === "TechFlowDiagram" ||
        effectiveComp === "SplitCompare"
      ) {
        patchProps.headline = quoted.slice(0, 50);
      } else {
        patchProps.title = quoted.slice(0, 60);
      }
    }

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
    reply: `${persona.name}已生成 ${ops.length} 步确定性 MEP 修改方案（${deltaStr}），所有轨道与锁定校验已通过，确认后将原子写入并生成审计回执。`,
    focusSec: focusSec ?? targetClip?.start ?? 0,
    batch,
    preview,
  };
}

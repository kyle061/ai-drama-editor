import type { AudioClip, MotionTimeline } from "../motion/schema.js";

export interface BgmPreset {
  id: string;
  name: string;
  mood: string;
  category: "专注" | "动感" | "温暖";
  bpm: number;
  tags: string[];
  defaultVolume: number;
  accentColor: string;
  description: string;
}

export const BGM_LIBRARY: BgmPreset[] = [
  {
    id: "tech-pulse",
    name: "科技脉动 · Tech Pulse",
    mood: "硬核科技 / 极客解说",
    category: "动感",
    bpm: 122,
    tags: ["科技线条", "AI 工作流", "数据拆解"],
    defaultVolume: 0.26,
    accentColor: "#0a84ff",
    description: "清晰合成器脉冲与轻节奏底鼓，贴合科技流程图与代码演示。",
  },
  {
    id: "apple-minimal",
    name: "极简发布会 · Keynote",
    mood: "高端克制 / 产品发布",
    category: "专注",
    bpm: 96,
    tags: ["Apple 风格", "产品展示", "极简质感"],
    defaultVolume: 0.24,
    accentColor: "#64d2ff",
    description: "通透电钢和弦与柔和空气感铺底，突出人声口播清晰度。",
  },
  {
    id: "cyber-drift",
    name: "流光卡点 · Cyber Drift",
    mood: "快节奏 / 爆款短视频",
    category: "动感",
    bpm: 128,
    tags: ["快节奏", "卡点转场", "高燃开场"],
    defaultVolume: 0.28,
    accentColor: "#bf5af2",
    description: "强节拍推进感，适合 3 秒高能开场与多段快切对比。",
  },
  {
    id: "warm-story",
    name: "温和叙事 · Warm Talk",
    mood: "知识口播 / 深度分享",
    category: "温暖",
    bpm: 88,
    tags: ["口播干货", "金句沉淀", "不抢人声"],
    defaultVolume: 0.22,
    accentColor: "#ff9f0a",
    description: "温暖低频和弦铺底，自动侧链避让后几乎零干扰。",
  },
  {
    id: "cinematic-rise",
    name: "推进反转 · Cinematic Rise",
    mood: "对比反转 / 观点输出",
    category: "动感",
    bpm: 110,
    tags: ["痛点对比", "情绪递进", "强记忆点"],
    defaultVolume: 0.27,
    accentColor: "#30d158",
    description: "层层递进的律动感，适合前后对比分屏与数据翻倍揭示。",
  },
  {
    id: "lofi-focus",
    name: "轻律教程 · Lo-Fi Focus",
    mood: "实操录屏 / 轻松讲解",
    category: "专注",
    bpm: 82,
    tags: ["录屏教程", "画中画", "长时间观看"],
    defaultVolume: 0.22,
    accentColor: "#ff375f",
    description: "舒缓 Lo-Fi 律动，适合画中画实操与软件教学视频。",
  },
];

export interface BgmRecommendation {
  preset: BgmPreset;
  score: number;
  reason: string;
  trimStartSec: number;
  trimEndSec: number;
}

/**
 * Analyze the current timeline's theme, components, and cut pacing to recommend
 * the best-fitting BGM preset and exact auto-trim range.
 */
export function recommendBgmForTimeline(
  timeline: MotionTimeline,
): BgmRecommendation {
  const clips = timeline.motionTrack || [];
  const components = new Set(clips.map((c) => c.component));
  const avgClipSec =
    clips.length > 0
      ? clips.reduce((acc, c) => acc + (c.end - c.start), 0) / clips.length
      : 3.5;

  let bestId = "apple-minimal";
  let score = 92;
  let reason = "匹配当前极简视觉主题与口播节奏";

  if (components.has("TechFlowDiagram") || timeline.theme === "midnight-cyan") {
    bestId = "tech-pulse";
    score = 97;
    reason = "检测到科技线条流程图 / 午夜青主题，推荐 122 BPM 科技脉动";
  } else if (avgClipSec <= 2.8) {
    bestId = "cyber-drift";
    score = 95;
    reason = `平均镜头仅 ${avgClipSec.toFixed(1)}s 属于快节奏剪辑，推荐 128 BPM 流光卡点`;
  } else if (components.has("SplitCompare") && components.has("DataCounter")) {
    bestId = "cinematic-rise";
    score = 94;
    reason = "包含对比分屏与数据增长镜头，推荐递进节奏突出反转张力";
  } else if (components.has("PipOverlay")) {
    bestId = "lofi-focus";
    score = 93;
    reason = "包含实拍/录屏画中画教学，推荐轻律 Lo-Fi 保持专注不抢人声";
  } else if (components.has("HighlightQuote") && clips.length <= 3) {
    bestId = "warm-story";
    score = 93;
    reason = "偏重观点与金句表达，推荐温和叙事铺底";
  }

  const preset = BGM_LIBRARY.find((p) => p.id === bestId) || BGM_LIBRARY[0];
  const duration = Number(Math.max(2, timeline.durationSec || 12).toFixed(2));

  return {
    preset,
    score,
    reason: `${reason}。应用后对齐 ${duration}s，并添加淡入淡出。`,
    trimStartSec: 0,
    trimEndSec: duration,
  };
}

/**
 * Apply a BGM preset to the timeline, replacing any previous auto-BGM track
 * and precisely trimming it to match the current video duration.
 */
export function applyBgmToTimeline(
  timeline: MotionTimeline,
  preset: BgmPreset,
  options: { volume?: number; startSec?: number; endSec?: number } = {},
): MotionTimeline {
  const start = Number(Math.max(0, options.startSec ?? 0).toFixed(3));
  const end = Number(
    Math.max(start + 1, options.endSec ?? timeline.durationSec).toFixed(3),
  );
  const volume = options.volume ?? preset.defaultVolume;
  const dur = Number((end - start).toFixed(2));

  const bgmClip: AudioClip = {
    id: `bgm_${preset.id}`,
    src: `/__motion/bgm/${encodeURIComponent(preset.id)}?duration=${dur}`,
    label: `BGM · ${preset.name} (${preset.bpm} BPM)`,
    role: "bgm",
    start,
    end,
    volume,
    fadeInSec: Number(Math.min(0.3, dur / 4).toFixed(3)),
    fadeOutSec: Number(Math.min(1.2, dur / 4).toFixed(3)),
    lufsTarget: -16,
  };

  const keptNonBgm = (timeline.audioTracks || []).filter(
    (track) => track.role !== "bgm",
  );

  return {
    ...timeline,
    audioTracks: [...keptNonBgm, bgmClip],
  };
}

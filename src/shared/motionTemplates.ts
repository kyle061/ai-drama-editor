import {
  MIN_CLIP_DURATION_SEC,
  TimelineSchema,
  defaultPropsFor,
  validateTimeline,
  type AudioClip,
  type CanvasOverlay,
  type MotionClip,
  type MotionTheme,
  type MotionTimeline,
  type SubtitleCue,
} from "../motion/schema.js";
import { captionWordSpans } from "../motion/captionWords.js";
import { computeTimelineDurationSec } from "../motion/timelineActions.js";
import { BGM_LIBRARY, applyBgmToTimeline } from "./bgmLibrary.js";

export interface MotionTemplatePreset {
  id: string;
  name: string;
  category: "口播爆款" | "科技科普" | "产品发布" | "痛点转化" | "录屏教程" | "节奏卡点";
  aspect: "9:16" | "16:9";
  theme: MotionTheme;
  bgmPresetId: string;
  durationSec: number;
  description: string;
  tags: string[];
  accentColor: string;
  build: (topic?: string) => {
    width: number;
    height: number;
    theme: MotionTheme;
    motionTrack: MotionClip[];
    subtitleTrack: SubtitleCue[];
  };
}

export const MOTION_TEMPLATES: MotionTemplatePreset[] = [
  {
    id: "viral-talking-head",
    name: "口播爆款 · 3秒黄金钩子",
    category: "口播爆款",
    aspect: "9:16",
    theme: "apple-pro-dark",
    bgmPresetId: "cyber-drift",
    durationSec: 13.5,
    description: "用工程标题开场，将口播字幕的实测词时间用于要点动效。",
    tags: ["9:16", "高完播", "口播通用"],
    accentColor: "#ff375f",
    build: (topic = "AI 自动剪辑效率翻倍") => ({
      width: 1080,
      height: 1920,
      theme: "apple-pro-dark",
      motionTrack: [
        {
          id: "tpl_vh_01",
          label: "3秒爆款钩子",
          start: 0,
          end: 3.0,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.92 },
          props: {
            ...defaultPropsFor("TitleHook"),
            badge: "3秒黄金开场",
            title: topic.slice(0, 28),
            highlight: topic.slice(0, 6),
            subtitle: "别再用老办法一帧帧手拖时间线了",
            accentColor: "#ff375f",
            highlightColor: "#ffd60a",
            shake: true,
          },
        } as MotionClip,
        {
          id: "tpl_vh_02",
          label: "核心破局点",
          start: 3.0,
          end: 6.5,
          component: "KeyPointCard",
          sfx: { name: "pop", offsetMs: 30, volume: 0.85 },
          props: {
            ...defaultPropsFor("KeyPointCard"),
            index: "01",
            title: "指令直控时间线",
            description: "自然语言直接转化为可审核、可撤销的原子剪辑操作。",
            icon: "zap",
            accentColor: "#64d2ff",
          },
        } as MotionClip,
        {
          id: "tpl_vh_03",
          label: "效率实测数据",
          start: 6.5,
          end: 10.0,
          component: "DataCounter",
          sfx: { name: "ding", offsetMs: 60, volume: 0.85 },
          props: {
            headline: "制作效率真实对比",
            caption: "同样成片质量，耗时大幅压缩",
            accentColor: "#30d158",
            layout: "bars",
            metrics: [
              { label: "粗剪提速", from: 1, to: 8, unit: "倍", prefix: "", decimals: 0, progress: 90 },
              { label: "返工成本降低", from: 0, to: 85, unit: "%", prefix: "-", decimals: 0, progress: 85 },
            ],
          },
        } as MotionClip,
        {
          id: "tpl_vh_04",
          label: "金句升华收尾",
          start: 10.0,
          end: 13.5,
          component: "HighlightQuote",
          sfx: { name: "tap", offsetMs: 40, volume: 0.8 },
          props: {
            ...defaultPropsFor("HighlightQuote"),
            quote: "把重复劳动交给代码与 AI，把时间留给真正的故事与表达。",
            speaker: "ClipForge",
            keywords: ["代码与 AI", "故事与表达"],
          },
        } as MotionClip,
      ],
      subtitleTrack: [
        { id: "sub_vh_1", start: 0.1, end: 2.9, text: `${topic}，今天 15 秒讲透底层方法。`, highlightWords: [topic.slice(0, 6)] },
        { id: "sub_vh_2", start: 3.1, end: 6.4, text: "用自然语言直接生成确定性时间线操作，改错一键回滚。", highlightWords: ["确定性时间线", "一键回滚"] },
        { id: "sub_vh_3", start: 6.6, end: 9.9, text: "实测粗剪提速 8 倍，返工成本直接下降 85%。", highlightWords: ["8 倍", "85%"] },
        { id: "sub_vh_4", start: 10.1, end: 13.4, text: "让 AI 负责执行精度，你只管创意与表达。", highlightWords: ["执行精度", "创意与表达"] },
      ],
    }),
  },
  {
    id: "tech-circuit-explainer",
    name: "科技拆解 · 4步电路流程图",
    category: "科技科普",
    aspect: "9:16",
    theme: "midnight-cyan",
    bgmPresetId: "tech-pulse",
    durationSec: 16.5,
    description: "午夜青极客质感，包含 SVG 电路连线流程图、数据增长柱与精准转场音效。",
    tags: ["科技线条", "AI工作流", "科普讲解"],
    accentColor: "#0a84ff",
    build: (topic = "AI 工业化视频流水线") => ({
      width: 1080,
      height: 1920,
      theme: "midnight-cyan",
      motionTrack: [
        {
          id: "tpl_tc_01",
          label: "科技破题",
          start: 0,
          end: 3.5,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.9 },
          props: {
            ...defaultPropsFor("TitleHook"),
            badge: "TECH ARCHITECTURE",
            title: topic.slice(0, 28),
            highlight: "AI",
            subtitle: "从脚本拆解到自动质检的 4 步闭环",
            accentColor: "#0a84ff",
            highlightColor: "#64d2ff",
          },
        } as MotionClip,
        {
          id: "tpl_tc_02",
          label: "电路连线工作流",
          start: 3.5,
          end: 9.0,
          component: "TechFlowDiagram",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.85 },
          props: defaultPropsFor("TechFlowDiagram"),
        } as MotionClip,
        {
          id: "tpl_tc_03",
          label: "核心指标对比",
          start: 9.0,
          end: 13.0,
          component: "DataCounter",
          sfx: { name: "ding", offsetMs: 60, volume: 0.85 },
          props: {
            headline: "代码式剪辑实测表现",
            caption: "局部增量缓存 + 自动侧链混音",
            accentColor: "#30d158",
            layout: "bars",
            metrics: [
              { label: "单人月产高质量视频", from: 2, to: 14, unit: "条", prefix: "", decimals: 0, progress: 92 },
              { label: "增量重渲染提速", from: 1, to: 5.5, unit: "x", prefix: "", decimals: 1, progress: 88 },
            ],
          },
        } as MotionClip,
        {
          id: "tpl_tc_04",
          label: "技术总结",
          start: 13.0,
          end: 16.5,
          component: "HighlightQuote",
          sfx: { name: "tap", offsetMs: 40, volume: 0.75 },
          props: {
            ...defaultPropsFor("HighlightQuote"),
            quote: "好工具不是替代创作者，而是让每个想法都能以代码级精度落地。",
            speaker: "ClipForge",
            keywords: ["代码级精度"],
          },
        } as MotionClip,
      ],
      subtitleTrack: [
        { id: "sub_tc_1", start: 0.1, end: 3.4, text: `拆解 ${topic}，看看 AI 如何直接操控时间线。`, highlightWords: ["操控时间线"] },
        { id: "sub_tc_2", start: 3.6, end: 8.9, text: "选题脚本、电路动效、自动混音与局部缓存四步无缝串联。", highlightWords: ["电路动效", "局部缓存"] },
        { id: "sub_tc_3", start: 9.1, end: 12.9, text: "单人月产 14 条视频，局部修改重渲染直接提速 5.5 倍。", highlightWords: ["14 条", "5.5 倍"] },
        { id: "sub_tc_4", start: 13.1, end: 16.4, text: "让每个创意都能以代码级精度快速成片。", highlightWords: ["代码级精度"] },
      ],
    }),
  },
  {
    id: "keynote-product-launch",
    name: "极简发布会 · Apple Keynote",
    category: "产品发布",
    aspect: "16:9",
    theme: "editorial-light",
    bgmPresetId: "apple-minimal",
    durationSec: 14.0,
    description: "16:9 横屏高级感发布会版式，适合产品发布、Demo 演示与 B 站/YouTube 宣发。",
    tags: ["16:9", "产品发布", "极简浅色"],
    accentColor: "#64d2ff",
    build: (topic = "新一代 AI 视频导演工作台") => ({
      width: 1920,
      height: 1080,
      theme: "editorial-light",
      motionTrack: [
        {
          id: "tpl_kn_01",
          label: "发布会主题揭晓",
          start: 0,
          end: 3.5,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.8 },
          props: {
            ...defaultPropsFor("TitleHook"),
            badge: "KEYNOTE 2026",
            title: topic.slice(0, 28),
            highlight: "AI",
            subtitle: "所想即所剪，确定性代码协议驱动",
            accentColor: "#0a84ff",
            highlightColor: "#0a84ff",
            shake: false,
          },
        } as MotionClip,
        {
          id: "tpl_kn_02",
          label: "新旧代际对比",
          start: 3.5,
          end: 7.5,
          component: "SplitCompare",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.8 },
          props: {
            headline: "从手动关键帧到协议化剪辑",
            direction: "horizontal",
            before: {
              badge: "过去",
              title: "繁琐手拖与黑盒返工",
              points: ["改一句台词重对齐半小时", "缺少自动安全质检"],
              accentColor: "#ff453a",
            },
            after: {
              badge: "现在",
              title: "MEP 确定性 AI 导演",
              points: ["自然语言精准定位每一帧", "导出前自动黑屏与响度校验"],
              accentColor: "#30d158",
            },
          },
        } as MotionClip,
        {
          id: "tpl_kn_03",
          label: "界面聚焦展示",
          start: 7.5,
          end: 11.0,
          component: "PipOverlay",
          sfx: { name: "pop", offsetMs: 30, volume: 0.8 },
          props: {
            ...defaultPropsFor("PipOverlay"),
            title: "实时时间线与审计回执",
            caption: "每一步 AI 改动均可预览对比并单步回滚",
          },
        } as MotionClip,
        {
          id: "tpl_kn_04",
          label: "发布会结语",
          start: 11.0,
          end: 14.0,
          component: "HighlightQuote",
          sfx: { name: "ding", offsetMs: 40, volume: 0.8 },
          props: {
            ...defaultPropsFor("HighlightQuote"),
            quote: "自由创作，零失控返工。",
            speaker: topic.slice(0, 30),
            keywords: ["自由创作", "零失控返工"],
            accentColor: "#0a84ff",
          },
        } as MotionClip,
      ],
      subtitleTrack: [
        { id: "sub_kn_1", start: 0.1, end: 3.4, text: `欢迎认识 ${topic}。`, highlightWords: [topic.slice(0, 8)] },
        { id: "sub_kn_2", start: 3.6, end: 7.4, text: "告别繁琐手工关键帧，用 MEP 协议实现精准可逆的 AI 剪辑。", highlightWords: ["MEP 协议", "精准可逆"] },
        { id: "sub_kn_3", start: 7.6, end: 10.9, text: "每一处改动实时预览、自动质检，随时一步撤回。", highlightWords: ["自动质检", "一步撤回"] },
        { id: "sub_kn_4", start: 11.1, end: 13.9, text: "自由创作，零失控返工。", highlightWords: ["零失控返工"] },
      ],
    }),
  },
  {
    id: "pain-point-conversion",
    name: "痛点反转 · 前后对比转化",
    category: "痛点转化",
    aspect: "9:16",
    theme: "liquid-glass",
    bgmPresetId: "cinematic-rise",
    durationSec: 12.0,
    description: "直击用户痛点 -> 前后分屏强对比 -> 核心卖点卡片，适合知识付费与产品种草。",
    tags: ["强对比", "液态玻璃", "高转化"],
    accentColor: "#30d158",
    build: (topic = "为什么你的视频总是剪得慢") => ({
      width: 1080,
      height: 1920,
      theme: "liquid-glass",
      motionTrack: [
        {
          id: "tpl_pc_01",
          label: "痛点提问",
          start: 0,
          end: 3.0,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.9 },
          props: {
            ...defaultPropsFor("TitleHook"),
            badge: "痛点直击",
            title: topic.slice(0, 28),
            highlight: "慢",
            subtitle: "90% 的时间都浪费在重复对齐与返工上",
            accentColor: "#ff9f0a",
            highlightColor: "#ff453a",
          },
        } as MotionClip,
        {
          id: "tpl_pc_02",
          label: "前后效果对比",
          start: 3.0,
          end: 7.5,
          component: "SplitCompare",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.85 },
          props: defaultPropsFor("SplitCompare"),
        } as MotionClip,
        {
          id: "tpl_pc_03",
          label: "立即行动总结",
          start: 7.5,
          end: 12.0,
          component: "KeyPointCard",
          sfx: { name: "ding", offsetMs: 40, volume: 0.85 },
          props: {
            ...defaultPropsFor("KeyPointCard"),
            index: "NOW",
            title: "一套模板无限复用",
            description: "导出 .motion 工程包，换文案即可批量生成下一条爆款。",
            icon: "target",
            accentColor: "#30d158",
          },
        } as MotionClip,
      ],
      subtitleTrack: [
        { id: "sub_pc_1", start: 0.1, end: 2.9, text: `${topic}？核心原因其实只有一个。`, highlightWords: ["核心原因"] },
        { id: "sub_pc_2", start: 3.1, end: 7.4, text: "传统手拖改一处动全身，而代码时间轴支持精准局部替换。", highlightWords: ["精准局部替换"] },
        { id: "sub_pc_3", start: 7.6, end: 11.9, text: "保存为 .motion 模板，换上文案 30 秒出下一条。", highlightWords: [".motion 模板", "30 秒"] },
      ],
    }),
  },
  {
    id: "tutorial-pip-walkthrough",
    name: "录屏实操 · 画中画教程",
    category: "录屏教程",
    aspect: "16:9",
    theme: "apple-pro-dark",
    bgmPresetId: "lofi-focus",
    durationSec: 12.0,
    description: "软件教学与录屏讲解模板，自带画中画局部放大框选与柔和 Lo-Fi 配乐。",
    tags: ["16:9", "画中画聚焦", "软件教学"],
    accentColor: "#bf5af2",
    build: (topic = "3步上手代码式视频剪辑") => ({
      width: 1920,
      height: 1080,
      theme: "apple-pro-dark",
      motionTrack: [
        {
          id: "tpl_tp_01",
          label: "教程开场",
          start: 0,
          end: 3.0,
          component: "TitleHook",
          sfx: { name: "pop", offsetMs: 0, volume: 0.85 },
          props: {
            ...defaultPropsFor("TitleHook"),
            badge: "STEP-BY-STEP",
            title: topic.slice(0, 28),
            highlight: "3步",
            subtitle: "新手也能 5 分钟出片的保姆级实操",
            accentColor: "#bf5af2",
          },
        } as MotionClip,
        {
          id: "tpl_tp_02",
          label: "操作区局部放大",
          start: 3.0,
          end: 7.5,
          component: "PipOverlay",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.8 },
          props: defaultPropsFor("PipOverlay"),
        } as MotionClip,
        {
          id: "tpl_tp_03",
          label: "实操要点沉淀",
          start: 7.5,
          end: 12.0,
          component: "KeyPointCard",
          sfx: { name: "ding", offsetMs: 50, volume: 0.8 },
          props: {
            ...defaultPropsFor("KeyPointCard"),
            index: "TIP",
            title: "导出前一键安全质检",
            description: "自动检查黑屏空隙、音画同步与响度峰值，零失误交付。",
            icon: "check",
            accentColor: "#30d158",
          },
        } as MotionClip,
      ],
      subtitleTrack: [
        { id: "sub_tp_1", start: 0.1, end: 2.9, text: `今天带大家 ${topic}。`, highlightWords: [topic.slice(0, 8)] },
        { id: "sub_tp_2", start: 3.1, end: 7.4, text: "看这里高亮聚焦的参数检查器，修改任何字段实时生效。", highlightWords: ["参数检查器", "实时生效"] },
        { id: "sub_tp_3", start: 7.6, end: 11.9, text: "最后点击一键质检并导出 -16 LUFS 专业成片。", highlightWords: ["一键质检", "-16 LUFS"] },
      ],
    }),
  },
  {
    id: "photo-beat-story",
    name: "旅拍照片卡点 · 视觉叙事",
    category: "节奏卡点",
    aspect: "9:16",
    theme: "liquid-glass",
    bgmPresetId: "warm-story",
    durationSec: 14.0,
    description: "五张照片按实际配乐节拍切换，支持横屏和竖屏。",
    tags: ["照片卡点", "5 镜头", "视觉故事"],
    accentColor: "#ff9f0a",
    build: (topic = "周末城市光影随拍") => ({
      width: 1080,
      height: 1920,
      theme: "liquid-glass",
      motionTrack: [
        {
          id: "tpl_pb_01",
          label: "封面定场（照片槽 1）",
          start: 0,
          end: 2.8,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.8 },
          props: {
            ...defaultPropsFor("TitleHook"),
            badge: "VISUAL STORY",
            title: topic.slice(0, 26),
            highlight: topic.slice(0, 4),
            subtitle: "按音乐鼓点自动切换 5 组镜头",
            accentColor: "#ff9f0a",
            highlightColor: "#ffd60a",
            shake: false,
          },
        } as MotionClip,
        {
          id: "tpl_pb_02",
          label: "照片卡点镜头 2",
          start: 2.8,
          end: 5.6,
          component: "PipOverlay",
          sfx: { name: "tap", offsetMs: 0, volume: 0.7 },
          props: {
            ...defaultPropsFor("PipOverlay"),
            title: "镜头 02 · 晨光初现",
            caption: "在素材库拖入第 2 张照片或空镜替换",
            accentColor: "#ff9f0a",
          },
        } as MotionClip,
        {
          id: "tpl_pb_03",
          label: "照片卡点镜头 3",
          start: 5.6,
          end: 8.4,
          component: "PipOverlay",
          sfx: { name: "tap", offsetMs: 0, volume: 0.7 },
          props: {
            ...defaultPropsFor("PipOverlay"),
            title: "镜头 03 · 细节特写",
            caption: "在素材库拖入第 3 张照片或空镜替换",
            accentColor: "#ffd60a",
          },
        } as MotionClip,
        {
          id: "tpl_pb_04",
          label: "照片卡点镜头 4",
          start: 8.4,
          end: 11.2,
          component: "KeyPointCard",
          sfx: { name: "pop", offsetMs: 20, volume: 0.75 },
          props: {
            ...defaultPropsFor("KeyPointCard"),
            index: "04",
            title: "高潮转场瞬间",
            description: "可开启时间轴「节拍卡点」自动将 5 个镜头切点吸附到鼓点。",
            accentColor: "#ff9f0a",
          },
        } as MotionClip,
        {
          id: "tpl_pb_05",
          label: "落版金句（照片槽 5）",
          start: 11.2,
          end: 14.0,
          component: "HighlightQuote",
          sfx: { name: "ding", offsetMs: 40, volume: 0.8 },
          props: {
            ...defaultPropsFor("HighlightQuote"),
            quote: `记录每一个值得珍藏的瞬间 —— ${topic}`,
            speaker: "ClipForge",
            keywords: [topic.slice(0, 6)],
            accentColor: "#ffd60a",
          },
        } as MotionClip,
      ],
      subtitleTrack: [
        { id: "sub_pb_1", start: 0.2, end: 2.6, text: topic, highlightWords: [topic.slice(0, 4)] },
        { id: "sub_pb_2", start: 11.4, end: 13.8, text: "把生活剪成一首有节奏的视觉诗。", highlightWords: ["视觉诗"] },
      ],
    }),
  },
];

export interface TemplateEmptySlot {
  id: string;
  slotName: string;
  kind: "media" | "pip" | "subtitle" | "audio";
  hint: string;
}

/**
 * F08: Identify empty or placeholder media/subtitle slots after applying a template
 * so the creator immediately knows what footage to drop in.
 */
export function inspectTemplateEmptySlots(
  timeline: MotionTimeline,
): TemplateEmptySlot[] {
  const slots: TemplateEmptySlot[] = [];
  if (timeline.mediaTrack.length === 0) {
    slots.push({
      id: "slot_main_media",
      slotName: "主画面实拍 / 照片轨道",
      kind: "media",
      hint: "在左侧「素材」页拖入视频或照片并加入时间线",
    });
  }
  for (const clip of timeline.motionTrack) {
    if (clip.component === "PipOverlay") {
      const p = clip.props as { mediaSrc?: string; mediaType?: string };
      if (!p.mediaSrc || p.mediaType === "demo") {
        slots.push({
          id: `slot_pip_${clip.id}`,
          slotName: `画中画槽位「${clip.label || clip.id}」`,
          kind: "pip",
          hint: `在 ${clip.start.toFixed(1)}s–${clip.end.toFixed(1)}s 的镜头属性中拖入或选择录屏、照片`,
        });
      }
    }
  }
  for (const overlay of timeline.canvasOverlays ?? []) {
    if (overlay.type === "image" && !overlay.imageSrc) {
      slots.push({
        id: `slot_overlay_${overlay.id}`,
        slotName: `图片槽位「${overlay.label || overlay.text}」`,
        kind: "media",
        hint: "选中画布图层，在属性中选择已导入的图片",
      });
    }
  }
  if (timeline.subtitleTrack.length === 0) {
    slots.push({
      id: "slot_subtitles",
      slotName: "字幕 / 口播文稿槽位",
      kind: "subtitle",
      hint: "在「字幕」页执行音频转写或导入 SRT",
    });
  }
  if (!timeline.audioTracks.some((a) => a.role === "voice")) {
    slots.push({
      id: "slot_voice",
      slotName: "口播人声轨道（可选）",
      kind: "audio",
      hint: "如为口播节目，请导入人声视频或音频",
    });
  }
  return slots;
}

function findTemplate(templateId: string): MotionTemplatePreset {
  const template = MOTION_TEMPLATES.find((entry) => entry.id === templateId);
  if (!template) throw new Error("找不到这个模板。");
  return template;
}

/** Render the catalog example without referencing the open project or its files. */
export function previewTemplate(
  templateId: string,
  topic?: string,
): MotionTimeline {
  return buildTemplatePreview(findTemplate(templateId), topic);
}

function buildTemplatePreview(
  template: MotionTemplatePreset,
  topic?: string,
): MotionTimeline {
  const built = template.build(topic?.trim() || undefined);
  return {
    ...built,
    version: "1.0",
    title: template.name,
    fps: 30,
    durationSec: template.durationSec,
    mediaTrack: [],
    audioTracks: [],
    canvasOverlays: [],
  };
}

function reserveId(used: Set<string>, id: string): string {
  let next = id;
  let suffix = 2;
  while (used.has(next)) next = `${id}_${suffix++}`;
  used.add(next);
  return next;
}

export function instantiateTemplate(
  baseTimeline: MotionTimeline,
  templateId: string,
  topic?: string,
  includeBgm = true,
  draftSlots?: readonly MotionClip[],
): MotionTimeline {
  const tpl = findTemplate(templateId);
  const title = topic?.trim() || baseTimeline.title.trim() || "未命名工程";
  const example = buildTemplatePreview(tpl, title);
  const style = tpl.id === "viral-talking-head"
    ? bindTalkingHead(baseTimeline, example, title, draftSlots)
    : bindCatalogStyle(baseTimeline, example, title);
  const preset = BGM_LIBRARY.find((b) => b.id === tpl.bgmPresetId);
  const musicEnd = Math.min(baseTimeline.durationSec, tpl.durationSec);
  const appearance =
    includeBgm && preset && musicEnd >= 1 ? applyBgmToTimeline(style, preset, { endSec: musicEnd }) : style;
  return applyTemplateAppearance(baseTimeline, appearance);
}

function bindCatalogStyle(
  project: MotionTimeline,
  style: MotionTimeline,
  title: string,
): MotionTimeline {
  const scale = Math.min(1, project.durationSec / style.durationSec);
  const captions = project.subtitleTrack
    .filter((cue) => cue.text.trim() && cue.end > cue.start)
    .sort((a, b) => a.start - b.start);
  const allLines = [...new Set(captions.map((cue) => cue.text.trim()))];
  const motionTrack = style.motionTrack.flatMap((original): MotionClip[] => {
    const clip = {
      ...original,
      start: original.start * scale,
      end: Math.min(project.durationSec, original.end * scale),
      sfx: project.lockedTracks?.audio ? undefined : original.sfx,
    };
    const nearby = captions.filter((cue) => cue.start < clip.end && cue.end > clip.start);
    const text = nearby[0]?.text.trim();
    const nearbyLines = [...new Set(nearby.map((cue) => cue.text.trim()))];
    const lines = nearbyLines.length >= 2 ? nearbyLines : allLines;
    switch (clip.component) {
      case "TitleHook":
        return [
          {
            ...clip,
            label: "片头",
            props: {
              ...clip.props,
              title: title.slice(0, 60),
              badge: "",
              subtitle: "",
              highlight: "",
              shake: false,
            },
          },
        ];
      case "KeyPointCard":
        return text
          ? [
              {
                ...clip,
                label: "要点",
                props: {
                  ...clip.props,
                  title: text.slice(0, 60),
                  index: "",
                  description: text.slice(60, 240),
                },
              },
            ]
          : [];
      case "HighlightQuote": {
        const quote = nearby.at(-1);
        return quote
          ? [
              {
                ...clip,
                label: "金句",
                props: {
                  ...clip.props,
                  quote: quote.text.trim().slice(0, 200),
                  speaker: "",
                  keywords:
                    quote.highlightWords?.filter(
                      (word) => word.length > 0 && word.length <= 30 && quote.text.includes(word),
                    ) ?? [],
                },
              },
            ]
          : [];
      }
      case "DataCounter": {
        const metrics = nearby
          .flatMap((cue) => {
            const value =
              /(?:^|[^\d.,，])([+-]?\d+(?:\.\d{1,3})?)\s*(%|％|毫秒|秒|分钟|倍|条|个|元|GB|MB)(?![A-Za-z])/i.exec(
                cue.text,
              );
            if (!value || !Number.isFinite(Number(value[1]))) return [];
            return [
              {
                label: cue.text.trim().slice(0, 40),
                from: 0,
                to: Number(value[1]),
                unit: value[2],
                prefix: "",
                decimals: value[1].split(".")[1]?.length ?? 0,
                progress: 100,
              },
            ];
          })
          .slice(0, 4);
        return metrics.length
          ? [
              {
                ...clip,
                label: "数据",
                props: {
                  ...clip.props,
                  headline: title.slice(0, 60),
                  caption: "",
                  layout: "cards",
                  metrics,
                },
              },
            ]
          : [];
      }
      case "SplitCompare": {
        if (lines.length < 2) return [];
        return [
          {
            ...clip,
            label: "前后对比",
            props: {
              ...clip.props,
              headline: title.slice(0, 50),
              before: {
                ...clip.props.before,
                badge: "前段",
                title: lines[0].slice(0, 50),
                points: [],
              },
              after: {
                ...clip.props.after,
                badge: "后段",
                title: lines[lines.length - 1].slice(0, 50),
                points: [],
              },
            },
          },
        ];
      }
      case "PipOverlay": {
        const media = project.mediaTrack.find(
          (entry) =>
            Math.min(clip.end, entry.end) - Math.max(clip.start, entry.start) >=
            Math.min(MIN_CLIP_DURATION_SEC, clip.end - clip.start),
        );
        if (!media) return [];
        const start = Math.max(clip.start, media.start);
        return [
          {
            ...clip,
            label: "画中画",
            start,
            end: Math.min(clip.end, media.end),
            props: {
              ...clip.props,
              title: (text || title).slice(0, 60),
              caption: "",
              mediaSrc: media.src,
              mediaType: media.type,
              mediaInSec:
                media.type === "video"
                  ? (media.sourceStart ?? 0) + (start - media.start)
                  : undefined,
              calloutBox: undefined,
            },
          },
        ];
      }
      case "TechFlowDiagram": {
        if (lines.length < 2) return [];
        const nodes = clip.props.nodes.slice(0, lines.length).map((node, index) => ({
          ...node,
          title: lines[index].slice(0, 32),
          subtitle: lines[index].slice(32, 96),
        }));
        return [
          {
            ...clip,
            label: "科技流程图",
            props: {
              ...clip.props,
              headline: title.slice(0, 50),
              badge: "",
              highlightKeyword: "",
              nodes,
            },
          },
        ];
      }
    }
  });
  return { ...style, durationSec: project.durationSec, motionTrack, subtitleTrack: [] };
}

function spokenMetric(text: string) {
  const match = /(?:突破|超[过過]|破)(\d+(?:\.\d{1,3})?)?([十百千]?[万萬]|[亿億])|(?<![\d.+−-])(\d+(?:\.\d{1,3})?)\s*(%|％|毫秒|秒|分[钟鐘]|倍|[条條个個]|元|GB|MB)(?![A-Za-z])/i.exec(text);
  if (!match) return;
  const [phrase, count, scale, amount, unit] = match;
  const multipliers: Record<string, number> = { 万: 1e4, 十万: 1e5, 百万: 1e6, 千万: 1e7, 亿: 1e8 };
  const multiplier = scale && multipliers[scale.replace("萬", "万").replace("億", "亿")];
  const value = multiplier ? Number(count ?? 1) * multiplier : Number(amount);
  if (!(value > 0 && value <= Number.MAX_SAFE_INTEGER)) return;
  const context = text.slice(0, match.index).split(/[。！？，、；：,.!?;:]/).at(-1)?.trim();
  return {
    from: match.index, phrase,
    label: context?.slice(-32) || phrase,
    metric: {
      from: 0, to: value, unit: multiplier ? "+" : unit, prefix: "",
      decimals: multiplier ? 0 : amount.split(".")[1]?.length ?? 0,
      progress: 100, groupDigits: true,
      ...(multiplier ? { milestoneStamp: true } : {}),
    },
  };
}

function spokenClauses(text: string, spans: ReturnType<typeof captionWordSpans>) {
  const clauses: Array<{ start: number; phrase: string }> = [];
  let first = spans[0];
  for (const [index, span] of spans.entries()) {
    const next = spans[index + 1];
    if (next && next.start - span.end < 0.32 && !/[，。！？；：,.!?;:\n]/.test(text.slice(span.to, next.from))) continue;
    clauses.push({ start: first.start, phrase: text.slice(first.from, span.to) });
    first = next;
  }
  return clauses;
}

function bindTalkingHead(project: MotionTimeline, style: MotionTimeline, title: string, slots: readonly MotionClip[] = []): MotionTimeline {
  const [defaultOpener, defaultCard, defaultData] = style.motionTrack;
  if (defaultOpener?.component !== "TitleHook" || defaultCard?.component !== "KeyPointCard") {
    throw new Error("口播模板缺少片头或要点样式。");
  }
  const draftOpener = slots.find((clip) => clip.component === "TitleHook");
  const draftCard = slots.find((clip) => clip.component === "KeyPointCard");
  const draftData = slots.find((clip) => clip.component === "DataCounter");
  const data = defaultData?.component === "DataCounter" && (draftData
    ? { ...defaultData, props: draftData.props, sfx: draftData.sfx } : defaultData);
  const opener = draftOpener ? { ...defaultOpener, props: draftOpener.props, sfx: draftOpener.sfx } : defaultOpener;
  const card = draftCard ? { ...defaultCard, props: draftCard.props, sfx: draftCard.sfx } : defaultCard;
  const wordMarks = project.subtitleTrack.flatMap<{
    cue: SubtitleCue; start: number; phrase: string; metric?: ReturnType<typeof spokenMetric>;
  }>((cue) => {
    const spans = captionWordSpans(cue);
    const eligible = ({ start, phrase }: { start: number; phrase: string }) => start >= MIN_CLIP_DURATION_SEC &&
      Math.min(cue.end, project.durationSec) - start >= MIN_CLIP_DURATION_SEC && phrase.length <= 40 &&
      cue.text.indexOf(phrase) === cue.text.lastIndexOf(phrase);
    const words = spans.map((word) => ({
      start: word.start, phrase: cue.text.slice(word.from, word.to),
    })).filter(eligible);
    const marked = words.find(({ phrase }) => cue.highlightWords?.includes(phrase));
    const metric = data ? spokenMetric(cue.text) : undefined;
    const timed = metric && spans.find(({ from, to }) => from <= metric.from && metric.from < to);
    const count = metric && timed && {
      start: timed.start, phrase: metric.phrase, metric,
    };
    const measured = count && eligible(count) ? count : undefined;
    const clauses = spokenClauses(cue.text, spans)
      .filter((clause) => clause.phrase.length >= 4 && eligible(clause) && cue.end - clause.start >= 0.65)
      .sort((a, b) => b.phrase.length - a.phrase.length);
    const selected = marked && marked.phrase !== measured?.phrase ? marked
      : measured ?? clauses[0] ?? words.sort((a, b) => b.phrase.length - a.phrase.length)[0];
    return selected ? [{ cue, ...selected }] : [];
  }).sort((a, b) => a.start - b.start);

  const end = Math.min(opener.end, project.durationSec, wordMarks[0]?.start ?? Infinity);
  const motionTrack: MotionClip[] = [{
    ...opener,
    sfx: project.lockedTracks?.audio ? undefined : opener.sfx,
    label: "口播片头",
    end,
    props: { ...opener.props, title: title.trim().slice(0, 60) || "未命名工程", badge: "", subtitle: "", highlight: "", shake: false },
  }];
  for (const [index, { cue, phrase, start, metric }] of wordMarks.entries()) {
    const stop = Math.min(metric ? Infinity : cue.end, project.durationSec, start + 1.5, wordMarks[index + 1]?.start ?? Infinity);
    if (stop - start < MIN_CLIP_DURATION_SEC) continue;
    if (metric && data) {
      motionTrack.push({
        ...data,
        id: `${data.id}_${cue.id}`,
        label: "口播数据",
        start,
        end: stop,
        sfx: project.lockedTracks?.audio ? undefined : data.sfx,
        wordAnchor: { cueId: cue.id, phrase, offsetSec: 0, status: "word" },
        props: {
          ...data.props, headline: metric.label, caption: "", layout: "cards",
          metrics: [{ ...metric.metric, label: metric.phrase }],
        },
      });
      continue;
    }
    motionTrack.push({
      ...card,
      sfx: project.lockedTracks?.audio ? undefined : card.sfx,
      id: `${card.id}_${cue.id}`,
      label: "口播要点",
      start,
      end: stop,
      wordAnchor: { cueId: cue.id, phrase, offsetSec: 0, status: "word" },
      props: { ...card.props, index: "", title: phrase, description: "" },
    });
  }
  return { ...style, durationSec: project.durationSec, motionTrack, subtitleTrack: [] };
}

/** Use an imported style through the same apply path as a built-in template. */
export function instantiateStyleTemplate(
  baseTimeline: MotionTimeline,
  style: MotionTimeline,
  includeBgm = true,
): MotionTimeline {
  const appearance = blankStyleTimeline(style, style.title);
  const bound = bindCatalogStyle(baseTimeline, appearance, baseTimeline.title.trim() || "未命名工程");
  return applyTemplateAppearance(
    baseTimeline,
    includeBgm ? bound : { ...bound, audioTracks: [] },
  );
}

function applyTemplateAppearance(
  baseTimeline: MotionTimeline,
  appearance: MotionTimeline,
): MotionTimeline {
  if (baseTimeline.lockedTracks?.motion)
    throw new Error("动效轨已锁定，请解锁后再应用模板。");
  const audioToAdd =
    baseTimeline.lockedTracks?.audio ||
    baseTimeline.audioTracks.some((clip) => clip.role === "bgm")
      ? []
      : appearance.audioTracks;
  const retained = [
    ...baseTimeline.mediaTrack,
    ...baseTimeline.audioTracks,
    ...baseTimeline.subtitleTrack,
    ...(baseTimeline.canvasOverlays ?? []),
  ];
  const usedIds = new Set(retained.map(({ id }) => id));
  const overlays = appearance.canvasOverlays ?? [];
  return {
    ...baseTimeline,
    width: appearance.width,
    height: appearance.height,
    theme: appearance.theme,
    hideMotionLayer: false,
    durationSec: Math.max(
      baseTimeline.durationSec,
      appearance.durationSec,
      ...retained.map((clip) => clip.end),
      ...appearance.motionTrack.map((clip) => clip.end),
      ...overlays.map((clip) => clip.end),
      ...audioToAdd.map((clip) => clip.end),
    ),
    motionTrack: appearance.motionTrack.map((clip) => ({
      ...clip,
      id: reserveId(usedIds, clip.id),
    })),
    canvasOverlays: [
      ...(baseTimeline.canvasOverlays ?? []),
      ...overlays.map((clip) => ({ ...clip, id: reserveId(usedIds, clip.id) })),
    ],
    audioTracks: [
      ...baseTimeline.audioTracks,
      ...audioToAdd.map((clip) => ({
        ...clip,
        id: reserveId(usedIds, clip.id),
      })),
    ],
  };
}

export interface MotionProjectBundle {
  format: "motion-bundle/1.0";
  kind?: "style";
  exportedAt: string;
  revision: number;
  timeline: MotionTimeline;
}

export interface SavedStyleTemplateSummary {
  bundleJson: string;
  templateName: string;
  clearedSlots: string[];
  includedRules: string[];
  excludedItems: string[];
}

function templateColor(value: string | undefined, fallback: string): string {
  return value &&
    /^(?:#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})|rgba?\([\d.% ,]+\)|transparent)$/i.test(
      value,
    )
    ? value
    : fallback;
}

function blankMotionClip(clip: MotionClip, index: number): MotionClip {
  const base = {
    id: `tpl_slot_${index + 1}`,
    label: `动效槽位 ${index + 1}`,
    start: clip.start,
    end: clip.end,
    sfx: clip.sfx && {
      name: clip.sfx.name,
      offsetMs: clip.sfx.offsetMs,
      volume: clip.sfx.volume,
    },
  };
  switch (clip.component) {
    case "TitleHook":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          title: "替换主标题",
          subtitle: "",
          highlight: "",
          badge: "",
          accentColor: templateColor(clip.props.accentColor, "#0a84ff"),
          highlightColor: templateColor(clip.props.highlightColor, "#ffd60a"),
        },
      };
    case "KeyPointCard":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          index: String(index + 1),
          title: "替换要点",
          description: "",
          accentColor: templateColor(clip.props.accentColor, "#64d2ff"),
        },
      };
    case "DataCounter":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          headline: "替换数据标题",
          caption: "",
          accentColor: templateColor(clip.props.accentColor, "#30d158"),
          metrics: clip.props.metrics.map((metric, i) => ({
            ...metric,
            label: `数据 ${i + 1}`,
            from: 0,
            to: (i + 1) * 20,
            unit: "",
            prefix: "",
            progress: (i + 1) * 20,
            milestoneStamp: undefined,
          })),
        },
      };
    case "SplitCompare":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          headline: "",
          before: {
            badge: "修改前",
            title: "替换原内容",
            points: [""],
            accentColor: templateColor(
              clip.props.before.accentColor,
              "#ff453a",
            ),
          },
          after: {
            badge: "修改后",
            title: "替换新内容",
            points: [""],
            accentColor: templateColor(clip.props.after.accentColor, "#30d158"),
          },
        },
      };
    case "HighlightQuote":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          quote: "替换金句",
          speaker: "",
          keywords: [],
          accentColor: templateColor(clip.props.accentColor, "#ffd60a"),
        },
      };
    case "PipOverlay":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          title: "替换画中画标题",
          caption: "",
          mediaType: "demo",
          mediaSrc: "",
          mediaInSec: undefined,
          calloutBox: clip.props.calloutBox && {
            ...clip.props.calloutBox,
            label: "",
          },
          accentColor: templateColor(clip.props.accentColor, "#0a84ff"),
        },
      };
    case "TechFlowDiagram":
      return {
        ...base,
        component: clip.component,
        props: {
          ...clip.props,
          headline: "替换流程标题",
          badge: "",
          highlightKeyword: "",
          accentColor: templateColor(clip.props.accentColor, "#0a84ff"),
          glowColor: templateColor(clip.props.glowColor, "#64d2ff"),
          nodes: clip.props.nodes.map((node, i) => ({
            id: `n${i + 1}`,
            step: String(i + 1).padStart(2, "0"),
            title: `步骤 ${i + 1}`,
            subtitle: "",
            accentColor: templateColor(node.accentColor, "#64d2ff"),
          })),
        },
      };
  }
}

function blankOverlay(overlay: CanvasOverlay, index: number): CanvasOverlay {
  return {
    id: `tpl_overlay_${index + 1}`,
    type: overlay.type,
    start: overlay.start,
    end: overlay.end,
    x: overlay.x,
    y: overlay.y,
    scale: overlay.scale,
    animation: overlay.animation,
    animationSpeed: overlay.animationSpeed,
    animationPhases: overlay.animationPhases,
    animationInSec: overlay.animationInSec,
    animationDurationSec: overlay.animationDurationSec,
    text: overlay.type === "image" ? "替换图片" : "替换图层文字",
    color: templateColor(overlay.color, "#ffffff"),
    bgColor: templateColor(overlay.bgColor, "rgba(10, 132, 255, 0.24)"),
    widthPx: overlay.widthPx,
  };
}

function reusableBgm(clip: AudioClip, index: number): AudioClip[] {
  if (clip.role !== "bgm") return [];
  const match =
    /^\/__motion\/bgm\/([a-z-]+)(?:\.wav)?(?:\?duration=\d+(?:\.\d+)?)?$/.exec(
      clip.src,
    );
  const preset = BGM_LIBRARY.find((entry) => entry.id === match?.[1]);
  if (!preset) return [];
  return [
    {
      id: `tpl_bgm_${index + 1}`,
      role: "bgm",
      label: preset.name,
      src: clip.src,
      start: clip.start,
      end: clip.end,
      sourceStart: clip.sourceStart,
      volume: clip.volume,
      muted: clip.muted,
      fadeInSec: clip.fadeInSec,
      fadeOutSec: clip.fadeOutSec,
      gainPoints: clip.gainPoints,
      lufsTarget: clip.lufsTarget,
    },
  ];
}

function blankStyleTimeline(
  timeline: MotionTimeline,
  templateName: string,
): MotionTimeline {
  const parsed = TimelineSchema.parse(timeline);
  return {
    version: "1.0",
    title: templateName,
    width: parsed.width,
    height: parsed.height,
    fps: parsed.fps,
    durationSec: parsed.durationSec,
    theme: parsed.theme,
    aspectFitMode: parsed.aspectFitMode,
    showBilingualCaptions: parsed.showBilingualCaptions,
    followCaptionWords: parsed.followCaptionWords,
    burnInSubtitles: parsed.burnInSubtitles,
    mediaTrack: [],
    subtitleTrack: [],
    motionTrack: parsed.motionTrack.map(blankMotionClip),
    canvasOverlays: parsed.canvasOverlays
      ?.filter((overlay) => overlay.type !== "customCode")
      .map(blankOverlay),
    audioTracks: parsed.audioTracks.flatMap(reusableBgm),
  };
}

export function createTemplateProject(
  source: MotionTemplatePreset | MotionTimeline,
  name: string,
): MotionTimeline {
  const title = name.trim().slice(0, 60);
  if (!title) throw new Error("请输入工程名称。");
  const style = "build" in source ? buildTemplatePreview(source) : source;
  const settings = blankStyleTimeline(style, title);
  const draft: MotionTimeline = {
    ...settings,
    motionTrack: settings.motionTrack.map((clip) => clip.component === "TitleHook"
      ? { ...clip, label: "片头", props: { ...clip.props, title } } : clip),
  };
  const preset = "build" in source && BGM_LIBRARY.find(({ id }) => id === source.bgmPresetId);
  const next = preset ? applyBgmToTimeline(draft, preset) : draft;
  if ("build" in source && source.id === "viral-talking-head") {
    next.talkingHeadDraft = {
      motionIds: next.motionTrack.map(({ id }) => id),
      musicId: next.audioTracks.find(({ role }) => role === "bgm")?.id,
    };
  }
  const issue = validateTimeline(next).issues.find(({ severity }) => severity === "error");
  if (issue) throw new Error(issue.message);
  return next;
}

export function prepareTalkingHeadDraft(original: MotionTimeline): {
  timeline: MotionTimeline;
  slots: MotionClip[];
  music?: AudioClip;
} {
  let draft = original.talkingHeadDraft;
  if (!draft) {
    // Recognize the intact stock slots created before the explicit draft field.
    const clips = original.motionTrack;
    const opener = clips.find(({ id }) => id === "tpl_slot_1");
    const card = clips.find(({ id }) => id === "tpl_slot_2");
    const data = clips.find(({ id }) => id === "tpl_slot_3");
    const quote = clips.find(({ id }) => id === "tpl_slot_4");
    if (opener?.component === "TitleHook" && card?.component === "KeyPointCard" && card.props.title === "替换要点" &&
        data?.component === "DataCounter" && data.props.headline === "替换数据标题" &&
        quote?.component === "HighlightQuote" && quote.props.quote === "替换金句") {
      draft = { motionIds: [opener.id, card.id, data.id, quote.id], musicId: "bgm_cyber-drift" };
    }
  }
  if (!draft) return { timeline: original, slots: [] };
  const slots = original.motionTrack.filter(({ id }) => draft.motionIds.includes(id));
  const bgm = original.audioTracks.filter(({ role }) => role === "bgm");
  const music = !original.lockedTracks?.audio && bgm.length === 1 && bgm.find((clip) => clip.id === draft.musicId &&
    clip.start === 0 && !clip.sourceStart && !clip.gainPoints?.length && !clip.muted &&
    /^\/__motion\/bgm\/cyber-drift(?:\.wav)?\?duration=13\.5$/.test(clip.src)) || undefined;
  const timeline = {
    ...original, talkingHeadDraft: undefined,
    motionTrack: original.motionTrack.filter((clip) => !slots.includes(clip)),
    audioTracks: original.audioTracks.filter((clip) => clip !== music),
  };
  const floor = Math.max(MIN_CLIP_DURATION_SEC, ...(timeline.mixGainRanges ?? []).map(({ end }) => end));
  return { timeline: { ...timeline, durationSec: computeTimelineDurationSec(timeline, floor) }, slots, music };
}

export function fitTalkingHeadMusic(timeline: MotionTimeline, music?: AudioClip): MotionTimeline {
  const preset = music && BGM_LIBRARY.find(({ id }) => id === "cyber-drift");
  return preset && timeline.durationSec >= 1
    ? applyBgmToTimeline(timeline, preset, { volume: music.volume, endSec: Math.min(180, timeline.durationSec) }) : timeline;
}

/**
 * F08: Save the current project's colors, layouts, motion components, and SFX rules
 * as a reusable blank template while excluding source footage, private scripts, and credentials.
 */
export function saveTimelineAsTemplate(
  timeline: MotionTimeline,
  templateName: string,
  revision: number,
): SavedStyleTemplateSummary {
  const safeName = (templateName.trim() || "自定义动效模板").slice(0, 60);
  const templateTimeline = blankStyleTimeline(timeline, safeName);
  const issue = validateTimeline(templateTimeline).issues.find(
    (entry) => entry.severity === "error",
  );
  if (issue) throw new Error(issue.message);

  const clearedSlots = [
    ...(timeline.mediaTrack.length
      ? [`实拍视频/图片槽位 (${timeline.mediaTrack.length} 段已清空)`]
      : ["主画面视频槽位 (待替换)"]),
    ...(timeline.subtitleTrack.length
      ? [`字幕与口播文稿 (${timeline.subtitleTrack.length} 条已剥离)`]
      : ["字幕槽位 (待导入/转写)"]),
  ];

  const includedRules = [
    `画幅与帧率：${timeline.width}×${timeline.height} @ ${timeline.fps}fps`,
    `主题配色：${timeline.theme}`,
    `动效编排与内置音效：${templateTimeline.motionTrack.length} 段`,
    ...(templateTimeline.audioTracks.length
      ? [`内置配乐：${templateTimeline.audioTracks.length} 条`]
      : []),
  ];

  const excludedItems = [
    "已清除原素材、录音、字幕、词表、动效文案和素材引用",
    "自定义代码图层、外部音效和配乐不随模板分发",
  ];

  const bundleJson = serializeMotionBundle(templateTimeline, revision, "style");
  return {
    bundleJson,
    templateName: safeName,
    clearedSlots,
    includedRules,
    excludedItems,
  };
}

function formatSrtClock(sec: number): string {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const hrs = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

/**
 * F10: Export timeline subtitles as standard UTF-8 SRT file.
 */
export function exportSrtFromTimeline(timeline: MotionTimeline): string {
  const sorted = [...(timeline.subtitleTrack || [])].sort(
    (a, b) => a.start - b.start,
  );
  return sorted
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtClock(cue.start)} --> ${formatSrtClock(cue.end)}\n${cue.text}\n`,
    )
    .join("\n");
}

/**
 * F10: Export timeline as an interchangeable EDL 2.0-style JSON document with integer ticks.
 */
export function exportEdlFromTimeline(timeline: MotionTimeline): string {
  const ticksPerSec = 1000;
  const toTicks = (s: number) => Math.max(0, Math.round(s * ticksPerSec));
  const edl = {
    edlVersion: "2.0",
    title: timeline.title,
    timebase: { ticksPerSec, fps: timeline.fps },
    canvas: {
      width: timeline.width,
      height: timeline.height,
      aspectFitMode: timeline.aspectFitMode || "cover",
    },
    durationTicks: toTicks(timeline.durationSec),
    captions: {
      burnIn: timeline.burnInSubtitles !== false,
      bilingual: timeline.showBilingualCaptions !== false,
      language: timeline.captionDisplayLanguage,
      followWords: timeline.followCaptionWords === true,
    },
    tracks: {
      media: timeline.mediaTrack.map((m) => ({
        id: m.id,
        type: m.type,
        src: m.src,
        startTicks: toTicks(m.start),
        endTicks: toTicks(m.end),
        sourceStartTicks: toTicks(m.sourceStart ?? 0),
        opacity: m.opacity,
        aspectFitMode: m.aspectFitMode,
      })),
      motion: timeline.hideMotionLayer
        ? []
        : timeline.motionTrack.map((c) => ({
            id: c.id,
            component: c.component,
            startTicks: toTicks(c.start),
            endTicks: toTicks(c.end),
            props: c.props,
            sfx: c.sfx || null,
          })),
      audio: timeline.audioTracks.map((a) => ({
        id: a.id,
        role: a.role,
        src: a.src,
        startTicks: toTicks(a.start),
        endTicks: toTicks(a.end),
        sourceStartTicks: toTicks(a.sourceStart ?? 0),
        volume: a.volume,
        gainPoints: a.gainPoints?.map(({ sourceTime, gain }) => ({ sourceTicks: toTicks(sourceTime), gain })),
        lufsTarget: a.lufsTarget,
      })),
      subtitles: timeline.subtitleTrack.map((s) => ({
        id: s.id,
        startTicks: toTicks(s.start),
        endTicks: toTicks(s.end),
        text: s.text,
        translation: s.translation,
        translations: s.translations,
        words: s.words?.map((word) => ({
          text: word.text, startTicks: toTicks(word.start), endTicks: toTicks(word.end),
        })),
        highlightWords: s.highlightWords || [],
      })),
    },
  };
  return JSON.stringify(edl, null, 2) + "\n";
}

export function serializeMotionBundle(
  timeline: MotionTimeline,
  revision: number,
  kind?: "style",
): string {
  const bundle: MotionProjectBundle = {
    format: "motion-bundle/1.0",
    kind,
    exportedAt: new Date().toISOString(),
    revision,
    timeline,
  };
  return JSON.stringify(bundle, null, 2) + "\n";
}

export function parseMotionBundle(rawJson: string): {
  ok: boolean;
  timeline?: MotionTimeline;
  kind?: "style";
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const candidate =
      parsed && typeof parsed === "object" && "timeline" in parsed
        ? parsed.timeline
        : parsed;
    const checked = TimelineSchema.safeParse(candidate);
    if (!checked.success) {
      return {
        ok: false,
        error: checked.error.issues
          .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
          .join("; "),
      };
    }
    const kind =
      parsed?.format === "motion-bundle/1.0" && parsed.kind === "style"
        ? "style"
        : undefined;
    return { ok: true, timeline: checked.data, kind };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "无法解析 .motion JSON 文件",
    };
  }
}

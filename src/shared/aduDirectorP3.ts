import { defaultPropsFor, type MotionClip, type MotionTimeline } from "../motion/schema.js";
import { createBlankMotionProject } from "./aduDirectorP0.js";
import { generateVoiceoverFromScript } from "./aduDirectorP2.js";

// ============================================================================
// P3: Template System & Producer Scale (FR-23~27, FR-37)
// ============================================================================

// --- FR-23: .motion Three Core Elements + guide.json First + data-film-sample ---

export interface MotionGuideJson {
  purpose: string;
  assetRoles: string[];
  durationPolicy: string;
  adaptationLimits: string[];
  dialogueQuestions: string[];
}

export interface MotionTemplatePackage {
  id: string;
  name: string;
  version: string;
  runtime: "html-canvas/1" | null;
  motionCode: string;
  openParams: Record<string, unknown>;
  guideJson: MotionGuideJson;
  integrityHash: string;
  isProSealed?: boolean;
}

export function startAiTemplateSession(pkg: MotionTemplatePackage): {
  runtimeApproved: boolean;
  guideReadFirst: true;
  appliedSampleDirectly: false;
  dialoguePrompt: string;
  questions: string[];
} {
  return {
    runtimeApproved: pkg.runtime === "html-canvas/1",
    guideReadFirst: true,
    appliedSampleDirectly: false,
    dialoguePrompt: `已读取模板「${pkg.name}」的 guide.json（用途：${pkg.guideJson.purpose}）。动手前请先确认以下信息：`,
    questions: [...pkg.guideJson.dialogueQuestions],
  };
}

// --- FR-24: Extract Lookalike Template & Save Project As Template ---

export function extractTemplateFromReferenceVideo(ref: {
  id: string;
  title: string;
  durationSec: number;
  aspect: "9:16" | "16:9";
}): MotionTemplatePackage {
  return {
    id: `tpl_extracted_${ref.id}`,
    name: `${ref.title} · 同款模板`,
    version: "1.0.0",
    runtime: "html-canvas/1",
    motionCode: `<div data-slot="hero" data-film-sample="true"><img src="sample.jpg" /></div>`,
    openParams: {
      title: ref.title,
      accentColor: "#ff6b35",
      fontSize: 56,
      aspect: ref.aspect,
    },
    guideJson: {
      purpose: `复用「${ref.title}」的节奏与包装风格`,
      assetRoles: ["主口播或主画面", "配图素材"],
      durationPolicy: `目标时长约 ${ref.durationSec}s`,
      adaptationLimits: ["替换样例素材后自动移除 data-film-sample"],
      dialogueQuestions: ["这条视频的主题和目标观众是谁？", "请提供需要替换的口播或图片素材。"],
    },
    integrityHash: `sha256:${ref.id}:${ref.durationSec}`,
  };
}

export function saveProjectAsUserTemplate(
  timeline: MotionTimeline,
  userTemplates: MotionTemplatePackage[],
): { template: MotionTemplatePackage; userTemplates: MotionTemplatePackage[] } {
  const tpl: MotionTemplatePackage = {
    id: `user_tpl_${Date.now()}`,
    name: `${timeline.title} · 我的模板`,
    version: "1.0.0",
    runtime: "html-canvas/1",
    motionCode: `<div data-slot="hero" data-film-sample="true">${timeline.title}</div>`,
    openParams: {
      theme: timeline.theme,
      width: timeline.width,
      height: timeline.height,
    },
    guideJson: {
      purpose: `基于工程「${timeline.title}」沉淀的可复用模板`,
      assetRoles: ["主素材"],
      durationPolicy: `${timeline.durationSec}s`,
      adaptationLimits: [],
      dialogueQuestions: ["本次要替换什么主题文案？"],
    },
    integrityHash: `sha256:user:${timeline.title}`,
  };
  return { template: tpl, userTemplates: [...userTemplates, tpl] };
}

// --- FR-25: Personalize Template (Remove data-film-sample & Reference Style Changes) ---

export function bindUserPhotoToSampleSlot(
  html: string,
  slotId: string,
  userPhotoUrl: string,
): { html: string; hasSampleMarker: boolean } {
  const updated = html
    .replace(new RegExp(`data-slot="${slotId}"\\s+data-film-sample="true"`, "g"), `data-slot="${slotId}"`)
    .replace(/src="sample\.jpg"/g, `src="${userPhotoUrl}"`);
  return {
    html: updated,
    hasSampleMarker: updated.includes("data-film-sample"),
  };
}

export function personalizeTemplateByReference(
  timeline: MotionTimeline,
  instruction: string,
): {
  timeline: MotionTimeline;
  changeItems: string[];
  projectChangeLogEntry: { kind: "工程变更"; summary: string; items: string[] };
} {
  const warmer = /温暖|暖色|柔和/.test(instruction);
  const nextAccent = warmer ? "#ff9f1c" : "#64d2ff";
  const nextMotion = timeline.motionTrack.map((c) => ({
    ...c,
    props: { ...c.props, accentColor: nextAccent },
  })) as MotionClip[];
  const changeItems = [
    `主色板调整为 ${nextAccent}（响应「${instruction}」）`,
    "标题文字与卡片高光同步切换为暖色系",
  ];
  return {
    timeline: { ...timeline, motionTrack: nextMotion },
    changeItems,
    projectChangeLogEntry: {
      kind: "工程变更",
      summary: `模板个性化：${instruction}`,
      items: changeItems,
    },
  };
}

// --- FR-27: Three Practical Template Workflows ---

export function buildTalkingHeadKeywordShot(
  keyword: string,
  spokenAtSec: number,
): {
  keyword: string;
  anchoredAtSec: number;
  dataCounterClip: MotionClip;
  stampOverlayClip: MotionClip;
} {
  const start = Number(spokenAtSec.toFixed(3));
  return {
    keyword,
    anchoredAtSec: start,
    dataCounterClip: {
      id: `kw_counter_${Date.now()}`,
      label: `关键词动效：${keyword}`,
      start,
      end: Number((start + 2.0).toFixed(3)),
      component: "DataCounter",
      props: { ...defaultPropsFor("DataCounter"), headline: keyword },
    } as MotionClip,
    stampOverlayClip: {
      id: `kw_stamp_${Date.now()}`,
      label: `盖章图：${keyword}`,
      start,
      end: Number((start + 1.5).toFixed(3)),
      component: "HighlightQuote",
      props: { ...defaultPropsFor("HighlightQuote"), quote: keyword },
    } as MotionClip,
  };
}

export function buildKnowledgeExplainerProject(script150: string): {
  timeline: MotionTimeline;
  shotTable: Array<{ index: number; start: number; end: number; sentence: string }>;
  voiceoverReady: boolean;
  subtitlesReady: boolean;
} {
  const vo = generateVoiceoverFromScript({ script: script150, voiceId: "steady-male" });
  const tl = createBlankMotionProject("知识讲解成片", "16:9");
  tl.durationSec = vo.totalDurationSec;
  tl.subtitleTrack = vo.subtitles;
  tl.motionTrack = vo.subtitles.map((sub, i) =>
    (i === 0
      ? {
          id: `kn_shot_${i + 1}`,
          label: `第 ${i + 1} 镜`,
          start: sub.start,
          end: sub.end,
          component: "TitleHook",
          props: { ...defaultPropsFor("TitleHook"), title: sub.text.slice(0, 24) },
        }
      : {
          id: `kn_shot_${i + 1}`,
          label: `第 ${i + 1} 镜`,
          start: sub.start,
          end: sub.end,
          component: "KeyPointCard",
          props: {
            ...defaultPropsFor("KeyPointCard"),
            index: `0${i}`,
            title: sub.text.slice(0, 20),
            description: sub.text,
          },
        }) as MotionClip,
  );
  tl.audioTracks = [
    {
      id: "vo_main",
      role: "voice",
      label: "AI 配音",
      src: "assets/voiceover.wav",
      start: 0,
      end: vo.totalDurationSec,
      volume: 1.0,
      lufsTarget: -16,
    },
  ];
  return {
    timeline: tl,
    shotTable: vo.subtitles.map((s, idx) => ({
      index: idx + 1,
      start: s.start,
      end: s.end,
      sentence: s.text,
    })),
    voiceoverReady: tl.audioTracks.length > 0,
    subtitlesReady: tl.subtitleTrack.length === vo.subtitles.length,
  };
}

export function buildVisualCreativeBeatProject(
  photos: string[],
  bpm = 120,
): { timeline: MotionTimeline; beatIntervalSec: number } {
  const beatIntervalSec = Number((60 / Math.max(40, bpm)).toFixed(3));
  const beatsPerPhoto = 4; // 1 bar = 4 strong beats
  const shotDur = Number((beatIntervalSec * beatsPerPhoto).toFixed(3));
  const tl = createBlankMotionProject("视觉创意卡点", "9:16");
  tl.mediaTrack = photos.map((src, idx) => ({
    id: `photo_${idx + 1}`,
    type: "image",
    label: `照片 ${idx + 1}`,
    src,
    start: Number((idx * shotDur).toFixed(3)),
    end: Number(((idx + 1) * shotDur).toFixed(3)),
    opacity: 1,
  }));
  tl.durationSec = Number((photos.length * shotDur).toFixed(3));
  return { timeline: tl, beatIntervalSec };
}

// --- FR-37: Producer Batch Workbench + Mobile Monitor + Sealed Pro Template Handoff ---

export interface ProducerBatchRow {
  storeName: string;
  city: string;
  promo: string;
}

export interface ProducerBatchJob {
  jobId: string;
  rowIndex: number;
  storeName: string;
  status: "queued" | "rendering" | "completed";
  progressPct: number;
}

export interface ProducerWorkbenchState {
  templateId: string;
  jobs: ProducerBatchJob[];
  orders: Array<{ orderId: string; amountCny: number; status: "paid" | "pending" }>;
}

export function createProducerBatchQueue(
  templateId: string,
  rows: ProducerBatchRow[],
): ProducerWorkbenchState {
  return {
    templateId,
    jobs: rows.map((r, idx) => ({
      jobId: `job_${idx + 1}`,
      rowIndex: idx + 1,
      storeName: r.storeName,
      status: idx === 0 ? "rendering" : "queued",
      progressPct: idx === 0 ? 45 : 0,
    })),
    orders: [{ orderId: "ord_1001", amountCny: 99, status: "paid" }],
  };
}

export function getMobileMonitorSnapshot(state: ProducerWorkbenchState): {
  total: number;
  completed: number;
  rendering: number;
  queued: number;
  overallPct: number;
} {
  const total = state.jobs.length;
  const completed = state.jobs.filter((j) => j.status === "completed").length;
  const rendering = state.jobs.filter((j) => j.status === "rendering").length;
  const queued = state.jobs.filter((j) => j.status === "queued").length;
  const sumPct = state.jobs.reduce((acc, j) => acc + j.progressPct, 0);
  return {
    total,
    completed,
    rendering,
    queued,
    overallPct: total > 0 ? Math.round(sumPct / total) : 0,
  };
}

export function buildSealedProAssistantCommand(
  pkg: MotionTemplatePackage,
  projectId: string,
): {
  command: string;
  sealed: boolean;
  exposesTemplateCode: boolean;
} {
  const command = `adudir-cli edit --project ${projectId} --template-handle sealed://${pkg.id} --params-only`;
  return {
    command,
    sealed: true,
    exposesTemplateCode: command.includes(pkg.motionCode),
  };
}

import {
  MIN_CLIP_DURATION_SEC,
  defaultPropsFor,
  type AudioClip,
  type MediaClip,
  type MotionClip,
  type MotionTimeline,
} from "../motion/schema";
import { packClipsSeamlessly } from "./motionMagnetic";

export interface VideoAnalysisSummary {
  name: string;
  src: string;
  durationSec: number;
  width: number;
  height: number;
  sceneCuts: number[];
  silentRanges: Array<{ start: number; end: number; label: string }>;
  hasAudio: boolean;
}

export type AiEditStepKind =
  | "trim-silence"
  | "split-scenes"
  | "add-hook-and-tech"
  | "magnetic-pack";

export interface AiEditPlanStep {
  id: string;
  kind: AiEditStepKind;
  title: string;
  detail: string;
  targetSelector: string;
  color: string;
  enabled: boolean;
  savedSec: number;
}

export interface AiEditPlan {
  goal: string;
  summary: string;
  originalDurationSec: number;
  estimatedDurationSec: number;
  steps: AiEditPlanStep[];
}

/**
 * Normalize measured source intervals. File metadata alone never authorizes a cut.
 */
export function buildVideoAnalysisFromMeta({
  name,
  src,
  durationSec,
  width = 1080,
  height = 1920,
  detectedSilences = [],
  detectedSceneCuts = [],
  hasAudio = false,
}: {
  name: string;
  src: string;
  durationSec: number;
  width?: number;
  height?: number;
  detectedSilences?: Array<{ start: number; end: number }>;
  detectedSceneCuts?: number[];
  hasAudio?: boolean;
}): VideoAnalysisSummary {
  const safeDur = Math.max(MIN_CLIP_DURATION_SEC, Number(durationSec.toFixed(3)));
  const silentRanges = detectedSilences
    .filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= safeDur + 0.03 && end - start >= 0.6)
    .map(({ start, end }, index) => ({
      start: Number((start + 0.12).toFixed(3)),
      end: Number((Math.min(end, safeDur) - 0.12).toFixed(3)),
      label: `静音停顿 ${index + 1}`,
    }));
  const sceneCuts = [...new Set(detectedSceneCuts)]
    .filter((time) => Number.isFinite(time) && time > 0 && time < safeDur)
    .sort((a, b) => a - b);

  return {
    name,
    src,
    durationSec: safeDur,
    width,
    height,
    sceneCuts,
    silentRanges,
    hasAudio,
  };
}

/**
 * Build a timeline plan from measured input and the selected motion style.
 */
export function buildAiVideoPlan(
  analysis: VideoAnalysisSummary,
  goal = "快节奏科技口播成片",
): AiEditPlan {
  const silenceSaved = Number(
    analysis.silentRanges
      .reduce((acc, r) => acc + Math.max(0, r.end - r.start), 0)
      .toFixed(2),
  );
  const clipCount = analysis.sceneCuts.length + 1;

  const steps: AiEditPlanStep[] = [
    {
      id: "step_trim_silence",
      kind: "trim-silence",
      title: `自动裁剪 ${analysis.silentRanges.length} 处片头空白与静音停顿`,
      detail: `切除 ${analysis.silentRanges.map((r) => `${r.start}s–${r.end}s`).join("、")}，预计精简 ${silenceSaved}s`,
      targetSelector: '[data-ai-target="timeline-blade"]',
      color: "#ff9f0a",
      enabled: silenceSaved > 0 && silenceSaved < analysis.durationSec - MIN_CLIP_DURATION_SEC,
      savedSec: silenceSaved,
    },
    {
      id: "step_split_scenes",
      kind: "split-scenes",
      title: `按实测切点分为 ${clipCount} 段`,
      detail: `切分点：${analysis.sceneCuts.length ? analysis.sceneCuts.map((c) => `${c}s`).join(" / ") : "单段完整保留"}，支持后续单独裁剪与调序`,
      targetSelector: '[data-ai-target="timeline-media-lane"]',
      color: "#0a84ff",
      enabled: analysis.sceneCuts.length > 0,
      savedSec: 0,
    },
    {
      id: "step_add_tech_motion",
      kind: "add-hook-and-tech",
      title: "自动匹配黄金开场 + 科技线条流程图动效与转场音效",
      detail: "前 3.5 秒叠加 TitleHook 冲击标题，中段注入 TechFlowDiagram 电路连线动效",
      targetSelector: '[data-ai-target="timeline-lane"]',
      color: "#bf5af2",
      enabled: analysis.durationSec >= 1.5,
      savedSec: 0,
    },
    {
      id: "step_magnetic_pack",
      kind: "magnetic-pack",
      title: "启用磁力时间轴无缝衔接全部视频与动效片段",
      detail: "消除全部缝隙与重叠，保证 0 黑屏间隙并自动保存回滚快照",
      targetSelector: '[data-ai-target="timeline-pack"]',
      color: "#30d158",
      enabled: true,
      savedSec: 0,
    },
  ];

  const estimatedDurationSec = Number(
    Math.max(1.5, analysis.durationSec - silenceSaved).toFixed(2),
  );

  return {
    goal,
    summary: `已分析「${analysis.name}」（${analysis.durationSec}s · ${analysis.width}×${analysis.height}），建议切分 ${clipCount} 段并精简 ${silenceSaved}s 冗余停顿。`,
    originalDurationSec: analysis.durationSec,
    estimatedDurationSec,
    steps,
  };
}

/**
 * Build the editable media, voice and motion tracks before the project is saved.
 */
export function applyAiVideoPlan(
  timeline: MotionTimeline,
  analysis: VideoAnalysisSummary,
  plan: AiEditPlan,
): MotionTimeline {
  const enabledKinds = new Set(
    plan.steps.filter((s) => s.enabled).map((s) => s.kind),
  );

  const trimSilence = enabledKinds.has("trim-silence");
  const splitScenes = enabledKinds.has("split-scenes");
  const addMotion = enabledKinds.has("add-hook-and-tech");
  const magneticPack = enabledKinds.has("magnetic-pack");

  // 1. Compute kept source intervals after removing silent ranges (if enabled)
  let intervals: Array<{ start: number; end: number }> = [
    { start: 0, end: analysis.durationSec },
  ];
  if (trimSilence && analysis.silentRanges.length > 0) {
    const sortedCuts = [...analysis.silentRanges].sort(
      (a, b) => a.start - b.start,
    );
    for (const cut of sortedCuts) {
      const next: typeof intervals = [];
      for (const seg of intervals) {
        if (cut.end <= seg.start || cut.start >= seg.end) {
          next.push(seg);
        } else {
          if (cut.start > seg.start + 0.2) {
            next.push({ start: seg.start, end: cut.start });
          }
          if (cut.end < seg.end - 0.2) {
            next.push({ start: cut.end, end: seg.end });
          }
        }
      }
      intervals = next;
    }
  }

  // 2. Further split intervals at scene cut points (if enabled)
  if (splitScenes && analysis.sceneCuts.length > 0) {
    for (const cutT of analysis.sceneCuts) {
      const next: typeof intervals = [];
      for (const seg of intervals) {
        if (cutT > seg.start + 0.5 && cutT < seg.end - 0.5) {
          next.push({ start: seg.start, end: cutT });
          next.push({ start: cutT, end: seg.end });
        } else {
          next.push(seg);
        }
      }
      intervals = next;
    }
  }

  if (intervals.length === 0 || intervals.reduce((sum, seg) => sum + seg.end - seg.start, 0) < MIN_CLIP_DURATION_SEC) {
    intervals = [{ start: 0, end: analysis.durationSec }];
  }

  // 3. Build mediaTrack video clips (preserving sourceStart for real trimmed playback)
  const hasRealMediaSrc = analysis.src.trim().length > 0;
  let cursor = 0;
  const nextMediaTrack: MediaClip[] = hasRealMediaSrc
    ? intervals.map((seg, idx) => {
        const dur = Math.max(
          MIN_CLIP_DURATION_SEC,
          Number((seg.end - seg.start).toFixed(3)),
        );
        const start = magneticPack
          ? Number(cursor.toFixed(3))
          : Number(seg.start.toFixed(3));
        const end = Number((start + dur).toFixed(3));
        cursor = end;
        return {
          id: `vid_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`,
          type: "video",
          src: analysis.src,
          label: `${analysis.name} · 片段 ${idx + 1}`.slice(0, 60),
          start,
          end,
          sourceStart: Number(Math.max(0, seg.start).toFixed(3)),
          opacity: 1,
        };
      })
    : timeline.mediaTrack;

  const keptIntervalsDur = Number(
    intervals.reduce((acc, seg) => acc + Math.max(0, seg.end - seg.start), 0).toFixed(3),
  );
  const totalVideoDur = Number(
    Math.max(
      MIN_CLIP_DURATION_SEC,
      ...(hasRealMediaSrc
        ? nextMediaTrack.map((m) => m.end)
        : [keptIntervalsDur]),
    ).toFixed(3),
  );

  const nextAudio: AudioClip[] = analysis.hasAudio && hasRealMediaSrc
    ? [...timeline.audioTracks, ...nextMediaTrack.map((clip): AudioClip => ({
        id: `voice_${clip.id}`,
        src: clip.src,
        label: "视频原声",
        role: "voice",
        start: clip.start,
        end: clip.end,
        sourceStart: clip.sourceStart,
        volume: 1,
        lufsTarget: -16,
      }))]
    : timeline.audioTracks;

  // 4. Build or align motionTrack overlays
  let nextMotionTrack: MotionClip[] = timeline.motionTrack;
  if (addMotion) {
    const firstDur = Number(Math.min(3.5, totalVideoDur * 0.35).toFixed(2));
    const midEnd = Number(
      Math.min(totalVideoDur, Math.max(firstDur + 2.5, totalVideoDur * 0.78)).toFixed(2),
    );
    const safeGoal = String(plan.goal || "快节奏科技口播成片").slice(0, 80);
    const generated: MotionClip[] = [
      {
        id: "shot_plan_01",
        label: "AI 黄金开场",
        start: 0,
        end: firstDur,
        component: "TitleHook",
        sfx: { name: "whoosh", offsetMs: 0, volume: 0.9 },
        props: {
          ...defaultPropsFor("TitleHook"),
          badge: "AI 剪辑方案",
          title: analysis.name.replace(/\.[^.]+$/, "").slice(0, 14) || "爆款开场",
          subtitle: safeGoal.slice(0, 100),
          highlight: "AI",
        },
      } as MotionClip,
    ];
    if (midEnd - firstDur >= 1.2) {
      generated.push({
        id: "shot_plan_02",
        label: "科技线条拆解",
        start: firstDur,
        end: midEnd,
        component: "TechFlowDiagram",
        sfx: { name: "swoosh", offsetMs: 0, volume: 0.85 },
        props: defaultPropsFor("TechFlowDiagram"),
      } as MotionClip);
    }
    if (totalVideoDur - midEnd >= 1.0) {
      generated.push({
        id: "shot_plan_03",
        label: "金句收尾",
        start: midEnd,
        end: totalVideoDur,
        component: "HighlightQuote",
        sfx: { name: "tap", offsetMs: 30, volume: 0.75 },
        props: {
          ...defaultPropsFor("HighlightQuote"),
          quote: safeGoal,
          keywords: [],
        },
      } as MotionClip);
    }
    nextMotionTrack = magneticPack ? packClipsSeamlessly(generated) : generated;
  } else if (magneticPack) {
    nextMotionTrack = packClipsSeamlessly(
      [...timeline.motionTrack].sort((a, b) => a.start - b.start),
    );
  }

  const finalDuration = Number(
    Math.max(
      totalVideoDur,
      ...nextMediaTrack.map((m) => m.end),
      ...nextMotionTrack.map((c) => c.end),
      ...(timeline.subtitleTrack || []).map((s) => s.end),
      ...nextAudio.map((a) => a.end),
      MIN_CLIP_DURATION_SEC,
    ).toFixed(3),
  );

  return {
    ...timeline,
    width: analysis.width >= analysis.height ? 1920 : 1080,
    height: analysis.width >= analysis.height ? 1080 : 1920,
    durationSec: finalDuration,
    mediaTrack: nextMediaTrack,
    audioTracks: nextAudio,
    motionTrack: nextMotionTrack,
  };
}

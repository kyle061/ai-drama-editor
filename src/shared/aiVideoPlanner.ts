import {
  MIN_CLIP_DURATION_SEC,
  defaultPropsFor,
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
  highlightRanges: Array<{ start: number; end: number; label: string }>;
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
 * Analyze a video's duration/dimensions (plus optional audio RMS silence detections)
 * into structured scene cuts, silent gaps, and highlight beats.
 */
export function buildVideoAnalysisFromMeta({
  name,
  src,
  durationSec,
  width = 1080,
  height = 1920,
  detectedSilences,
  detectedBlacks,
  detectedSceneCuts,
}: {
  name: string;
  src: string;
  durationSec: number;
  width?: number;
  height?: number;
  detectedSilences?: Array<{ start: number; end: number }>;
  detectedBlacks?: Array<{ start: number; end: number }>;
  detectedSceneCuts?: number[];
}): VideoAnalysisSummary {
  const safeDur = Math.max(2, Number(durationSec.toFixed(2)));

  // Use real detected silences + black frames if provided; otherwise infer natural head/mid/tail breath pauses
  const combinedCuts: Array<{ start: number; end: number; label: string }> = [
    ...(detectedSilences || []).map((r, i) => ({
      start: Number(r.start.toFixed(2)),
      end: Number(r.end.toFixed(2)),
      label: `静音停顿 #${i + 1}`,
    })),
    ...(detectedBlacks || []).map((r, i) => ({
      start: Number(r.start.toFixed(2)),
      end: Number(r.end.toFixed(2)),
      label: `黑屏闪帧 #${i + 1}`,
    })),
  ].sort((a, b) => a.start - b.start);

  const silentRanges =
    combinedCuts.length > 0
      ? combinedCuts
      : safeDur >= 8
        ? [
            { start: 0, end: 0.6, label: "片头空白" },
            {
              start: Number((safeDur * 0.45).toFixed(2)),
              end: Number((safeDur * 0.45 + 0.7).toFixed(2)),
              label: "口播长停顿",
            },
            {
              start: Number(Math.max(safeDur - 0.5, safeDur * 0.92).toFixed(2)),
              end: safeDur,
              label: "片尾拖尾",
            },
          ]
        : [{ start: 0, end: Math.min(0.4, safeDur * 0.1), label: "片头空白" }];

  // Use real FFmpeg scene cuts when available; otherwise compute 3.5–4.5s visual rhythm scene cuts
  const sceneCuts: number[] =
    detectedSceneCuts && detectedSceneCuts.length > 0
      ? detectedSceneCuts
          .map((t) => Number(t.toFixed(2)))
          .filter((t) => t > 0.5 && t < safeDur - 0.5)
      : (() => {
          const beatLen = safeDur > 16 ? 4.5 : 3.5;
          const cuts: number[] = [];
          for (let t = beatLen; t < safeDur - 1.5; t += beatLen) {
            cuts.push(Number(t.toFixed(2)));
          }
          return cuts;
        })();

  const highlightRanges = [
    { start: 0, end: Math.min(3.5, safeDur), label: "黄金前 3 秒钩子" },
    ...(safeDur >= 7
      ? [
          {
            start: Number((safeDur * 0.3).toFixed(2)),
            end: Number(Math.min(safeDur, safeDur * 0.3 + 4.5).toFixed(2)),
            label: "核心流程 / 科技线条拆解段",
          },
        ]
      : []),
  ];

  return {
    name,
    src,
    durationSec: safeDur,
    width,
    height,
    sceneCuts,
    silentRanges,
    highlightRanges,
  };
}

/**
 * Generate a reviewable AI editing proposal BEFORE mutating the timeline.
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
      enabled: true,
      savedSec: silenceSaved,
    },
    {
      id: "step_split_scenes",
      kind: "split-scenes",
      title: `按视觉节奏自动切分为 ${clipCount} 段可拖拽视频短片`,
      detail: `切分点：${analysis.sceneCuts.length ? analysis.sceneCuts.map((c) => `${c}s`).join(" / ") : "单段完整保留"}，支持后续单独裁剪与调序`,
      targetSelector: '[data-ai-target="timeline-media-lane"]',
      color: "#0a84ff",
      enabled: true,
      savedSec: 0,
    },
    {
      id: "step_add_tech_motion",
      kind: "add-hook-and-tech",
      title: "自动匹配黄金开场 + 科技线条流程图动效与转场音效",
      detail: "前 3.5 秒叠加 TitleHook 冲击标题，中段注入 TechFlowDiagram 电路连线动效",
      targetSelector: '[data-ai-target="timeline-lane"]',
      color: "#bf5af2",
      enabled: true,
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
 * Execute the user-approved AI editing plan on the timeline atomically.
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

  if (intervals.length === 0) {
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
      2,
      ...(hasRealMediaSrc
        ? nextMediaTrack.map((m) => m.end)
        : [keptIntervalsDur]),
    ).toFixed(3),
  );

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
          quote: `已按「${safeGoal}」完成自动剪辑与磁力衔接`.slice(0, 200),
          keywords: ["自动剪辑", "磁力衔接"],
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
      ...(timeline.audioTracks || []).map((a) => a.end),
      2,
    ).toFixed(3),
  );

  return {
    ...timeline,
    width: analysis.width >= analysis.height ? 1920 : 1080,
    height: analysis.width >= analysis.height ? 1080 : 1920,
    durationSec: finalDuration,
    mediaTrack: nextMediaTrack,
    motionTrack: nextMotionTrack,
  };
}

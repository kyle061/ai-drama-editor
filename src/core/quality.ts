import { clipDurationMs, formatTimecode } from "./time.js";
import { cueRange } from "./subtitles.js";
import type { Clip, Cue, Project, QualityIssue, QualityReport } from "./types.js";

const GAP_THRESHOLD_MS = 40;

function issue(input: {
  id: string;
  rule: string;
  severity: QualityIssue["severity"];
  title: string;
  message: string;
  suggestion: string;
  relatedIds?: string[];
  clipId?: string;
  cueId?: string;
  timeRange?: { inMs: number; outMs: number };
}): QualityIssue {
  const relatedIds = input.relatedIds ?? [
    ...(input.clipId ? [input.clipId] : []),
    ...(input.cueId ? [input.cueId] : []),
  ];
  const timecode = input.timeRange
    ? `${formatTimecode(input.timeRange.inMs)} – ${formatTimecode(input.timeRange.outMs)}`
    : undefined;
  return {
    id: input.id,
    rule: input.rule,
    severity: input.severity,
    level: input.severity,
    title: input.title,
    message: input.message,
    description: input.message,
    suggestion: input.suggestion,
    recommendation: input.suggestion,
    clipId: input.clipId,
    cueId: input.cueId,
    relatedIds,
    timecode,
    timeRange: input.timeRange,
  };
}

function laneKey(clip: Clip): string {
  return `${clip.track}:${clip.track === "video" ? clip.videoLayer ?? 0 : clip.audioLayer ?? 0}`;
}

function clipRange(clip: Clip): { inMs: number; outMs: number } {
  return {
    inMs: clip.timelineInMs,
    outMs: clip.timelineInMs + clipDurationMs(clip),
  };
}

function addAssetIssues(project: Project, issues: QualityIssue[]): void {
  for (const clip of project.clips) {
    const asset = project.assets.find((item) => item.id === clip.assetId);
    if (!asset) {
      issues.push(
        issue({
          id: `asset-missing:${clip.id}`,
          rule: "asset-available",
          severity: "error",
          title: "素材不存在",
          message: `片段 ${clip.id} 引用了素材 ${clip.assetId}，但素材库中找不到它。`,
          suggestion: "重新导入素材，或从方案中移除该片段。",
          clipId: clip.id,
          timeRange: clipRange(clip),
        }),
      );
    } else if (asset.status !== "ready") {
      issues.push(
        issue({
          id: `asset-unavailable:${clip.id}:${asset.status}`,
          rule: "asset-available",
          severity: "error",
          title: "素材不可用",
          message: `片段 ${clip.id} 的素材 ${asset.name} 状态为 ${asset.status}。${asset.statusReason || ""}`.trim(),
          suggestion: "修复或重新导入素材后再确认方案。",
          clipId: clip.id,
          timeRange: clipRange(clip),
        }),
      );
    }
  }
}

function addTimelineIssues(project: Project, issues: QualityIssue[]): void {
  const videos = project.clips.filter((clip) => clip.track === "video");
  if (videos.length === 0) {
    issues.push(
      issue({
        id: "timeline:no-video",
        rule: "video-present",
        severity: "error",
        title: "时间线没有视频片段",
        message: "当前时间线没有可播放的视频片段。",
        suggestion: "导入至少一个可用视频素材并放入视频轨。",
      }),
    );
  }

  const lanes = new Map<string, Clip[]>();
  for (const clip of project.clips) {
    const key = laneKey(clip);
    const lane = lanes.get(key) ?? [];
    lane.push(clip);
    lanes.set(key, lane);
  }
  for (const [key, clips] of lanes) {
    const ordered = clips.slice().sort((a, b) => {
      return a.timelineInMs - b.timelineInMs || a.id.localeCompare(b.id);
    });
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      const previousRange = clipRange(previous);
      const currentRange = clipRange(current);
      if (currentRange.inMs < previousRange.outMs) {
        issues.push(
          issue({
            id: `timeline-overlap:${key}:${previous.id}:${current.id}`,
            rule: "timeline-overlap",
            severity: "error",
            title: "片段重叠",
            message: `${key} 上的片段 ${previous.id} 与 ${current.id} 发生重叠。`,
            suggestion: "调整入点或出点，确保同一轨道的片段按顺序排列。",
            relatedIds: [previous.id, current.id],
            timeRange: {
              inMs: currentRange.inMs,
              outMs: Math.min(previousRange.outMs, currentRange.outMs),
            },
          }),
        );
      } else if (currentRange.inMs > previousRange.outMs + GAP_THRESHOLD_MS) {
        issues.push(
          issue({
            id: `timeline-gap:${key}:${previous.id}:${current.id}`,
            rule: "timeline-gap",
            severity: "warning",
            title: "时间线存在空隙",
            message: `${key} 上的片段 ${previous.id} 与 ${current.id} 之间有 ${formatTimecode(currentRange.inMs - previousRange.outMs)} 的空隙。`,
            suggestion: "确认这是有意留出的黑屏，或使用清理空隙来对齐片段。",
            relatedIds: [previous.id, current.id],
            timeRange: {
              inMs: previousRange.outMs,
              outMs: currentRange.inMs,
            },
          }),
        );
      }
    }
  }
}

function addSubtitleIssues(project: Project, issues: QualityIssue[]): void {
  const videos = project.clips.filter((clip) => clip.track === "video");
  const timelineEnd = videos.reduce(
    (end, clip) => Math.max(end, clip.timelineInMs + clipDurationMs(clip)),
    0,
  );
  for (const cue of project.cues) {
    const range = cueRange(cue, project.clips);
    const clip = cue.clipId
      ? project.clips.find((item) => item.id === cue.clipId)
      : undefined;
    if (cue.clipId && !clip) {
      issues.push(
        issue({
          id: `subtitle-missing-clip:${cue.id}`,
          rule: "subtitle-bounds",
          severity: "error",
          title: "字幕关联片段不存在",
          message: `字幕 ${cue.id} 关联了不存在的片段 ${cue.clipId}。`,
          suggestion: "重新绑定字幕到片段，或删除失效字幕。",
          cueId: cue.id,
        }),
      );
    } else if (range) {
      const clipEnd = clip
        ? clip.timelineInMs + clipDurationMs(clip)
        : timelineEnd;
      const outsideTimeline = range.inMs < 0 || range.outMs > timelineEnd;
      const outsideClip =
        !!clip &&
        (range.inMs < clip.timelineInMs || range.outMs > clipEnd);
      if (outsideTimeline || outsideClip) {
        issues.push(
          issue({
            id: `subtitle-out-of-bounds:${cue.id}`,
            rule: "subtitle-bounds",
            severity: "error",
            title: "字幕超出时间边界",
            message: `字幕 ${cue.id} 的时间范围 ${formatTimecode(range.inMs)} – ${formatTimecode(range.outMs)} 超出了${outsideClip ? "关联片段或" : ""}时间线。`,
            suggestion: "缩短字幕时长，或把字幕重新绑定到覆盖该时间范围的片段。",
            cueId: cue.id,
            timeRange: range,
          }),
        );
      }
    }
    const lines = cue.text.split("\n");
    const maxLines = cue.style?.maxLines ?? 2;
    const maxChars = cue.language.toLowerCase().startsWith("zh") ? 18 : 42;
    if (lines.length > maxLines || lines.some((line) => line.length > maxChars)) {
      issues.push(
        issue({
          id: `subtitle-too-long:${cue.id}`,
          rule: "subtitle-readability",
          severity: "warning",
          title: "字幕文本过长",
          message: `字幕 ${cue.id} 超过了 ${maxLines} 行或单行 ${maxChars} 字的可读范围。`,
          suggestion: "拆分字幕或精简文本后再导出。",
          cueId: cue.id,
          timeRange: range ?? undefined,
        }),
      );
    }
    if (cue.uncertain) {
      issues.push(
        issue({
          id: `subtitle-uncertain:${cue.id}`,
          rule: "subtitle-certainty",
          severity: "warning",
          title: "字幕需要人工确认",
          message: `字幕 ${cue.id} 来自不确定的识别结果。`,
          suggestion: "播放原片并校对这条字幕后再继续。",
          cueId: cue.id,
          timeRange: range ?? undefined,
        }),
      );
    }
  }
}

/** Analyze only the supplied project snapshot. The function has no I/O or UI dependencies. */
export function analyzeQuality(project: Project): QualityReport {
  const issues: QualityIssue[] = [];
  addAssetIssues(project, issues);
  addTimelineIssues(project, issues);
  addSubtitleIssues(project, issues);
  if (project.analysis?.uncertain) {
    issues.push(
      issue({
        id: "analysis:uncertain",
        rule: "analysis-certainty",
        severity: "warning",
        title: "分析结果需要人工确认",
        message: "素材分析标记为不确定，自动方案不能确认未验证的画面、对白或情绪判断。",
        suggestion: "打开原片检查相关片段，再决定是否继续执行方案。",
      }),
    );
  }
  const errorCount = issues.filter((item) => item.severity === "error").length;
  const warningCount = issues.length - errorCount;
  return {
    issues,
    errorCount,
    warningCount,
    canConfirm: errorCount === 0,
    requiresHumanReview: warningCount > 0,
    summary:
      errorCount > 0
        ? `发现 ${errorCount} 个错误${warningCount ? `、${warningCount} 个警告` : ""}，修复错误后才能确认方案。`
        : warningCount > 0
          ? `发现 ${warningCount} 个警告，建议人工确认后继续。`
          : "未发现时间线、素材或字幕质量问题。",
  };
}

/** Descriptive aliases make the pure rule entry point easy to discover. */
export const buildQualityReport = analyzeQuality;
export const inspectProjectQuality = analyzeQuality;
export const analyzeProjectQuality = analyzeQuality;
export const createQualityReport = analyzeQuality;

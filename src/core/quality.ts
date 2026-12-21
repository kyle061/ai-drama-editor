import { clipDurationMs, formatTimecode } from "./time.js";
import { cueRange } from "./subtitles.js";
import type {
  Clip,
  Command,
  Cue,
  Project,
  QualityIssue,
  QualityReport,
} from "./types.js";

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
  fixable?: boolean;
  fixLabel?: string;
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
    title: input.title,
    message: input.message,
    suggestion: input.suggestion,
    clipId: input.clipId,
    cueId: input.cueId,
    relatedIds,
    timecode,
    timeRange: input.timeRange,
    fixable: input.fixable,
    fixLabel: input.fixLabel,
  };
}

function clipProtected(clip: Clip | undefined): boolean {
  return !!clip && (clip.locked || clip.mustKeep);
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
          rule: "asset-missing",
          severity: "error",
          title: "素材不存在",
          message: `片段 ${clip.id} 引用了素材 ${clip.assetId}，但素材库中找不到它。`,
          suggestion: "重新导入素材，或从方案中移除该片段。",
          clipId: clip.id,
          timeRange: clipRange(clip),
          fixable: !clipProtected(clip),
          fixLabel: "移出失效片段",
        }),
      );
    } else if (asset.status !== "ready") {
      issues.push(
        issue({
          id: `asset-unavailable:${clip.id}:${asset.status}`,
          rule: "asset-unavailable",
          severity: "error",
          title: "素材不可用",
          message: `片段 ${clip.id} 的素材 ${asset.name} 状态为 ${asset.status}。${asset.statusReason || ""}`.trim(),
          suggestion: "修复或重新导入素材后再确认方案。",
          clipId: clip.id,
          timeRange: clipRange(clip),
          fixable: !clipProtected(clip),
          fixLabel: "移出失效片段",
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
    if (ordered.length < 2) continue;
    let maxOutClip = ordered[0];
    let maxOutMs = clipRange(maxOutClip).outMs;
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = maxOutClip;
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
            clipId: current.id,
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
            clipId: current.id,
            timeRange: {
              inMs: previousRange.outMs,
              outMs: currentRange.inMs,
            },
            fixable:
              !clipProtected(previous) &&
              !clipProtected(current) &&
              clips.every((item) => !clipProtected(item)),
            fixLabel: "一键清隙",
          }),
        );
      }
      if (currentRange.outMs > maxOutMs) {
        maxOutMs = currentRange.outMs;
        maxOutClip = current;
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
          rule: "subtitle-missing-clip",
          severity: "error",
          title: "字幕关联片段不存在",
          message: `字幕 ${cue.id} 关联了不存在的片段 ${cue.clipId}。`,
          suggestion: "重新绑定字幕到片段，或删除失效字幕。",
          cueId: cue.id,
          fixable: true,
          fixLabel: "移除失效字幕",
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
            rule: "subtitle-out-of-bounds",
            severity: "error",
            title: "字幕超出时间边界",
            message: `字幕 ${cue.id} 的时间范围 ${formatTimecode(range.inMs)} – ${formatTimecode(range.outMs)} 超出了${outsideClip ? "关联片段或" : ""}时间线。`,
            suggestion: "缩短字幕时长，或把字幕重新绑定到覆盖该时间范围的片段。",
            cueId: cue.id,
            clipId: clip?.id,
            timeRange: range,
            fixable: !clipProtected(clip),
            fixLabel: "裁剪至片段边界",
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
          rule: "subtitle-too-long",
          severity: "warning",
          title: "字幕文本过长",
          message: `字幕 ${cue.id} 超过了 ${maxLines} 行或单行 ${maxChars} 字的可读范围。`,
          suggestion: "拆分字幕或精简文本后再导出。",
          cueId: cue.id,
          clipId: clip?.id,
          timeRange: range ?? undefined,
          fixable: !cue.clipId || (!!clip && !clipProtected(clip)),
          fixLabel: "拆分长字幕",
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
          clipId: clip?.id,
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

function textFits(text: string, maxLines: number, maxChars: number): boolean {
  const lines = text.split("\n");
  return lines.length <= maxLines && lines.every((line) => line.length <= maxChars);
}

function splitReadableText(
  text: string,
  maxLines: number,
  maxChars: number,
): [string, string] | null {
  const normalized = text.replace(/\s*\n+\s*/g, " ").trim();
  const chars = Array.from(normalized);
  if (chars.length < 2 || chars.length > maxLines * maxChars * 2) return null;
  const midpoint = Math.floor(chars.length / 2);
  const punctuation = /[,，。！？；：、.!?;:]/;
  const candidates = Array.from({ length: chars.length - 1 }, (_, index) => index + 1)
    .filter((index) => {
      const left = chars.slice(0, index).join("").trim();
      const right = chars.slice(index).join("").trim();
      return (
        left.length > 0 &&
        right.length > 0 &&
        textFits(left, maxLines, maxChars) &&
        textFits(right, maxLines, maxChars)
      );
    })
    .sort((a, b) => {
      const aBoundary = punctuation.test(chars[a - 1] || "") || /\s/.test(chars[a - 1] || "");
      const bBoundary = punctuation.test(chars[b - 1] || "") || /\s/.test(chars[b - 1] || "");
      if (aBoundary !== bBoundary) return aBoundary ? -1 : 1;
      return Math.abs(a - midpoint) - Math.abs(b - midpoint);
    });
  const splitAt = candidates[0];
  if (!splitAt) return null;
  const first = chars.slice(0, splitAt).join("").trim();
  const second = chars.slice(splitAt).join("").trim();
  return first && second ? [first, second] : null;
}

function nextCueId(project: Project, cueId: string): string {
  const base = `${cueId}:2`;
  if (!project.cues.some((cue) => cue.id === base)) return base;
  let index = 3;
  while (project.cues.some((cue) => cue.id === `${cueId}:${index}`)) index += 1;
  return `${cueId}:${index}`;
}

/**
 * Build deterministic, undoable quality repairs for the supplied project snapshot.
 * The returned commands are ordinary editor commands and can therefore be sent
 * through the same operation/undo path as a hand edit.
 */
export function buildQualityFixCommands(
  project: Project,
  issueIds?: string[],
): { commands: Command[]; fixedIssueIds: string[]; skippedIssueIds: string[] } {
  const report = analyzeQuality(project);
  const selected = issueIds
    ? report.issues.filter((item) => issueIds.includes(item.id))
    : report.issues;
  const commands: Command[] = [];
  const fixedIssueIds: string[] = [];
  const skippedIssueIds: string[] = [];
  const closedTracks = new Set<string>();
  const deferredGapCommands: Command[] = [];
  const deletedClipIds = new Set<string>();
  const mutatedCueIds = new Set<string>();

  const skip = (id: string) => {
    if (!skippedIssueIds.includes(id)) skippedIssueIds.push(id);
  };
  const fixed = (id: string) => {
    if (!fixedIssueIds.includes(id)) fixedIssueIds.push(id);
  };

  for (const item of selected) {
    if (!item.fixable) {
      skip(item.id);
      continue;
    }
    if (item.rule === "timeline-gap") {
      const clip = item.clipId
        ? project.clips.find((candidate) => candidate.id === item.clipId)
        : undefined;
      const track = clip?.track;
      const trackClips = track
        ? project.clips.filter((candidate) => candidate.track === track)
        : [];
      if (!track || trackClips.some(clipProtected)) {
        skip(item.id);
        continue;
      }
      if (!closedTracks.has(track)) {
        deferredGapCommands.push({ type: "closeGaps", track });
        closedTracks.add(track);
      }
      fixed(item.id);
      continue;
    }

    if (item.rule === "subtitle-missing-clip") {
      if (!item.cueId || !project.cues.some((cue) => cue.id === item.cueId)) {
        skip(item.id);
        continue;
      }
      commands.push({ type: "deleteCue", cueId: item.cueId });
      mutatedCueIds.add(item.cueId);
      fixed(item.id);
      continue;
    }

    if (item.rule === "asset-missing" || item.rule === "asset-unavailable") {
      const clip = project.clips.find((candidate) => candidate.id === item.clipId);
      if (!clip || clipProtected(clip)) {
        skip(item.id);
        continue;
      }
      if (deletedClipIds.has(clip.id)) {
        fixed(item.id);
        continue;
      }
      commands.push({ type: "delete", clipId: clip.id, ripple: true });
      deletedClipIds.add(clip.id);
      fixed(item.id);
      continue;
    }

    const cue = item.cueId
      ? project.cues.find((candidate) => candidate.id === item.cueId)
      : undefined;
    if (!cue) {
      skip(item.id);
      continue;
    }
    if (mutatedCueIds.has(cue.id)) {
      skip(item.id);
      continue;
    }
    const boundClip = cue.clipId
      ? project.clips.find((candidate) => candidate.id === cue.clipId)
      : undefined;
    if (boundClip && deletedClipIds.has(boundClip.id)) {
      fixed(item.id);
      continue;
    }
    if (clipProtected(boundClip)) {
      skip(item.id);
      continue;
    }
    if (cue.clipId && !boundClip) {
      skip(item.id);
      continue;
    }

    if (item.rule === "subtitle-out-of-bounds") {
      if (boundClip) {
        const duration = clipDurationMs(boundClip);
        if (duration < 40) {
          commands.push({ type: "deleteCue", cueId: cue.id });
          mutatedCueIds.add(cue.id);
          fixed(item.id);
          continue;
        }
        const timelineEnd = project.clips
          .filter((clip) => clip.track === "video")
          .reduce((end, clip) => Math.max(end, clipRange(clip).outMs), 0);
        const minimumOffset = Math.max(0, -boundClip.timelineInMs);
        const maximumOffset = Math.min(
          duration - 40,
          timelineEnd - boundClip.timelineInMs - 40,
        );
        if (maximumOffset < minimumOffset) {
          commands.push({ type: "deleteCue", cueId: cue.id });
          mutatedCueIds.add(cue.id);
          fixed(item.id);
          continue;
        }
        const offset = Math.max(
          minimumOffset,
          Math.min(cue.offsetInClipMs, maximumOffset),
        );
        const nextDuration = Math.min(
          Math.max(40, cue.durationMs),
          duration - offset,
          timelineEnd - (boundClip.timelineInMs + offset),
        );
        if (nextDuration < 40) {
          commands.push({ type: "deleteCue", cueId: cue.id });
          mutatedCueIds.add(cue.id);
          fixed(item.id);
          continue;
        }
        if (offset !== cue.offsetInClipMs || nextDuration !== cue.durationMs) {
          commands.push({
            type: "updateCue",
            cueId: cue.id,
            offsetInClipMs: Math.round(offset),
            durationMs: Math.round(nextDuration),
          });
        }
        mutatedCueIds.add(cue.id);
        fixed(item.id);
        continue;
      }
      let timelineEnd = project.clips
        .filter((clip) => clip.track === "video")
        .reduce((end, clip) => Math.max(end, clipRange(clip).outMs), 0);
      if (closedTracks.has("video")) {
        const compacted = new Map<string, number>();
        for (const clip of project.clips.filter((candidate) => candidate.track === "video")) {
          const lane = laneKey(clip);
          compacted.set(lane, (compacted.get(lane) ?? 0) + clipDurationMs(clip));
        }
        timelineEnd = Math.min(timelineEnd, Math.max(0, ...compacted.values()));
      }
      if (cue.absoluteInMs == null || timelineEnd < 40) {
        skip(item.id);
        continue;
      }
      const absoluteIn = Math.max(0, Math.min(cue.absoluteInMs, timelineEnd - 40));
      const nextDuration = Math.min(Math.max(40, cue.durationMs), timelineEnd - absoluteIn);
      if (nextDuration < 40) {
        commands.push({ type: "deleteCue", cueId: cue.id });
        mutatedCueIds.add(cue.id);
      } else if (absoluteIn !== cue.absoluteInMs || nextDuration !== cue.durationMs) {
        commands.push({
          type: "updateCue",
          cueId: cue.id,
          absoluteInMs: Math.round(absoluteIn),
          durationMs: Math.round(nextDuration),
        });
      }
      mutatedCueIds.add(cue.id);
      fixed(item.id);
      continue;
    }

    if (item.rule === "subtitle-too-long") {
      const maxLines = cue.style?.maxLines ?? 2;
      const maxChars = cue.language.toLowerCase().startsWith("zh") ? 18 : 42;
      const split = splitReadableText(cue.text, maxLines, maxChars);
      const total = cue.durationMs;
      if (!split || total < 80) {
        skip(item.id);
        continue;
      }
      const firstDuration = Math.max(40, Math.floor(total / 2));
      const secondDuration = total - firstDuration;
      if (secondDuration < 40) {
        skip(item.id);
        continue;
      }
      const second: Cue = {
        ...structuredClone(cue),
        id: nextCueId(project, cue.id),
        text: split[1],
        offsetInClipMs: cue.offsetInClipMs + firstDuration,
        durationMs: secondDuration,
      };
      if (cue.absoluteInMs != null && !cue.clipId)
        second.absoluteInMs = cue.absoluteInMs + firstDuration;
      commands.push({
        type: "updateCue",
        cueId: cue.id,
        text: split[0],
        durationMs: firstDuration,
      });
      commands.push({ type: "addCue", cue: second });
      mutatedCueIds.add(cue.id);
      fixed(item.id);
    } else {
      skip(item.id);
    }
  }

  commands.push(...deferredGapCommands);
  return { commands, fixedIssueIds, skippedIssueIds };
}

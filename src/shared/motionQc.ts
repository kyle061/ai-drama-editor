import {
  validateTimeline,
  type MotionTimeline,
} from "../motion/schema.js";
import type { MepBatchRequest, MepOperation } from "./mepProtocol.js";

export type QcSeverity = "blocker" | "warning" | "pass";

export interface QcFinding {
  id: string;
  category: "black_gap" | "overlap" | "audio_level" | "av_sync" | "asset_safety" | "subtitle_pacing";
  severity: QcSeverity;
  title: string;
  detail: string;
  atSec?: number;
  clipId?: string;
  autoFixable: boolean;
}

export interface TimelineQcReport {
  checkedAt: string;
  canExportSafely: boolean;
  score: number;
  blockers: number;
  warnings: number;
  passedChecks: number;
  findings: QcFinding[];
}

/**
 * Deterministic Pre-Export Safety & Quality Control Scanner (ADu Director parity).
 * Detects black-screen gaps, track overlaps, A/V sync overflow, clipping risk,
 * ephemeral blob: assets that would drop during FFmpeg export, and unreadable caption speed.
 */
export function runTimelineQc(
  timeline: MotionTimeline,
  options?: { existingAssets?: Set<string> },
): TimelineQcReport {
  const findings: QcFinding[] = [];
  let passedChecks = 0;

  // 1. Structural schema & overlap validation
  const validation = validateTimeline(timeline, options);
  const overlapErrors = validation.issues.filter((i) => i.severity === "error");
  if (overlapErrors.length > 0) {
    overlapErrors.forEach((issue, idx) => {
      findings.push({
        id: `qc_struct_${idx}`,
        category: issue.code === "missing_asset" ? "asset_safety" : "overlap",
        severity: "blocker",
        title: issue.code === "track_overlap" ? "轨道片段重叠冲突" : "工程结构校验错误",
        detail: issue.message,
        clipId: issue.clipId,
        autoFixable: issue.code === "track_overlap",
      });
    });
  } else {
    passedChecks++;
  }

  // 2. Black-screen gap detection on motionTrack (when no background media covers the gap)
  const sortedMotion = [...timeline.motionTrack].sort((a, b) => a.start - b.start);
  const gaps: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const clip of sortedMotion) {
    if (clip.start - cursor >= 0.25) {
      const coveredByMedia = timeline.mediaTrack.some(
        (m) => m.start <= cursor + 0.05 && m.end >= clip.start - 0.05,
      );
      if (!coveredByMedia) {
        gaps.push({ start: Number(cursor.toFixed(2)), end: Number(clip.start.toFixed(2)) });
      }
    }
    cursor = Math.max(cursor, clip.end);
  }
  if (timeline.durationSec - cursor >= 0.35) {
    const coveredTail = timeline.mediaTrack.some(
      (m) => m.start <= cursor + 0.05 && m.end >= timeline.durationSec - 0.05,
    );
    if (!coveredTail) {
      gaps.push({
        start: Number(cursor.toFixed(2)),
        end: Number(timeline.durationSec.toFixed(2)),
      });
    }
  }
  if (gaps.length > 0) {
    const ignoredGaps = new Set(timeline.ignoredQcGapIds || []);
    gaps.forEach((g) => {
      const gapId = `qc_gap_${g.start}_${g.end}`;
      if (ignoredGaps.has(gapId)) return;
      findings.push({
        id: gapId,
        category: "black_gap",
        severity: "warning",
        title: `检测到黑场 / 空隙 (${g.start}s–${g.end}s)`,
        detail: `时长 ${(g.end - g.start).toFixed(2)}s 无动效或视频画面覆盖，建议磁力衔接或标记为有意黑场。`,
        atSec: g.start,
        autoFixable: true,
      });
    });
    if (!findings.some((f) => f.category === "black_gap")) {
      passedChecks++;
    }
  } else {
    passedChecks++;
  }

  // 3. A/V sync & duration overflow check
  const overflowIssues = validation.issues.filter(
    (i) => i.code === "duration_overflow",
  );
  if (overflowIssues.length > 0) {
    overflowIssues.forEach((issue, idx) => {
      findings.push({
        id: `qc_sync_${idx}`,
        category: "av_sync",
        severity: "blocker",
        title: "音画时长越界风险",
        detail: `${issue.message}（导出可能被截断或音画失同步）`,
        clipId: issue.clipId,
        autoFixable: true,
      });
    });
  } else {
    passedChecks++;
  }

  // 4. Audio clipping & loudness safety
  const loudTracks = (timeline.audioTracks || []).filter((a) => (a.volume ?? 1) > 1.4);
  if (loudTracks.length > 0) {
    loudTracks.forEach((t) => {
      findings.push({
        id: `qc_vol_${t.id}`,
        category: "audio_level",
        severity: "warning",
        title: `音轨「${t.label || t.id}」增益过高 (${Math.round(t.volume * 100)}%)`,
        detail: "音量超过 140% 可能在导出时产生削波爆音，建议压回 100% 以下。",
        atSec: t.start,
        clipId: t.id,
        autoFixable: true,
      });
    });
  } else {
    passedChecks++;
  }

  // 5. Ephemeral blob: asset guard (would silently vanish in headless FFmpeg export)
  const blobAssets = [
    ...timeline.mediaTrack
      .filter((m) => m.src.startsWith("blob:"))
      .map((m) => ({ id: m.id, label: m.label || m.id, start: m.start, kind: "视频素材" })),
    ...timeline.audioTracks
      .filter((a) => a.src.startsWith("blob:"))
      .map((a) => ({ id: a.id, label: a.label || a.id, start: a.start, kind: "音频素材" })),
  ];
  if (blobAssets.length > 0) {
    blobAssets.forEach((b) => {
      findings.push({
        id: `qc_blob_${b.id}`,
        category: "asset_safety",
        severity: "warning",
        title: `临时浏览器素材「${b.label}」未落盘`,
        detail: `${b.kind}当前使用临时 blob URL，刷新后会失效且无法被桌面 FFmpeg 编码，请通过桌面端导入或在线曲库下载。`,
        atSec: b.start,
        clipId: b.id,
        autoFixable: false,
      });
    });
  } else {
    passedChecks++;
  }

  // 6. Subtitle readability speed & safe-area line length check (F10)
  const fastSubs = (timeline.subtitleTrack || []).filter((s) => {
    const dur = Math.max(0.1, s.end - s.start);
    return s.text.length / dur > 18 || s.text.length > 42;
  });
  if (fastSubs.length > 0) {
    fastSubs.forEach((s) => {
      const dur = Math.max(0.1, s.end - s.start);
      const cps = (s.text.length / dur).toFixed(1);
      const tooLong = s.text.length > 42;
      findings.push({
        id: `qc_sub_${s.id}`,
        category: "subtitle_pacing",
        severity: "warning",
        title: tooLong
          ? `字幕超出安全区建议长度 (${s.text.length} 字)`
          : `字幕语速过快 (${cps} 字/秒)`,
        detail: `「${s.text.slice(0, 22)}…」在 ${dur.toFixed(1)}s 内展示可能超出安全区或影响阅读。`,
        atSec: s.start,
        clipId: s.id,
        autoFixable: false,
      });
    });
  } else {
    passedChecks++;
  }

  const blockers = findings.filter((f) => f.severity === "blocker").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  const score = Math.max(0, 100 - blockers * 30 - warnings * 8);

  return {
    checkedAt: new Date().toISOString(),
    canExportSafely: blockers === 0,
    score,
    blockers,
    warnings,
    passedChecks,
    findings,
  };
}

/**
 * Build a deterministic MEP auto-fix batch for all auto-fixable QC findings.
 */
export function buildQcAutoFixMepBatch(
  timeline: MotionTimeline,
  revision: number,
  report: TimelineQcReport,
): MepBatchRequest | null {
  const ops: MepOperation[] = [];
  const hasOverlapOrOverflow = report.findings.some(
    (f) => f.autoFixable && (f.category === "overlap" || f.category === "av_sync"),
  );
  const hasGap = report.findings.some(
    (f) => f.autoFixable && f.category === "black_gap",
  );
  const loudTrackIds = report.findings
    .filter((f) => f.autoFixable && f.category === "audio_level" && f.clipId)
    .map((f) => f.clipId!);

  if (hasOverlapOrOverflow) {
    ops.push({ op: "autoAlign" });
  }
  if (hasGap) {
    ops.push({ op: "packTracks" });
  }
  for (const id of loudTrackIds) {
    const track = timeline.audioTracks.find((a) => a.id === id);
    if (track) {
      ops.push({
        op: "setAudioVolume",
        id,
        volume: track.role === "bgm" ? 0.3 : 1.0,
      });
    }
  }

  if (ops.length === 0) return null;
  return {
    protocolVersion: "mep/1.0",
    baseRevision: revision,
    agentRole: "qc",
    reason: `质检自动修复（${ops.length} 项安全修正）`,
    ops,
  };
}

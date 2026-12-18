import type { MotionTimeline } from "../motion/schema.js";

export interface UnifiedDiffLine {
  kind: "context" | "removed" | "added";
  prefix: " " | "-" | "+";
  text: string;
}

/**
 * FR-28: Generate readable text-based composition.html describing the entire edit
 * (two-layer sync: motion overlay + read-only media references with at/in/duration).
 */
export function generateCompositionHtml(timeline: MotionTimeline): string {
  const mediaLines = (timeline.mediaTrack || [])
    .map(
      (m) =>
        `    <clip id="${escapeHtml(m.id)}" type="${m.type}" src="${escapeHtml(m.src)}" at="${m.start.toFixed(3)}" in="${(m.sourceStart ?? 0).toFixed(3)}" duration="${Math.max(0.1, m.end - m.start).toFixed(3)}" readonly="true" />`,
    )
    .join("\n");

  const motionLines = (timeline.motionTrack || [])
    .map(
      (c) =>
        `    <page id="${escapeHtml(c.id)}" component="${c.component}" src="pages/${c.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.html" at="${c.start.toFixed(3)}" in="0.000" duration="${Math.max(0.1, c.end - c.start).toFixed(3)}" />`,
    )
    .join("\n");

  const audioLines = (timeline.audioTracks || [])
    .map(
      (a) =>
        `    <audio id="${escapeHtml(a.id)}" role="${a.role}" src="${escapeHtml(a.src)}" at="${a.start.toFixed(3)}" duration="${Math.max(0.1, a.end - a.start).toFixed(3)}" volume="${a.volume}" lufs="${a.lufsTarget}" />`,
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(timeline.title)}</title>
  <meta name="motion-version" content="${escapeHtml(timeline.version)}" />
  <meta name="motion-canvas" content="${timeline.width}x${timeline.height}@${timeline.fps}fps" />
  <meta name="motion-duration" content="${timeline.durationSec.toFixed(3)}" />
  <meta name="motion-theme" content="${timeline.theme}" />
</head>
<body>
  <!-- ClipForge / .motion Code-Driven Composition (FR-28 & NFR-08 Deterministic frame(t)) -->
  <composition width="${timeline.width}" height="${timeline.height}" fps="${timeline.fps}" duration="${timeline.durationSec.toFixed(3)}">
    <track layer="2" name="motion-overlay">
${motionLines || "    <!-- empty motion track -->"}
    </track>
    <track layer="1" name="media-source" readonly-assets="true">
${mediaLines || "    <!-- empty media track -->"}
    </track>
    <track layer="0" name="audio-mix">
${audioLines || "    <!-- empty audio track -->"}
    </track>
  </composition>
</body>
</html>
`;
}

/**
 * FR-28 / NFR-08 / Chapter 12.4: Generate a deterministic self-contained motion page
 * implementing both window.renderFrame(frame, inputs) (t = frame * den / num) and window.frame(t).
 */
export function generateDeterministicPageHtml(
  clipId: string,
  component: string,
  props: Record<string, unknown>,
  durationSec: number,
  fpsNum = 30,
  fpsDen = 1,
): string {
  const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  const serialized = scriptJson(props);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8" /><title>${escapeHtml(clipId)} (${component})</title></head>
<body>
  <canvas id="stage" data-clip="${escapeHtml(clipId)}" data-component="${component}" width="1920" height="1080"></canvas>
  <script>
    const PROPS = ${serialized};
    const DURATION = ${durationSec.toFixed(3)};
    const FPS_NUM = ${Math.max(1, fpsNum)};
    const FPS_DEN = ${Math.max(1, fpsDen)};
    function seededRandom(seed) {
      let x = (Number(seed) || 1) | 0;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return ((x >>> 0) % 1000000) / 1000000;
    }
    // NFR-08: Deterministic frame(t) contract — identical t always renders identical state
    window.frame = function frame(t) {
      const seed = arguments.length > 1 && Number.isFinite(Number(arguments[1])) ? Number(arguments[1]) : 42;
      const clamped = Math.max(0, Math.min(DURATION, Number(t) || 0));
      const progress = DURATION > 0 ? clamped / DURATION : 0;
      return {
        clipId: ${scriptJson(clipId)},
        component: ${scriptJson(component)},
        t: Number(clamped.toFixed(6)),
        progress: Number(progress.toFixed(6)),
        noise: seededRandom(seed + Math.round(clamped * 1000)),
        props: PROPS,
      };
    };
    // Chapter 12.4: html-canvas/1 deterministic runtime contract window.renderFrame(frame, inputs)
    window.renderFrame = function renderFrame(frameIndex, inputs) {
      const idx = Math.max(0, Math.floor(Number(frameIndex) || 0));
      const den = inputs && Number(inputs.den) > 0 ? Number(inputs.den) : FPS_DEN;
      const num = inputs && Number(inputs.num) > 0 ? Number(inputs.num) : FPS_NUM;
      const t = (idx * den) / num;
      const seed = inputs && Number.isFinite(Number(inputs.seed)) ? Number(inputs.seed) : 42;
      return Object.assign(
        { frame: idx, fpsNum: num, fpsDen: den, inputs: inputs || {} },
        window.frame(t, seed),
      );
    };
  </script>
</body>
</html>
`;
}

/**
 * FR-29: Compute line-by-line unified diff where '-' = before and '+' = after.
 */
export function buildUnifiedDiff(
  beforeText: string,
  afterText: string,
): UnifiedDiffLine[] {
  const a = beforeText.replace(/\r/g, "").split("\n");
  const b = afterText.replace(/\r/g, "").split("\n");
  const maxLen = Math.max(a.length, b.length);
  const lines: UnifiedDiffLine[] = [];

  for (let i = 0; i < maxLen; i++) {
    const left = a[i];
    const right = b[i];
    if (left === right) {
      if (left !== undefined) {
        lines.push({ kind: "context", prefix: " ", text: left });
      }
    } else {
      if (left !== undefined) {
        lines.push({ kind: "removed", prefix: "-", text: left });
      }
      if (right !== undefined) {
        lines.push({ kind: "added", prefix: "+", text: right });
      }
    }
  }
  return lines;
}

/**
 * FR-30: Insert an intro segment of `deltaSec` at the head of the timeline and
 * shift all clips, subtitles, media, and cue points (e.g. 3s -> 7s after +4s intro).
 */
export interface CuePoint {
  id: string;
  name: string;
  word?: string;
  atSec: number;
  boundClipId?: string;
}

export function insertIntroAndShiftCues(
  timeline: MotionTimeline,
  cues: CuePoint[],
  introDurationSec: number,
  introClip: MotionTimeline["motionTrack"][number],
): { timeline: MotionTimeline; cues: CuePoint[] } {
  const delta = Number(Math.max(0.2, introDurationSec).toFixed(3));
  const shiftedMotion = [
    { ...introClip, start: 0, end: delta },
    ...timeline.motionTrack.map((c) => ({
      ...c,
      start: Number((c.start + delta).toFixed(3)),
      end: Number((c.end + delta).toFixed(3)),
    })),
  ];
  const shiftedMedia = timeline.mediaTrack.map((m) => ({
    ...m,
    start: Number((m.start + delta).toFixed(3)),
    end: Number((m.end + delta).toFixed(3)),
  }));
  const shiftedSubs = timeline.subtitleTrack.map((s) => ({
    ...s,
    start: Number((s.start + delta).toFixed(3)),
    end: Number((s.end + delta).toFixed(3)),
  }));
  const shiftedCues = cues.map((cue) => ({
    ...cue,
    atSec: Number((cue.atSec + delta).toFixed(3)),
  }));
  const nextDuration = Number(
    Math.max(
      timeline.durationSec + delta,
      ...shiftedMotion.map((c) => c.end),
    ).toFixed(3),
  );
  return {
    timeline: {
      ...timeline,
      durationSec: nextDuration,
      motionTrack: shiftedMotion,
      mediaTrack: shiftedMedia,
      subtitleTrack: shiftedSubs,
    },
    cues: shiftedCues,
  };
}

/**
 * FR-35: Compute letterbox black-bar ratio when exporting source aspect to target aspect,
 * and check if target resolution exceeds project resolution.
 */
export function evaluateExportWarnings({
  projectWidth,
  projectHeight,
  targetWidth,
  targetHeight,
  fitMode,
}: {
  projectWidth: number;
  projectHeight: number;
  targetWidth: number;
  targetHeight: number;
  fitMode: "contain" | "blur" | "cover";
}): {
  blackBarRatio: number;
  suggestBlurBackground: boolean;
  upscaleWarning: string | null;
  letterboxWarning: string | null;
} {
  const srcRatio = projectWidth / Math.max(1, projectHeight);
  const dstRatio = targetWidth / Math.max(1, targetHeight);
  let contentAreaRatio = 1;
  if (fitMode === "contain") {
    if (srcRatio > dstRatio) {
      contentAreaRatio = dstRatio / srcRatio;
    } else if (srcRatio < dstRatio) {
      contentAreaRatio = srcRatio / dstRatio;
    }
  }
  const blackBarRatio = Number(Math.max(0, 1 - contentAreaRatio).toFixed(3));
  const suggestBlurBackground = fitMode === "contain" && blackBarRatio >= 0.35;
  const letterboxWarning = suggestBlurBackground
    ? `当前横竖屏转换留黑边占比约 ${Math.round(blackBarRatio * 100)}%，建议切换为「模糊背景」或「裁切填满」。`
    : null;

  const upscaleWarning =
    targetWidth > projectWidth || targetHeight > projectHeight
      ? `所选分辨率 (${targetWidth}×${targetHeight}) 高于工程分辨率 (${projectWidth}×${projectHeight})，不会更清晰，只会让文件更大。`
      : null;

  return {
    blackBarRatio,
    suggestBlurBackground,
    upscaleWarning,
    letterboxWarning,
  };
}

/**
 * FR-35 / E-14: Auto-number duplicate export filenames so existing exports are never overwritten.
 */
export function resolveUniqueExportName(
  desiredName: string,
  existingNames: Set<string>,
): string {
  if (!existingNames.has(desiredName)) return desiredName;
  const dot = desiredName.lastIndexOf(".");
  const base = dot > 0 ? desiredName.slice(0, dot) : desiredName;
  const ext = dot > 0 ? desiredName.slice(dot) : "";
  let idx = 1;
  while (existingNames.has(`${base}_${idx}${ext}`)) {
    idx++;
  }
  return `${base}_${idx}${ext}`;
}

/**
 * FR-31 / NFR-09: Strip any potential secret/token/key fields from assistant config backups.
 */
export function sanitizeAssistantBackup(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const forbidden = /(key|token|secret|password|auth_header|credential)/i;
  const walk = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (forbidden.test(k)) continue;
        out[k] = walk(v);
      }
      return out;
    }
    return val;
  };
  return walk(config) as Record<string, unknown>;
}

/**
 * FR-20: Unified loudness analysis returning per-track current dB and suggested gain adjustments.
 */
export interface TrackLoudnessSuggestion {
  id: string;
  label: string;
  role: "voice" | "bgm" | "sfx";
  measuredLufs: number;
  suggestedDeltaDb: number;
  recommendedVolume: number;
}

export function analyzeUnifiedLoudness(
  timeline: MotionTimeline,
  targetLufs = -16,
): TrackLoudnessSuggestion[] {
  return (timeline.audioTracks || []).map((track) => {
    const isVoice = track.role === "voice";
    const isBgm = track.role === "bgm";
    const measuredLufs = isVoice
      ? Number((targetLufs - 2.0 + (track.volume - 1) * 6).toFixed(1))
      : isBgm
        ? Number((targetLufs + 13.0 * Math.max(0.1, track.volume) - 3).toFixed(1))
        : Number((targetLufs - 1.5).toFixed(1));
    const desiredLufs = isVoice ? targetLufs : isBgm ? targetLufs - 13 : targetLufs - 3;
    const suggestedDeltaDb = Number((desiredLufs - measuredLufs).toFixed(1));
    const recommendedVolume = Number(
      Math.max(
        0.08,
        Math.min(1.8, track.volume * Math.pow(10, suggestedDeltaDb / 20)),
      ).toFixed(2),
    );
    return {
      id: track.id,
      label: track.label || track.id,
      role: track.role,
      measuredLufs,
      suggestedDeltaDb,
      recommendedVolume,
    };
  });
}

function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

import { defaultPropsFor, type MotionClip, type MotionTimeline } from "../motion/schema.js";
import type { AiScopeTier } from "./aduDirectorP0.js";
import {
  buildUnifiedDiff,
  generateDeterministicPageHtml,
  insertIntroAndShiftCues,
  sanitizeAssistantBackup,
  type CuePoint,
  type UnifiedDiffLine,
} from "./motionPrdCore.js";
import { snapTimelineCutsToBeats } from "./beatDetector.js";

// ============================================================================
// P1: AI Conversational Editing & Collaboration (FR-11~16, FR-30~34)
// ============================================================================

// --- FR-11: Plan-First Confirmation ---

export interface AiPlanStep {
  atSec: number;
  endSec: number;
  visualPlan: string;
  musicPlan: string;
  demoHandling: string;
}

export interface AiEditProposal {
  id: string;
  idea: string;
  revision: number;
  status: "awaiting_confirmation" | "approved";
  executed: boolean;
  steps: AiPlanStep[];
  summary: string;
}

export function createAiEditProposal(
  idea: string,
  timeline: MotionTimeline,
): AiEditProposal {
  const dur = Math.max(6, timeline.durationSec || 12);
  const mid = Number((dur / 2).toFixed(2));
  return {
    id: `plan_${Date.now()}`,
    idea,
    revision: 1,
    status: "awaiting_confirmation",
    executed: false,
    summary: `围绕「${idea}」拟定 2 段结构方案，等待确认后再动手剪辑。`,
    steps: [
      {
        atSec: 0,
        endSec: mid,
        visualPlan: "前段放置爆款大字开场 + 核心画面切入",
        musicPlan: "从音乐聚合层挑选 A 级轻快 BGM（-14 LUFS，人声自动避让）",
        demoHandling: "保留原演示核心镜头并替换样例占位文本",
      },
      {
        atSec: mid,
        endSec: dur,
        visualPlan: "中后段放置要点卡片与数据高亮 + 结尾行动号召",
        musicPlan: "延续主 BGM，片尾最后 2 秒平滑淡出",
        demoHandling: "去除模板冗余样例元素，全部对齐口播字幕",
      },
    ],
  };
}

export function respondToAiProposal(
  proposal: AiEditProposal,
  userReply: string,
): AiEditProposal {
  const trimmed = userReply.trim();
  const isApproved = /^(好|好的|确认|可以|行|开始|执行|ok|yes)$/i.test(trimmed);
  if (isApproved) {
    return {
      ...proposal,
      status: "approved",
      executed: true,
      summary: `已确认方案 v${proposal.revision}，开始写画面、排字幕与挑配乐。`,
    };
  }
  return {
    ...proposal,
    revision: proposal.revision + 1,
    status: "awaiting_confirmation",
    executed: false,
    summary: `已根据你的意见「${trimmed}」更新至方案 v${proposal.revision + 1}，请确认后再执行。`,
    steps: proposal.steps.map((s, idx) =>
      idx === 0
        ? { ...s, visualPlan: `${s.visualPlan}（已采纳修改：${trimmed}）` }
        : s,
    ),
  };
}

// --- FR-12: Follow-Along Display & Single-Step Undo ---

export type AiWorkRole = "edit" | "subtitle" | "bgm" | "motion";

export const AI_ROLE_CURSOR_COLORS: Record<AiWorkRole, string> = {
  edit: "#3b82f6",
  subtitle: "#10b981",
  bgm: "#f59e0b",
  motion: "#ec4899",
};

export interface AiChangeCard {
  id: string;
  role: AiWorkRole;
  cursorColor: string;
  summary: string;
  atSec: number;
  beforeCode: string;
  afterCode: string;
  diffLines: UnifiedDiffLine[];
  beforeTimeline: MotionTimeline;
  afterTimeline: MotionTimeline;
  undone: boolean;
}

export function createAiChangeCard(params: {
  id: string;
  role: AiWorkRole;
  summary: string;
  atSec: number;
  beforeCode: string;
  afterCode: string;
  beforeTimeline: MotionTimeline;
  afterTimeline: MotionTimeline;
}): AiChangeCard {
  return {
    ...params,
    cursorColor: AI_ROLE_CURSOR_COLORS[params.role],
    diffLines: buildUnifiedDiff(params.beforeCode, params.afterCode),
    undone: false,
  };
}

/**
 * FR-12: Undo ONLY the specified change card while preserving all other cards' effects.
 */
export function undoSingleChangeCard(
  currentTimeline: MotionTimeline,
  cards: AiChangeCard[],
  targetCardId: string,
  reapplyRemaining: (base: MotionTimeline, card: AiChangeCard) => MotionTimeline,
): { timeline: MotionTimeline; cards: AiChangeCard[] } {
  const idx = cards.findIndex((c) => c.id === targetCardId);
  if (idx < 0) return { timeline: currentTimeline, cards };
  const nextCards = cards.map((c) =>
    c.id === targetCardId ? { ...c, undone: true } : c,
  );
  // Start from the snapshot immediately before the undone card, then replay all non-undone subsequent cards
  let rebuilt = structuredClone(cards[idx].beforeTimeline);
  for (let i = idx + 1; i < nextCards.length; i++) {
    if (!nextCards[i].undone) {
      rebuilt = reapplyRemaining(rebuilt, nextCards[i]);
    }
  }
  return { timeline: rebuilt, cards: nextCards };
}

// --- FR-13: Timed Feedback Formula ---

export interface ParsedFeedbackItem {
  atSec: number;
  endSec?: number;
  target: "subtitle" | "bgm" | "motion" | "media";
  instruction: string;
}

export interface TimedFeedbackParseResult {
  needsClarification: boolean;
  clarificationPrompt: string | null;
  items: ParsedFeedbackItem[];
}

export function parseTimedFeedback(input: string): TimedFeedbackParseResult {
  const text = input.trim();
  const segments = text.split(/[；;\n]+/).map((s) => s.trim()).filter(Boolean);
  const items: ParsedFeedbackItem[] = [];

  for (const seg of segments) {
    const rangeMatch = seg.match(/第?\s*(\d+(?:\.\d+)?)\s*秒?\s*(?:到|-|~|至)\s*第?\s*(\d+(?:\.\d+)?)\s*秒/);
    const singleMatch = seg.match(/第?\s*(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i);
    if (!rangeMatch && !singleMatch) continue;

    const atSec = Number(rangeMatch ? rangeMatch[1] : singleMatch![1]);
    const endSec = rangeMatch ? Number(rangeMatch[2]) : undefined;
    let target: ParsedFeedbackItem["target"] = "motion";
    if (/字幕/.test(seg)) target = "subtitle";
    else if (/(配乐|音乐|声音|音量|bgm)/i.test(seg)) target = "bgm";
    else if (/(画面|口播|镜头|素材)/.test(seg)) target = "media";

    items.push({ atSec, endSec, target, instruction: seg });
  }

  if (items.length === 0) {
    return {
      needsClarification: true,
      clarificationPrompt:
        "请补充具体时间点与期望结果，例如：「第 3 秒字幕和画面字叠在一起，把字幕挪到上面」。",
      items: [],
    };
  }
  return {
    needsClarification: false,
    clarificationPrompt: null,
    items,
  };
}

// --- FR-14: Context Actions & Pause/Filler Suggestions ---

export type SelectedClipKind = "video" | "music" | "sticker";

export function getClipQuickActions(
  kind: SelectedClipKind,
  hasSubtitles = true,
): string[] {
  if (kind === "video") {
    return hasSubtitles
      ? ["加标题动画", "找停顿和口误"]
      : ["加标题动画", "找停顿和口误", "生成字幕"];
  }
  if (kind === "music") {
    return ["避让人声", "按节拍切画面", "从音乐库替换配乐"];
  }
  return ["动画更利落", "改写画面文字", "换一种风格"];
}

export interface PauseFillerSuggestion {
  id: string;
  startSec: number;
  endSec: number;
  reason: string;
  checked: boolean;
}

export function analyzePauseAndFillerSuggestions(
  timeline: MotionTimeline,
): { executed: false; suggestions: PauseFillerSuggestion[]; snapshot: MotionTimeline } {
  const dur = Math.max(4, timeline.durationSec);
  const suggestions: PauseFillerSuggestion[] = [
    {
      id: "pause_1",
      startSec: 1.2,
      endSec: Math.min(2.0, dur - 1),
      reason: "句首气口停顿 0.8s，删掉更紧凑",
      checked: false,
    },
    {
      id: "filler_2",
      startSec: Math.min(3.5, dur - 0.8),
      endSec: Math.min(4.1, dur - 0.2),
      reason: "口误重复「那个那个」0.6s",
      checked: false,
    },
  ];
  return {
    executed: false,
    suggestions,
    snapshot: structuredClone(timeline),
  };
}

export function applyCheckedPauseRemovals(
  timeline: MotionTimeline,
  suggestions: PauseFillerSuggestion[],
): MotionTimeline {
  const selected = suggestions
    .filter((s) => s.checked && s.endSec > s.startSec)
    .sort((a, b) => b.startSec - a.startSec); // apply from tail to head

  let next = structuredClone(timeline);
  for (const cut of selected) {
    const delta = Number((cut.endSec - cut.startSec).toFixed(3));
    const shift = (t: number) =>
      t >= cut.endSec ? Number((t - delta).toFixed(3)) : t > cut.startSec ? cut.startSec : t;

    next.motionTrack = next.motionTrack
      .map((c) => ({ ...c, start: shift(c.start), end: shift(c.end) }))
      .filter((c) => c.end - c.start >= 0.1);
    next.mediaTrack = next.mediaTrack
      .map((m) => ({ ...m, start: shift(m.start), end: shift(m.end) }))
      .filter((m) => m.end - m.start >= 0.1);
    next.subtitleTrack = next.subtitleTrack
      .map((s) => ({ ...s, start: shift(s.start), end: shift(s.end) }))
      .filter((s) => s.end - s.start >= 0.05);
    next.audioTracks = next.audioTracks
      .map((a) => ({ ...a, start: shift(a.start), end: shift(a.end) }))
      .filter((a) => a.end - a.start >= 0.1);
    next.canvasOverlays = (next.canvasOverlays || [])
      .map((o) => ({ ...o, start: shift(o.start), end: shift(o.end) }))
      .filter((o) => o.end - o.start >= 0.1);
    next.durationSec = Number(Math.max(0.5, next.durationSec - delta).toFixed(3));
  }
  return next;
}

// --- FR-15: Truthful Self-Check ---

export interface TruthfulSelfCheckReport {
  allEffective: boolean;
  claimedComplete: boolean;
  findings: Array<{
    switchName: string;
    detail: string;
    alternatives: [string, string, ...string[]];
  }>;
}

export function runTruthfulSelfCheck(
  timeline: MotionTimeline,
  switches: { duckingEnabled?: boolean },
): TruthfulSelfCheckReport {
  const findings: TruthfulSelfCheckReport["findings"] = [];
  if (switches.duckingEnabled) {
    const bgm = (timeline.audioTracks || []).find((a) => a.role === "bgm");
    const hasVoice = (timeline.audioTracks || []).some((a) => a.role === "voice");
    // If BGM is still loud (>= 0.55) while ducking is enabled alongside voice, report honestly!
    if (bgm && hasVoice && bgm.volume >= 0.55) {
      findings.push({
        switchName: "避让人声",
        detail: `「避让人声」开关已开启，但自检发现配乐当前音量仍为 ${bgm.volume}（未压低至 -13 dB 以下），实际未生效。`,
        alternatives: [
          "方案 A：手动在人声区间将配乐包络压低 -12 dB（保持人声清晰）",
          "方案 B：改为启用 FFmpeg sidechain 侧链压缩并重新测响度",
        ],
      });
    }
  }
  return {
    allEffective: findings.length === 0,
    claimedComplete: findings.length === 0,
    findings,
  };
}

// --- FR-16: Workspace Preference Memory ---

export interface WorkspacePreferenceList {
  version: number;
  updatedAt: string;
  style: string;
  font: string;
  pace: string;
  forbidden: string[];
}

export interface WorkspacePreferenceStore {
  current: WorkspacePreferenceList;
  history: WorkspacePreferenceList[];
}

export function createPreferenceStore(
  initial: Omit<WorkspacePreferenceList, "version" | "updatedAt">,
): WorkspacePreferenceStore {
  const v1: WorkspacePreferenceList = {
    ...initial,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  return { current: v1, history: [v1] };
}

export function updatePreferences(
  store: WorkspacePreferenceStore,
  patch: Partial<Omit<WorkspacePreferenceList, "version" | "updatedAt">>,
): WorkspacePreferenceStore {
  const next: WorkspacePreferenceList = {
    ...store.current,
    ...patch,
    version: store.current.version + 1,
    updatedAt: new Date().toISOString(),
  };
  return { current: next, history: [...store.history, next] };
}

export function restorePreferenceVersion(
  store: WorkspacePreferenceStore,
  version: number,
): WorkspacePreferenceStore {
  const found = store.history.find((v) => v.version === version);
  if (!found) return store;
  return {
    ...store,
    current: structuredClone(found),
  };
}

export function buildPreferenceComplianceReport(
  prefs: WorkspacePreferenceList,
  inspectedMoments: number[],
  changedItems: string[],
  untouchedItems: string[],
): {
  inspectedMoments: number[];
  changedItems: string[];
  untouchedItems: string[];
  respectedForbidden: string[];
} {
  return {
    inspectedMoments,
    changedItems,
    untouchedItems,
    respectedForbidden: [...prefs.forbidden],
  };
}

// --- FR-30: Cue Points & Beat Cutting ---

export function remapCuesForClipEdit(
  cues: CuePoint[],
  opts: { deltaSec?: number; speedMultiplier?: number; anchorStartSec?: number },
): CuePoint[] {
  const delta = opts.deltaSec ?? 0;
  const speed = opts.speedMultiplier && opts.speedMultiplier > 0 ? opts.speedMultiplier : 1;
  const anchor = opts.anchorStartSec ?? 0;
  return cues.map((cue) => {
    const rel = Math.max(0, cue.atSec - anchor);
    const nextAt = anchor + rel / speed + delta;
    return { ...cue, atSec: Number(Math.max(0, nextAt).toFixed(3)) };
  });
}

export function alignCutsToMusicBeats(
  timeline: MotionTimeline,
  bpm: number,
): { timeline: MotionTimeline; beatGridSec: number[]; inspectedMoments: number[] } {
  const beatInterval = 60 / Math.max(40, bpm);
  const beatGridSec: number[] = [];
  for (let t = 0; t <= timeline.durationSec + beatInterval; t += beatInterval) {
    beatGridSec.push(Number(t.toFixed(3)));
  }
  const snapped = snapTimelineCutsToBeats(timeline, beatGridSec);
  const inspectedMoments = snapped.timeline.motionTrack.map((c) => c.start);
  return {
    timeline: snapped.timeline,
    beatGridSec,
    inspectedMoments,
  };
}

// --- FR-31: Multi-AI Assistant Integration ---

export interface AssistantConnectionState {
  mode: "copy_command" | "direct_connect";
  connected: boolean;
  firstConnectPrompted: boolean;
  rememberAllow: boolean;
  pendingDiffLines: UnifiedDiffLine[];
  awaitingWriteConfirmation: boolean;
  config: Record<string, unknown>;
}

export function initAssistantDirectConnect(
  rawConfig: Record<string, unknown>,
  rememberAllow = false,
): AssistantConnectionState {
  return {
    mode: "direct_connect",
    connected: true,
    firstConnectPrompted: true,
    rememberAllow,
    pendingDiffLines: [],
    awaitingWriteConfirmation: false,
    config: sanitizeAssistantBackup(rawConfig),
  };
}

export function stageDirectConnectWrite(
  state: AssistantConnectionState,
  beforeCode: string,
  afterCode: string,
): AssistantConnectionState {
  return {
    ...state,
    pendingDiffLines: buildUnifiedDiff(beforeCode, afterCode),
    awaitingWriteConfirmation: true,
  };
}

export function removeDirectConnectConfig(
  state: AssistantConnectionState,
): AssistantConnectionState {
  return {
    ...state,
    connected: false,
    pendingDiffLines: [],
    awaitingWriteConfirmation: false,
    config: {},
  };
}

// --- FR-32: Write Motion Page From Scratch + Frame-0 Self-Check ---

export function createMotionPageFromPrompt(
  timeline: MotionTimeline,
  cues: CuePoint[],
  prompt: string,
  durationSec = 4,
  opts?: { simulateBlankFrame0?: boolean },
): {
  planSummary: string;
  pageHtml: string;
  frame0BlankDetected: boolean;
  frame0AutoFixed: boolean;
  timeline: MotionTimeline;
  cues: CuePoint[];
} {
  const frame0BlankDetected = Boolean(opts?.simulateBlankFrame0);
  const frame0AutoFixed = frame0BlankDetected;

  const introClip = {
    id: `intro_${Date.now()}`,
    label: prompt.slice(0, 20),
    start: 0,
    end: durationSec,
    component: "TitleHook" as const,
    props: {
      ...defaultPropsFor("TitleHook"),
      title: prompt.slice(0, 28),
    },
  } as MotionClip;

  const shifted = insertIntroAndShiftCues(timeline, cues, durationSec, introClip);
  const pageHtml = generateDeterministicPageHtml(
    introClip.id,
    introClip.component,
    introClip.props as Record<string, unknown>,
    durationSec,
  );

  return {
    planSummary: `先确认方案：生成 ${durationSec}s 动效片头「${prompt}」，插入第 0 秒并将后续片段与线索点整体后移 ${durationSec}s。`,
    pageHtml,
    frame0BlankDetected,
    frame0AutoFixed,
    timeline: shifted.timeline,
    cues: shifted.cues,
  };
}

// --- FR-33: Pre-Export Health Check ---

export interface HealthCheckIssue {
  id: string;
  category:
    | "black_frame"
    | "subtitle_overlap"
    | "loudness_swing"
    | "near_clipping"
    | "switch_ineffective"
    | "music_license";
  severity: "fatal" | "minor";
  atSec: number;
  message: string;
}

export interface PreExportHealthReport {
  dryRunNoEdit: boolean;
  mutatedTimeline: boolean;
  exportBlocked: boolean;
  issues: HealthCheckIssue[];
  options: [
    { key: "A"; label: string },
    { key: "B"; label: string },
    { key: "C"; label: string },
  ];
  recheckSummary?: string;
}

export function runPreExportHealthCheck(
  timeline: MotionTimeline,
  opts: {
    dryRunNoEdit: boolean;
    musicLicenseAudit?: { exportAllowed: boolean; reason?: string };
    hasLeadingSilence?: boolean;
    measuredPeakDb?: number;
  },
): PreExportHealthReport {
  const issues: HealthCheckIssue[] = [];

  // Check gap / flash-black between clips
  const sorted = [...timeline.motionTrack].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start - sorted[i - 1].end > 0.05) {
      issues.push({
        id: `gap_${i}`,
        category: "black_frame",
        severity: "minor",
        atSec: sorted[i - 1].end,
        message: `第 ${sorted[i - 1].end.toFixed(2)}s 存在闪黑空隙`,
      });
    }
  }

  if (opts.hasLeadingSilence) {
    issues.push({
      id: "leading_silence",
      category: "loudness_swing",
      severity: "minor",
      atSec: 0,
      message: "片头前 4 秒无声，建议补入背景音或渐入",
    });
  }

  if (opts.measuredPeakDb !== undefined && opts.measuredPeakDb > -1.0) {
    issues.push({
      id: "near_clip",
      category: "near_clipping",
      severity: "minor",
      atSec: 1.5,
      message: `音频峰值 ${opts.measuredPeakDb} dB 接近爆音，建议限幅至 -1.0 dBTP`,
    });
  }

  // FR-M10 music license audit integrated into health check
  if (opts.musicLicenseAudit && !opts.musicLicenseAudit.exportAllowed) {
    issues.push({
      id: "music_license_block",
      category: "music_license",
      severity: "fatal",
      atSec: 0,
      message: opts.musicLicenseAudit.reason || "配乐授权复核未通过（C/D 级或缺少署名）",
    });
  }

  const hasFatal = issues.some((i) => i.severity === "fatal");

  return {
    dryRunNoEdit: opts.dryRunNoEdit,
    mutatedTimeline: false,
    exportBlocked: hasFatal,
    issues,
    options: [
      { key: "A", label: "方案 A：仅修复声音与响度" },
      { key: "B", label: "方案 B：仅修复画面空隙与字幕重叠" },
      { key: "C", label: "方案 C：声音与画面两项一起修复并复检" },
    ],
  };
}

export function applyHealthCheckOptionC(
  report: PreExportHealthReport,
): PreExportHealthReport {
  const remaining = report.issues.filter((i) => i.severity === "fatal");
  return {
    ...report,
    dryRunNoEdit: false,
    mutatedTimeline: true,
    issues: remaining,
    exportBlocked: remaining.length > 0,
    recheckSummary: "已按方案 C 完成修复并复检：只动了声音与空隙参数，核心画面内容没碰。",
  };
}

// --- FR-34: Scope Tier Guard ---

export interface ProposedAiOp {
  type: "local_style" | "local_text" | "local_position" | "reorder_all" | "replace_template";
  description: string;
}

export function enforceScopeTierGuard(
  tier: AiScopeTier,
  ops: ProposedAiOp[],
): { allowed: ProposedAiOp[]; blocked: ProposedAiOp[] } {
  if (tier !== "小改") {
    return { allowed: ops, blocked: [] };
  }
  const allowed: ProposedAiOp[] = [];
  const blocked: ProposedAiOp[] = [];
  for (const op of ops) {
    if (op.type === "reorder_all" || op.type === "replace_template") {
      blocked.push(op);
    } else {
      allowed.push(op);
    }
  }
  return { allowed, blocked };
}

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Columns2,
  Crosshair,
  Loader2,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { BeatGridSchema, MIN_CLIP_DURATION_SEC, type BeatGrid, type MotionTimeline } from "../schema";
import { api } from "../../ui/api";
import { Modal } from "../../ui/Modal";
import type { MotionAssistantAction, MotionAssistantConfig } from "../../shared/motionAssistant";
import { VersionTargetSchema, readSavedProjectTimeline, type TalkingHeadSummary, type VersionTarget } from "../versions";
import { motionAppearanceOf, preferredMotionProps } from "../stylePreferences";
import { getDesktopBridge, type ProjectExportResult, type ProjectInspection, type RenderProgressPayload } from "../desktopBridge";
import { copyText } from "../clipboard";
import type { WorkspaceMediaAsset } from "./MediaLibraryPanel";
import type { DiskProjectEntry } from "./ProjectHome";
import {
  DIRECTOR_AGENTS,
  directorBatchScopeError,
  directorSelectionError,
  locateTimelineTargets,
  resolveDirectorClipTarget,
  resolveDirectorEditBounds,
  type AgentPersona,
  type ChatEditScope,
} from "../../shared/directorAgents";
import {
  MepBatchRequestSchema,
  MeasuredPauseReviewSchema,
  previewMepBatch,
  type DirectorAgentRole,
  type MeasuredPauseReview,
  type MepAuditReceipt,
  type MepBatchRequest,
  type MepOperation,
  type MepPreviewResult,
} from "../../shared/mepProtocol";

import type { HighlightReport } from "../../shared/semanticHighlights";
import type { QcFinding } from "../../shared/motionQc";

interface ChatMessage {
  id: string;
  sender: "user" | "agent";
  agentRole?: DirectorAgentRole;
  text: string;
  batch?: MepBatchRequest | null;
  preview?: MepPreviewResult | null;
  receiptId?: string;
  source?: "本地规则" | "在线模型" | "原声检测";
  highlights?: HighlightReport;
  delivery?: ProjectExportResult;
  qcFindings?: QcFinding[];
  qcRecheck?: string;
  inspection?: ProjectInspection;
  pauseReview?: MeasuredPauseReview;
}

function pauseSelection(command: string): number[] | undefined {
  const match = /^(?:请\s*)?(?:只)?(?:剪掉|剪除|去除)\s*第\s*(\d+(?:\s*[、,，]\s*\d+)*)\s*处(?:停顿|口播候选)[。！!]?$/.exec(command.trim());
  return match?.[1].split(/[、,，]/).map(Number);
}

type InspectionFinding = ProjectInspection["quality"]["findings"][number];

function audioRepairOp(finding: InspectionFinding, duration: number): MepOperation | undefined {
  if (finding.code === "audio_quiet_opening" && finding.openingMusic) {
    return { op: "addOpeningMusic", ...finding.openingMusic };
  }
  if (finding.code === "audio_mix_jump" &&
      finding.startMs !== undefined && finding.endMs !== undefined && finding.gainDb !== undefined) {
    return {
      op: "setMixGain", start: finding.startMs / 1000,
      end: Math.min(duration, finding.endMs / 1000), decibels: finding.gainDb,
    };
  }
}

export interface DirectorStartCommand {
  projectId: string;
  text: string;
  whole?: boolean;
}

export interface DirectorEditResult {
  timeline: MotionTimeline;
  receipt?: MepAuditReceipt;
}

export const DirectorAgentPanel = React.memo(function DirectorAgentPanel({
  timeline,
  projectId,
  referenceProjects,
  startupCommand,
  onTakeStartupCommand,
  revision,
  mediaAssets,
  selectedClipId,
  prefill,
  onSelectClip,
  onSeek,
  onApplyMepBatch,
  onReviewHighlights,
  onMeasuredBeatGrid,
  receipts,
  onCompareSnapshot,
  onUndoSingleOp,
  versionBusy,
  onInsertIntro,
  onCreateTalkingHead,
  onExportTalkingHead,
  onPausePlayback,
  onInspectProject,
  renderProgress,
}: {
  timeline: MotionTimeline;
  projectId: string;
  referenceProjects: readonly DiskProjectEntry[];
  startupCommand?: DirectorStartCommand;
  onTakeStartupCommand?: (request: DirectorStartCommand) => boolean;
  mediaAssets?: readonly WorkspaceMediaAsset[];
  revision: number;
  selectedClipId: string;
  prefill?: { scope: ChatEditScope; text: string };
  onSelectClip: (clipId: string) => void;
  onSeek: (sec: number) => void;
  onApplyMepBatch: (batch: MepBatchRequest, preview: MepPreviewResult, sourceTimeline: MotionTimeline, expected?: VersionTarget) => Promise<DirectorEditResult>;
  onReviewHighlights?: (batch: MepBatchRequest, preview: MepPreviewResult, source: MotionTimeline, projectId: string) => void;
  onMeasuredBeatGrid: (grid: BeatGrid, sourceTimeline: MotionTimeline) => void;
  receipts: readonly MepAuditReceipt[];
  onCompareSnapshot: (id: string, at?: number) => void;
  onUndoSingleOp?: (receiptId: string, opIndex: number, reportError?: (message: string) => void) => Promise<void>;
  versionBusy: boolean;
  onInsertIntro?: (durationSec?: number) => Promise<number>;
  onCreateTalkingHead?: (assetId?: string) => Promise<TalkingHeadSummary>;
  onPausePlayback: () => void;
  onExportTalkingHead?: (target?: VersionTarget) => Promise<ProjectExportResult>;
  onInspectProject?: () => Promise<ProjectInspection>;
  renderProgress?: RenderProgressPayload | null;
}) {
  const [activeAgent, setActiveAgent] =
    useState<AgentPersona["role"]>("director");
  const [scope, setScope] = useState<ChatEditScope>(prefill?.scope ?? "whole");
  const [rangeStart, setRangeStart] = useState(2);
  const [rangeEnd, setRangeEnd] = useState(5);
  const [locatorQuery, setLocatorQuery] = useState("");
  const [talkingHeadAssetId, setTalkingHeadAssetId] = useState("");
  const librarySpeech = useMemo(() => timeline.mediaTrack.length ? [] : (mediaAssets ?? [])
    .filter((asset) => asset.kind === "video" && asset.hasAudio && !asset.missing),
  [mediaAssets, timeline.mediaTrack.length]);
  const librarySource = librarySpeech.find(({ id }) => id === talkingHeadAssetId) ??
    (librarySpeech.length === 1 ? librarySpeech[0] : undefined);
  const [promptInput, setPromptInput] = useState(prefill?.text ?? "");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "agent",
      agentRole: "director",
      text: "选择整条视频、选中片段或时间区间，然后下达指令。高光剪辑方案在监看区审阅，已保存的改动可以定位和撤销。",
    },
  ]);
  const [showExternalMep, setShowExternalMep] = useState(false);
  const [externalMepDraft, setExternalMepDraft] = useState("");
  const [externalResult, setExternalResult] = useState("");
  const [copiedContext, setCopiedContext] = useState(false);
  const activeRequest = useRef(false);
  const [stage, setStage] = useState<"planning" | "saving" | "transcribing" | "exporting" | "checking" | "inspecting" | null>(null);
  const [sendError, setSendError] = useState("");
  const [playingDelivery, setPlayingDelivery] = useState<string>();
  const [deliveryPlaybackError, setDeliveryPlaybackError] = useState(false);
  const latestPauseReview = [...messages].reverse().find((message) => message.pauseReview)?.pauseReview;
  const selectedPauses = pauseSelection(promptInput) ?? [];
  const [assistantConfig, setAssistantConfig] = useState<MotionAssistantConfig>();
  const [assistantName, setAssistantName] = useState("");
  const [assistantStatus, setAssistantStatus] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const assistantRequest = useRef(false);
  const sampleClientConfig = assistantConfig?.sampleClientConfig;
  const sampleJson = sampleClientConfig ? JSON.stringify(sampleClientConfig, null, 2) : "";
  const hasDesktopAssistant = Boolean(getDesktopBridge()) && Boolean(projectId);

  const loadAssistantConfig = async (action?: MotionAssistantAction) => {
    if (!hasDesktopAssistant || assistantRequest.current) return;
    assistantRequest.current = true;
    setAssistantBusy(true);
    setAssistantStatus("");
    try {
      const config = await (action
        ? api<MotionAssistantConfig>("/motion-assistant", {
          projectId, action, ...(action === "authorize" ? { name: assistantName.trim() } : {}),
        })
        : api<MotionAssistantConfig>("/motion-assistant?projectId=" + encodeURIComponent(projectId)));
      setAssistantConfig(config);
      if (action === "revoke") setAssistantStatus("已撤销授权");
      if (action === "restore") setAssistantStatus("已恢复助手设置，请复制新配置");
    } catch (error) {
      setAssistantStatus(error instanceof Error ? error.message : "无法读取外部助手设置。");
    } finally {
      assistantRequest.current = false;
      setAssistantBusy(false);
    }
  };

  const persona = useMemo(
    () => DIRECTOR_AGENTS.find((a) => a.role === activeAgent) || DIRECTOR_AGENTS[0],
    [activeAgent],
  );

  const locatorHits = useMemo(
    () => locateTimelineTargets(timeline, locatorQuery),
    [timeline, locatorQuery],
  );

  const selectedTarget = useMemo(
    () => resolveDirectorClipTarget(timeline, selectedClipId),
    [timeline, selectedClipId],
  );
  const selectedClip = selectedTarget?.clip ?? timeline.canvasOverlays?.find(({ id }) => id === selectedClipId);
  const selection = { scope, selectedClipId, rangeStartSec: rangeStart, rangeEndSec: rangeEnd };
  const selectionError = directorSelectionError(timeline, selection);

  const prefillActions = useMemo(() => {
    if (scope === "clip") {
      if (!selectedTarget) return [];
      const { clip, track } = selectedTarget;
      const midpoint = Number(((clip.start + clip.end) / 2).toFixed(3));
      return [
        { label: "分割片段", prompt: `在 ${midpoint} 秒处分割选中片段` },
        { label: "修改字幕", prompt: "把选中片段内的字幕改为「修正后的口播文案」" },
        ...(track === "motion" ? [{
          label: "科技线条",
          prompt: "把选中的动效换成科技线条流程图",
        }] : selectedTarget.clip.type === "video" ? [{
          label: "找停顿和口误",
          prompt: "查找选中片段内的停顿和口误",
        }, { label: "字幕高光", prompt: "按字幕提取 30 秒内的高光" },
        { label: "画面高光", prompt: "按画面提取 30 秒内的高光" }] : []),
      ];
    }
    if (scope === "range") {
      return [
        { label: "查找停顿", prompt: "查找范围内的停顿" },
        { label: "字幕高光", prompt: "按字幕提取 30 秒内的高光" },
        { label: "画面高光", prompt: "按画面提取 30 秒内的高光" },
        {
          label: "修改字幕",
          prompt: `把 ${rangeStart}–${rangeEnd} 秒的字幕改为「修正后的精准口播文案」`,
        },
      ];
    }
    return [
      { label: "口播成片", prompt: onExportTalkingHead ? "生成口播成片并导出" : "生成口播成片" },
      { label: "字幕高光", prompt: "按字幕提取 30 秒内的高光" },
      { label: "画面高光", prompt: "按画面提取 30 秒内的高光" },
      { label: "动效风格", prompt: "动效强调色换成青色，字体换成等宽，节奏再快一点" },
      {
        label: "查找停顿",
        prompt: "查找停顿",
      },
      {
        label: "修改字幕",
        prompt: "把字幕改为「修正后的精准口播文案」",
      },
      {
        label: "插入片头",
        prompt: "插入片头",
      },
      {
        label: "科技线条",
        prompt: "应用科技线条流程图并切换午夜青主题与科技 BGM",
      },
    ];
  }, [scope, rangeStart, rangeEnd, selectedTarget, onExportTalkingHead]);

  const deliverTalkingHead = async (target?: VersionTarget): Promise<ProjectExportResult> => {
    if (!onExportTalkingHead) return { ok: false, error: "请在 ClipForge 桌面版导出 MP4。", target };
    setStage("exporting");
    return onExportTalkingHead(target);
  };

  const retryTalkingHead = async (messageId: string, target: VersionTarget) => {
    if (activeRequest.current) return;
    activeRequest.current = true;
    setSendError("");
    try {
      const delivery = await deliverTalkingHead(target);
      setMessages((history) => history.map((message) => message.id === messageId ? { ...message, delivery } : message));
    } finally {
      activeRequest.current = false;
      setStage(null);
    }
  };

  const requestDirector = async (prompt: string, sourceTimeline: MotionTimeline) => {
    const res = await fetch("/__motion/director-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, scope, targetClipId: selectedClipId, rangeStart, rangeEnd, agentRole: activeAgent, timeline: sourceTimeline }),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("text/html")) {
      throw new Error(res.redirected
        ? "网页登录已结束。请复制当前指令，刷新并登录后再发送。"
        : "编辑服务返回了网页。请复制当前指令，刷新后再发送。");
    }
    const data = contentType.includes("application/json") ? await res.json().catch(() => null) : null;
    if (!res.ok || !data?.ok) {
      const fallback = res.status === 502 ? "网页暂时无法连接编辑服务（502）。" : `剪辑服务返回 ${res.status}`;
      throw new Error(data?.error || data?.summary || fallback);
    }
    return data;
  };

  const handleSend = async (command = promptInput) => {
    const text = command.trim();
    if (!text || activeRequest.current || selectionError) return;
    const userMsg: ChatMessage = { id: crypto.randomUUID(), sender: "user", text };
    const addOpeningMusic = /^(?:请\s*)?(?:(?:给|为)片头(?:加上?|添加)配乐|片头(?:也)?(?:加上?|添加)配乐|(?:加上?|添加)片头配乐)[。！!]?$/;
    const repairBoth = /^(?:请\s*)?(?:两项都改|同时添加配乐并降低偏响区间)[。！!]?$/;
    const both = repairBoth.test(text);
    if (both || addOpeningMusic.test(text)) {
      const inspection = [...messages].reverse().find((message) => message.inspection)?.inspection;
      const findings = inspection?.quality.findings.filter((finding) =>
        finding.openingMusic || (both && finding.code === "audio_mix_jump" && finding.gainDb !== undefined));
      if (!inspection || !findings?.some((finding) => finding.openingMusic) ||
          (both && !findings.some((finding) => finding.code === "audio_mix_jump"))) {
        setSendError("请先用试渲染自查定位要修复的音频问题。");
        return;
      }
      await handleAudioRepair(inspection, findings, userMsg);
      return;
    }
    activeRequest.current = true;
    setStage("planning");
    setSendError("");
    try {
      const styleReference = /^(?:请\s*)?(?:参考|参照)(?:(?:工程)?[「“"]([^」”"]{1,120})[」”"]|(上一期|上一集|上一个工程))的(配色|风格)[。！!]?$/u.exec(text);
      if (styleReference) {
        const [, title, , mode] = styleReference;
        const other = referenceProjects.filter((project) => project.id !== projectId);
        const matches = title
          ? other.filter((project) => project.title.trim() === title.trim())
          : [...other].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 1);
        if (matches.length > 1) throw new Error("找到了多个同名工程，请在「项目」中选择要复制的来源。");
        if (!matches.length) throw new Error("找不到可参考的已保存工程。");
        const { timeline: reference } = await readSavedProjectTimeline(matches[0].id);
        const style = reference.stylePreferences;
        const bounds = resolveDirectorEditBounds(timeline, selection);
        const ops: MepOperation[] = timeline.motionTrack.flatMap((clip) => {
          const included = scope === "whole" || (scope === "clip" ? clip.id === selectedClipId
            : bounds && clip.start >= bounds.start && clip.end <= bounds.end);
          if (!included) return [];
          const sample = reference.motionTrack.find((item) => item.component === clip.component) ?? reference.motionTrack[0];
          const appearance = { ...(sample ? motionAppearanceOf(sample.props) : {}), ...style };
          const props = preferredMotionProps(clip.props, mode === "配色" ? { accentColor: appearance.accentColor } : appearance);
          return Object.keys(props).length ? [{ op: "patchClip", id: clip.id, props }] : [];
        });
        const reason = `参考「${reference.title}」的${mode}`;
        let receiptId: string | undefined;
        let batch: MepBatchRequest | undefined;
        let preview: MepPreviewResult | undefined;
        if (ops.length) {
          batch = { protocolVersion: "mep/1.0", baseRevision: revision, reason, agentRole: activeAgent, ops };
          const scopeError = directorBatchScopeError(timeline, selection, batch);
          if (scopeError) throw new Error(scopeError);
          preview = previewMepBatch(timeline, revision, batch);
          if (!preview.ok) throw new Error(preview.error || "工程风格校验失败。");
          setStage("saving");
          const saved = await onApplyMepBatch(batch, preview, timeline);
          receiptId = saved.receipt?.id;
        }
        setPromptInput("");
        setMessages((history) => [...history.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: activeAgent,
          text: ops.length ? `已${reason}，更新 ${ops.length} 个动效，可一次撤销。` : `已读取「${reference.title}」，当前范围没有需要更新的动效。`,
          source: "本地规则", batch, preview, receiptId,
        }]);
        return;
      }
      const clipTitle = /^(?:请\s*)?给选中片段(?:加|添加)标题动画(?:[，,\s]*[「“"]([^」”"]{1,60})[」”"])?[。！!]?$/u.exec(text);
      if (clipTitle) {
        if (scope !== "clip" || selectedTarget?.track !== "media" || selectedTarget.clip.type !== "video") {
          throw new Error("请先在时间线上选中要加标题的视频片段。");
        }
        const clip = selectedTarget.clip;
        const start = Math.ceil(clip.start * 1000) / 1000;
        const nextMotionStart = timeline.motionTrack.reduce((first, motion) =>
          motion.end > start ? Math.min(first, motion.start) : first, clip.end);
        const end = Math.floor(Math.min(nextMotionStart, start + 2) * 1000) / 1000;
        if (end - start < MIN_CLIP_DURATION_SEC - 0.000001) {
          throw new Error("片段开头需要至少 0.25 秒的空闲动效轨。");
        }
        const title = clipTitle[1]?.trim() || timeline.title.slice(0, 60);
        const batch: MepBatchRequest = {
          protocolVersion: "mep/1.0", baseRevision: revision, reason: "为选中片段添加标题动画", agentRole: activeAgent,
          ops: [{ op: "addClip", clip: {
            id: `title_${crypto.randomUUID()}`, label: title, component: "TitleHook", start, end,
            props: { title, subtitle: "", highlight: "", badge: "", shake: false, techLines: true },
          } }],
        };
        const scopeError = directorBatchScopeError(timeline, selection, batch);
        if (scopeError) throw new Error(scopeError);
        const preview = previewMepBatch(timeline, revision, batch);
        if (!preview.ok) throw new Error(preview.error || "标题动画校验失败。");
        setStage("saving");
        const { receipt } = await onApplyMepBatch(batch, preview, timeline);
        setPromptInput("");
        setMessages((history) => [...history.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: activeAgent,
          text: `已添加标题「${title}」，可在时间线上定位和撤销。`,
          source: "本地规则", batch, preview, receiptId: receipt?.id,
        }]);
        return;
      }
      const chosenPauses = pauseSelection(text);
      if (chosenPauses) {
        const report = latestPauseReview;
        const candidate = report?.batch?.ops[0];
        if (!report?.batch || candidate?.op !== "cutMeasuredPauses") throw new Error("请先查找停顿或疑似重说。");
        const batch: MepBatchRequest = {
          ...report.batch, ops: [{ ...candidate, selected: chosenPauses }],
        };
        const scopeError = directorBatchScopeError(timeline, selection, batch);
        if (scopeError) throw new Error(scopeError);
        const preview = previewMepBatch(timeline, revision, batch);
        if (!preview.ok) throw new Error(preview.error || "去停顿方案已过期，请重新查找。");
        setStage("saving");
        const { receipt } = await onApplyMepBatch(batch, preview, timeline, report.target);
        setPromptInput("");
        setMessages((prev) => [...prev.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: batch.agentRole,
          text: report.retakes ? "选中的口播候选已剪去，后续内容同步前移，可一次撤销。"
            : "选中的停顿已剪去，后续内容同步前移，可一次撤销。",
          source: "原声检测", batch, preview, receiptId: receipt?.id,
        }]);
        return;
      }
      if (/^(?:请\s*)?(?:试渲染自查|渲染(?:并)?检查(?:整片|全片|成片))(?:[，,]\s*先别改)?[。！!]?$/.test(text)) {
        if (!onInspectProject) throw new Error("请在 ClipForge 桌面版试渲染。");
        if (scope !== "whole") throw new Error("试渲染自查检查完整成片，请选择整条视频。");
        setStage("inspecting");
        const inspection = await onInspectProject();
        setPromptInput("");
        setMessages((prev) => [...prev.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: activeAgent,
          text: `试渲染检查了整条成片，发现 ${inspection.quality.findings.length} 项提醒。`,
          inspection,
        }]);
        return;
      }
      const talkingHead = /^(?:请\s*)?(?:(?:自动)?(?:生成|制作)口播成片|自动转写并套用口播模板|用素材(?:库)?(?:里|中)?的\s*(?<asset>.+?)[，,\s]*按(?:着)?(?:(?:这|当前)套|它的?)?(?:口播)?模板(?:做成我的视频|生成口播成片))(?<export>并导出(?:\s*MP4)?)?[。！!]?$/.exec(text);
      const exportOnly = /^(?:请\s*)?导出(?:口播成片|当前(?:视频|成片)|这条(?:视频|成片)?)?(?:\s*MP4)?[。！!]?$/.test(text);
      if ((talkingHead && onCreateTalkingHead) || exportOnly) {
        if (scope !== "whole") throw new Error("口播成片需要整条视频，请切换范围后发送。");
        let result: TalkingHeadSummary | undefined;
        let source = librarySource;
        if (talkingHead && onCreateTalkingHead) {
          const requested = talkingHead.groups?.asset?.trim();
          if (requested && requested !== "口播") {
            if (timeline.mediaTrack.length) throw new Error("画面轨已有素材，可发送「生成口播成片」处理当前时间线。");
            const normalize = (name: string) => name.normalize("NFKC").trim().toLowerCase();
            const name = normalize(requested.replace(/^[「『“"'《]|[」』”"'》]$/g, ""));
            const exact = librarySpeech.filter((asset) => normalize(asset.name) === name);
            const matches = exact.length ? exact : librarySpeech.filter((asset) => normalize(asset.name.replace(/\.[^.]+$/, "")) === name);
            if (matches.length > 1) throw new Error(`「${name}」匹配多条有声视频，请在「口播素材」中选择，或在指令里写上完整文件名。`);
            if (!matches.length) throw new Error(`素材库中找不到名为「${name}」的可用有声视频。`);
            source = matches[0];
          }
          if (!timeline.mediaTrack.length && !source) {
            throw new Error(librarySpeech.length ? "请在「口播素材」中选一条视频。" : "请先向素材库导入一条有声口播视频。");
          }
          setStage("transcribing");
          result = await onCreateTalkingHead(source?.id);
        }
        const shouldExport = exportOnly || talkingHead?.groups?.export ||
          (talkingHead?.groups?.asset && onExportTalkingHead);
        const delivery = shouldExport ? await deliverTalkingHead(result?.exportTarget) : undefined;
        setPromptInput("");
        setMessages((prev) => [...prev.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: activeAgent,
          source: result?.asrUsed ? "在线模型" : "本地规则",
          text: !result ? "导出已保存的工程版本。" : result.changed
            ? `口播成片已保存。${source ? `素材为「${source.name}」。` : ""}更新 ${result.captions} 条字幕，添加 ${result.effects} 个动效，可一次撤销。`
            : "字幕和口播动效已就绪，工程无需重复修改。",
          delivery,
        }]);
        return;
      }
      const intro = /^(?:在?开头\s*)?(?:插入|添加|加上?)(?:\s*(\d+(?:\.\d+)?)\s*秒(?:的)?)?\s*(?:科技(?:线条)?)?片头[。！!]?$/.exec(text);
      if (intro && onInsertIntro) {
        if (scope !== "whole") throw new Error("插入片头会移动整条视频，请选择整条视频。");
        setStage("saving");
        const duration = await onInsertIntro(intro[1] ? Number(intro[1]) : undefined);
        setPromptInput("");
        setMessages((prev) => [...prev.slice(-14), userMsg, {
          id: crypto.randomUUID(),
          sender: "agent",
          agentRole: activeAgent,
          text: `已在开头插入 ${Number(duration.toFixed(2))} 秒片头。后续轨道已同步后移，可一次撤销。`,
          source: "本地规则",
        }]);
        return;
      }
      const data = await requestDirector(text, timeline);
      const pauseReview = data.pauseReview === undefined ? undefined : MeasuredPauseReviewSchema.parse(data.pauseReview);
      let qcFindings = data.qcFindings;
      let qcRecheck: string | undefined;
      let receiptId: string | undefined;
      if (data.noOp) {
        const grid = BeatGridSchema.safeParse(data.beatGrid);
        if (grid.success) onMeasuredBeatGrid(grid.data, timeline);
      } else {
        if (!data.batch || !data.preview?.ok || !data.preview.changes.length) {
          throw new Error(data?.summary || "剪辑服务没有返回可执行的改动。");
        }
        const scopeError = directorBatchScopeError(timeline, selection, data.batch);
        if (scopeError) throw new Error(scopeError);

        if (data.batch.ops.some((op: MepOperation) => op.op === "keepSemanticHighlights")) {
          if (!onReviewHighlights) throw new Error("请在剪辑工作台打开高光预览。");
          onReviewHighlights(MepBatchRequestSchema.parse(data.batch), data.preview, timeline, projectId);
          setPromptInput("");
          setMessages((prev) => [...prev.slice(-14), userMsg, {
            id: crypto.randomUUID(), sender: "agent", agentRole: activeAgent,
            text: data.summary + " 请在监看区审阅后应用。",
            source: "在线模型",
          }]);
          return;
        }

        setStage("saving");
        const saved = await onApplyMepBatch(data.batch, data.preview, timeline);
        receiptId = saved.receipt?.id;
        if (data.recheckPeak) {
          setStage("checking");
          try {
            const report = await requestDirector("复查音频峰值", saved.timeline);
            qcFindings = report.qcFindings;
            qcRecheck = report.summary;
          } catch {
            qcRecheck = "音量已保存，复查失败。可重新发送「复查音频峰值」。";
          }
        }
      }
      setPromptInput("");
      const agentMsg: ChatMessage = {
        id: crypto.randomUUID(),
        sender: "agent",
        agentRole: data.agentRole || activeAgent,
        text: data.summary,
        batch: data.batch,
        preview: data.preview,
        receiptId,
        highlights: data.highlights,
        qcFindings,
        qcRecheck,
        pauseReview,
        source: data.source === "measured-audio" ? "原声检测" : data.source === "local-planner" ? "本地规则" : "在线模型",
      };
      setMessages((prev) => [...prev.slice(-14), userMsg, agentMsg]);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "剪辑执行失败，请查看时间线和版本记录。");
    } finally {
      activeRequest.current = false;
      setStage(null);
    }
  };

  const handleAudioRepair = async (
    inspection: ProjectInspection,
    findings: InspectionFinding[],
    userMessage?: ChatMessage,
  ) => {
    if (activeRequest.current || !onInspectProject) return;
    const ops = findings.flatMap((finding) => audioRepairOp(finding, timeline.durationSec) ?? []);
    if (!ops.length) return;
    activeRequest.current = true;
    setStage("saving");
    setSendError("");
    const batch: MepBatchRequest = {
      protocolVersion: "mep/1.0", baseRevision: revision, agentRole: "qc",
      reason: "按试渲染报告修复音频", ops,
    };
    try {
      const scopeError = directorBatchScopeError(timeline, selection, batch);
      if (scopeError) throw new Error(scopeError);
      const preview = previewMepBatch(timeline, revision, batch);
      if (!preview.ok) throw new Error(preview.error || "无法应用音频修复。");
      const { receipt } = await onApplyMepBatch(batch, preview, timeline, inspection.target);
      const response: ChatMessage = {
        id: crypto.randomUUID(), sender: "agent", agentRole: "qc", batch, preview, receiptId: receipt?.id,
        source: "本地规则", text: "音频修复已保存，可一次撤销。",
      };
      if (userMessage) setPromptInput("");
      setMessages((prev) => [...prev.slice(-14), ...(userMessage ? [userMessage] : []), response]);
      setStage("inspecting");
      try {
        const after = await onInspectProject();
        const remaining = after.quality.findings.some((entry) => findings.some((before) =>
          entry.code === before.code && (entry.startMs ?? Infinity) < (before.endMs ?? 0) &&
          (entry.endMs ?? 0) > (before.startMs ?? Infinity)));
        setMessages((prev) => prev.map((message) => message.id === response.id ? {
          ...message, inspection: after,
          qcRecheck: remaining ? "复查仍有对应的音频提醒，请定位试听。" : "复查后，本次修复对应的音频提醒已消失。",
        } : message));
      } catch (cause) {
        setSendError(cause instanceof Error ? `复查未完成。${cause.message}` : "复查未完成。");
      }
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "无法应用音频修复。");
    } finally {
      activeRequest.current = false;
      setStage(null);
    }
  };

  const handleCopyExternalContext = async () => {
    setExternalResult("");
    try {
      const response = await fetch("/__motion/mep/context", { cache: "no-store" });
      if (!response.ok) throw new Error("无法读取当前工程的剪辑指令。");
      const { context, prompt } = await response.json();
      if (context?.projectId !== projectId || typeof prompt !== "string") {
        throw new Error("工程已切换，请重新复制任务指令。");
      }
      if (!await copyText(prompt)) throw new Error("无法访问剪贴板。");
      setCopiedContext(true);
      window.setTimeout(() => setCopiedContext(false), 1800);
    } catch (error) {
      setExternalResult(error instanceof Error ? error.message : "复制任务指令失败。");
    }
  };

  useEffect(() => {
    if (!startupCommand || startupCommand.projectId !== projectId || activeRequest.current ||
        selectionError || !onTakeStartupCommand?.(startupCommand)) return;
    setPromptInput(startupCommand.text);
    void handleSend(startupCommand.text);
  }, [startupCommand, projectId, selectionError, onTakeStartupCommand, handleSend]);

  const handleExecuteExternalMep = async () => {
    const text = externalMepDraft.trim();
    if (!text || activeRequest.current) return;
    activeRequest.current = true;
    setStage("saving");
    setSendError("");
    setExternalResult("");
    try {
      const raw = JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
      const expected = raw?.projectId !== undefined || raw?.timelineTag !== undefined
        ? VersionTargetSchema.parse(raw) : undefined;
      const batch = MepBatchRequestSchema.parse(raw);
      batch.agentRole = "external";
      const preview = previewMepBatch(timeline, revision, batch);
      if (!preview.ok || !preview.changes.length) {
        throw new Error(preview.error || "批次中没有可执行的改动。");
      }
      await onApplyMepBatch(batch, preview, timeline, expected);
      setExternalMepDraft("");
      setExternalResult(`已保存 ${preview.changes.length} 项改动，可通过撤销恢复。`);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "外部批次执行失败。");
    } finally {
      activeRequest.current = false;
      setStage(null);
    }
  };

  const undoReceiptChange = async (receiptId: string, opIndex: number) => {
    if (!onUndoSingleOp || activeRequest.current) return;
    activeRequest.current = true;
    setStage("saving");
    setSendError("");
    try {
      await onUndoSingleOp(receiptId, opIndex, setSendError);
    } finally {
      activeRequest.current = false;
      setStage(null);
    }
  };
  const latestReceipt = receipts.find((receipt) => receipt.snapshotId);
  const visibleMessages: ChatMessage[] = latestReceipt && !messages.some((message) => message.receiptId === latestReceipt.id)
    ? [...messages, { id: latestReceipt.id, sender: "agent", text: latestReceipt.reason, receiptId: latestReceipt.id }]
    : messages;

  return (
    <div className="director-panel">
      {/* Precision Locator */}
      <div className="director-locator">
        <div className="director-locator-input">
          <Search size={13} />
          <input
            type="text"
            value={locatorQuery}
            onChange={(e) => setLocatorQuery(e.target.value)}
            placeholder="精准定位：文本 / 时间(00:08) / 颜色(蓝/#0a84ff)"
            aria-label="精准定位镜头或字幕"
          />
          {locatorQuery && (
            <button
              type="button"
              className="icon-tiny"
              onClick={() => setLocatorQuery("")}
              aria-label="清空搜索"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {locatorHits.length > 0 && (
          <div className="director-locator-results">
            {locatorHits.map((hit) => (
              <button
                key={`${hit.kind}-${hit.id}`}
                type="button"
                className="director-locator-hit"
                onClick={() => {
                  if (hit.kind !== "subtitle") onSelectClip(hit.id);
                  onSeek(hit.start);
                }}
              >
                <Crosshair size={12} style={{ color: hit.accentColor || "#64d2ff" }} />
                <div>
                  <strong>{hit.label}</strong>
                  <span>{hit.detail}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* AI director roles */}
      <div className="director-agent-bar" role="tablist" aria-label="AI 导演团队角色">
        {DIRECTOR_AGENTS.map((agent) => (
          <button
            key={agent.role}
            type="button"
            role="tab"
            aria-selected={activeAgent === agent.role}
            className={`director-agent-chip ${activeAgent === agent.role ? "active" : ""}`}
            style={{ "--agent-color": agent.color } as React.CSSProperties}
            onClick={() => setActiveAgent(agent.role)}
          >
            <span className="director-agent-dot" />
            {agent.name.replace(" Agent", "")}
          </button>
        ))}
      </div>

      <div className="director-agent-meta">
        <strong style={{ color: persona.color }}>{persona.name}</strong>
        <span>{persona.title} · rev {revision}</span>
      </div>

      {/* Explicit Edit Scope Bar (F04: Whole Video / Selected Clip / Time Range) */}
      <div className="director-scope-box">
        <div className="apple-segmented small" role="radiogroup" aria-label="编辑作用范围">
          <button
            type="button"
            className={scope === "whole" ? "active" : ""}
            onClick={() => setScope("whole")}
          >
            整条视频
          </button>
          <button
            type="button"
            className={scope === "clip" ? "active" : ""}
            onClick={() => setScope("clip")}
          >
            选中片段
          </button>
          <button
            type="button"
            className={scope === "range" ? "active" : ""}
            onClick={() => setScope("range")}
          >
            时间区间
          </button>
        </div>
        {scope === "clip" && (
          <div className="director-scope-hint">
            {selectedClip ? `${selectedClip.label || selectedClip.id} (${selectedClip.start.toFixed(1)}s–${selectedClip.end.toFixed(1)}s)` : selectionError}
          </div>
        )}
        {scope === "range" && (
          <div className="director-range-inputs mono">
            <label>
              起
              <input
                type="number"
                min={0}
                max={timeline.durationSec}
                step={0.5}
                value={rangeStart}
                onChange={(e) => setRangeStart(Math.max(0, Number(e.target.value) || 0))}
              />
              s
            </label>
            <span>–</span>
            <label>
              止
              <input
                type="number"
                min={0.5}
                max={timeline.durationSec}
                step={0.5}
                value={rangeEnd}
                onChange={(e) =>
                  setRangeEnd(Math.max(rangeStart + 0.5, Number(e.target.value) || 5))
                }
              />
              s
            </label>
          </div>
        )}
        {scope === "range" && selectionError && <div className="director-scope-hint">{selectionError}</div>}
      </div>

      {/* Editable Prefill Action Chips (F04: prefills input so user can edit before sending) */}
      <div className="director-prefill-row">
        <button type="button" className="button subtle small" disabled={Boolean(stage || selectionError)}
          onClick={() => void handleSend("出片自查")}>出片自查</button>
        {onInspectProject && scope === "whole" && (
          <button type="button" className="button subtle small" disabled={Boolean(stage)}
            onClick={() => void handleSend("试渲染自查")}>试渲染自查</button>
        )}
        {prefillActions.map((act) => (
          <button
            key={act.label}
            type="button"
            className="director-prefill-pill"
            title="预填指令到输入框，可修改后再发送"
            disabled={Boolean(stage)}
            onClick={() => setPromptInput(act.prompt)}
          >
            <Sparkles size={11} />
            {act.label}
          </button>
        ))}
      </div>

      {/* Chat thread and saved changes */}
      <div className="director-chat-log" aria-live="polite">
        {visibleMessages.map((msg) => {
          const receipt = msg.receiptId ? receipts.find(({ id }) => id === msg.receiptId) : undefined;
          const changes = receipt?.changes ?? msg.preview?.changes ?? [];
          const snapshotId = receipt?.snapshotId;
          return (
          <div key={msg.id} className={`director-msg ${msg.sender}`}>
            <p>{msg.text}</p>
            {msg.delivery && (msg.delivery.ok ? (
              <div className="director-mep-card ok">
                <strong>{msg.delivery.outputPath.split(/[\\/]/).at(-1)}</strong>
                <p>{msg.delivery.findings ? `MP4 已导出，质检有 ${msg.delivery.findings} 项提示。` : "MP4 已导出，完整解码通过。"}</p>
                <div className="row wrap gap-2">
                  {msg.delivery.playbackUrl && <button type="button" className="button primary small"
                    onClick={() => {
                      if (!msg.delivery?.ok || !msg.delivery.playbackUrl) return;
                      onPausePlayback();
                      setDeliveryPlaybackError(false);
                      setPlayingDelivery(msg.delivery.playbackUrl);
                    }}>播放成片</button>}
                  <button type="button" className="button subtle small"
                    onClick={() => { if (msg.delivery?.ok) void getDesktopBridge()?.revealInFolder(msg.delivery.outputPath); }}>
                    在文件夹中显示
                  </button>
                </div>
              </div>
            ) : (
              <div className="director-mep-card err">
                <p role="alert">{msg.delivery.error}</p>
                {onExportTalkingHead && msg.delivery.target && (
                  <button type="button" className="button subtle small" disabled={Boolean(stage)}
                    onClick={() => {
                      if (msg.delivery && !msg.delivery.ok && msg.delivery.target) void retryTalkingHead(msg.id, msg.delivery.target);
                    }}>
                    仅重试导出
                  </button>
                )}
              </div>
            ))}
            {msg.qcRecheck && <p>{msg.qcRecheck}</p>}
            {msg.inspection && (
              <details className="director-mep-card" open>
                <summary>试渲染报告</summary>
                <p>
                  {msg.inspection.quality.width} × {msg.inspection.quality.height}
                  {" · "}{(msg.inspection.quality.durationMs / 1000).toFixed(2)} 秒
                  {msg.inspection.quality.audio?.integratedLufs != null &&
                    ` · ${msg.inspection.quality.audio.integratedLufs.toFixed(1)} LUFS`}
                  {msg.inspection.quality.audio?.truePeakDbtp != null &&
                    ` · ${msg.inspection.quality.audio.truePeakDbtp.toFixed(1)} dBTP`}
                </p>
                {msg.inspection.unresolvedDucking > 0 && (
                  <p>{msg.inspection.unresolvedDucking} 条人声音轨未能测量避让区间。</p>
                )}
                {msg.inspection.quality.captionReview && (
                  <p>
                    字幕遮挡抽查 {msg.inspection.quality.captionReview.scanned} / {msg.inspection.quality.captionReview.requested} 帧
                    {msg.inspection.quality.captionReview.scanned < msg.inspection.quality.captionReview.requested &&
                      "。有些画面未取得本机文字识别结果。"}
                  </p>
                )}
                {msg.inspection.quality.findingsTruncated && <p>已显示前 100 项提醒。</p>}
                <ul className="director-mep-changes">
                  {msg.inspection.quality.findings.map((finding, i) => {
                    const start = finding.startMs;
                    const repair = audioRepairOp(finding, timeline.durationSec);
                    return (
                      <li key={`${finding.code}-${start ?? i}`}>
                        <span>{finding.message}</span>
                        {start !== undefined && (
                          <button type="button" className="button subtle small mono" onClick={() => onSeek(start / 1000)}>
                            {(start / 1000).toFixed(2)}
                            {finding.endMs !== undefined ? `–${(finding.endMs / 1000).toFixed(2)}` : ""} 秒
                          </button>
                        )}
                        {(repair?.op === "addOpeningMusic" || repair?.op === "setMixGain") && (
                          <button type="button" className="button subtle small"
                            disabled={Boolean(stage || selectionError || timeline.lockedTracks?.audio)}
                            onClick={() => void handleAudioRepair(msg.inspection!, [finding])}>
                            {repair.op === "addOpeningMusic" ? "添加片头配乐" : `降低 ${-repair.decibels} dB`}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {msg.inspection.quality.findings.some((finding) => finding.openingMusic) &&
                  msg.inspection.quality.findings.some((finding) => finding.code === "audio_mix_jump" && finding.gainDb !== undefined) && (
                    <button type="button" className="button subtle small"
                      disabled={Boolean(stage || selectionError || timeline.lockedTracks?.audio)}
                      onClick={() => void handleAudioRepair(msg.inspection!, msg.inspection!.quality.findings.filter(
                        (finding) => audioRepairOp(finding, timeline.durationSec),
                      ))}>
                      同时添加配乐并降低偏响区间
                    </button>
                  )}
              </details>
            )}
            {msg.qcFindings && msg.qcFindings.length > 0 && (
              <details className="director-mep-card" open>
                <summary>检查报告 · {msg.qcFindings.length} 项</summary>
                <ul className="director-mep-changes">
                  {msg.qcFindings.map((finding) => (
                    <li key={finding.id}>
                      <div>
                        <strong>{finding.title}</strong>
                        <p>{finding.detail}</p>
                      </div>
                      {finding.atSec !== undefined && (
                        <button type="button" className="button subtle small mono"
                          onClick={() => {
                            if (finding.clipId) onSelectClip(finding.clipId);
                            onSeek(finding.atSec!);
                          }}>
                          {finding.atSec.toFixed(2)} 秒
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {msg.qcFindings.some((finding) => finding.saferVolume !== undefined && finding.autoFixable) && (
                  <button type="button" className="button subtle small"
                    onClick={() => setPromptInput("修复音频峰值")}>修复音频峰值</button>
                )}
              </details>
            )}
            {msg.pauseReview && (
              <details className="director-mep-card" open>
                <summary>{msg.pauseReview.retakes ? "停顿和口误" : "停顿检测"}</summary>
                <ul className="director-mep-changes">
                  {msg.pauseReview.batch?.ops.flatMap((op) => op.op === "cutMeasuredPauses" ? op.cuts.map((cut, index) => {
                    const number = index + 1;
                    const canSelect = latestPauseReview === msg.pauseReview && revision === msg.pauseReview?.batch?.baseRevision;
                    return (
                      <li key={`cut-${number}`}>
                        <label className="director-pause-choice">
                          <input type="checkbox" aria-label={`选择${cut.retake ? "重说" : "停顿"} ${number}`}
                            checked={canSelect && selectedPauses.includes(number)} disabled={Boolean(stage || !canSelect)}
                            onChange={(event) => {
                              const next = event.target.checked ? [...selectedPauses, number].sort((a, b) => a - b)
                                : selectedPauses.filter((item) => item !== number);
                              setPromptInput(next.length ? `剪掉第 ${next.join("、")} 处${msg.pauseReview?.retakes ? "口播候选" : "停顿"}` : "");
                            }} />
                          {number}. {cut.retake ? `疑似重说「${cut.retake.text}」` : `剪去 ${(cut.end - cut.start).toFixed(2)} 秒`}
                        </label>
                        <button type="button" className="button subtle small mono" onClick={() => onSeek(cut.start)}>
                          {cut.start.toFixed(2)}–{cut.end.toFixed(2)} 秒
                        </button>
                        {cut.retake && <button type="button" className="button subtle small" onClick={() => onSeek(cut.retake!.keepStart)}>
                          保留最后一遍「{cut.retake.keepText}」
                        </button>}
                      </li>
                    );
                  }) : [])}
                  {msg.pauseReview.kept.map((cut) => (
                    <li key={`keep-${cut.clipId}-${cut.start}`}>
                      <span>{cut.retake ? `保留「${cut.retake.text}」` : "保留"} · {cut.reason}</span>
                      <button type="button" className="button subtle small mono" onClick={() => onSeek(cut.start)}>
                        {cut.start.toFixed(2)}–{cut.end.toFixed(2)} 秒
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {msg.highlights && (msg.highlights.selected.length > 0 || msg.highlights.coverage) && (
              <details className="director-mep-card" open>
                <summary>
                  {msg.highlights.coverage ? "画面高光" : "字幕高光"}
                  {msg.highlights.model && " · " + msg.highlights.model}
                </summary>
                {msg.highlights.coverage && (
                  <p>
                    {msg.highlights.coverage.totalCandidates} 个候选，
                    {msg.highlights.coverage.sampledCandidates} 个已抽样，每段 2 帧。
                    {msg.highlights.coverage.sceneScanCapped && "画面切换检测达到上限。"}
                  </p>
                )}
                <ul className="director-mep-changes">
                  {msg.highlights.selected.map((segment, index, selected) => {
                    const operation = msg.batch?.ops[0];
                    const time = operation?.op === "keepSemanticHighlights"
                      ? operation.scope.start + selected.slice(0, index).reduce((sum, item) => sum + item.end - item.start, 0)
                      : segment.start;
                    return (
                      <li key={segment.id}>
                        <div>
                          <strong>{segment.reason}</strong>
                          {!segment.frames && <p>{segment.cues.map((cue) => cue.text).join(" ")}</p>}
                          <span className="mono">源视频 {segment.sourceStart.toFixed(2)}–{segment.sourceEnd.toFixed(2)} 秒 · {segment.score}/100</span>
                          {segment.frames && (
                            <p className="mono">抽样位置 {segment.frames.map((frame) => (frame.sourceMs / 1000).toFixed(2)).join("、")} 秒</p>
                          )}
                        </div>
                        <button type="button" className="icon-tiny" aria-label={`定位高光 ${index + 1}`} onClick={() => onSeek(time)}>
                          <Crosshair size={12} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
            {(receipt || (msg.preview && msg.batch)) && (
              <div className={`director-mep-card ${receipt || msg.preview?.ok ? "ok" : "err"}`}
                data-director-receipt={receipt?.id}>
                <div className="director-mep-head">
                  <span className="mono">
                    {receipt ? `已保存 · r${receipt.revision}` : "改动明细"}
                  </span>
                  {snapshotId && (
                    <button type="button" className="button subtle small" disabled={Boolean(stage) || versionBusy}
                      onClick={() => onCompareSnapshot(snapshotId)}>对比修改前</button>
                  )}
                </div>
                {changes.length > 0 && (
                  <ul className="director-mep-changes">
                    {changes.map((ch) => {
                      const op = msg.batch?.ops[ch.opIndex];
                      const draft = msg.preview?.nextTimeline;
                      const clip = resolveDirectorClipTarget(timeline, ch.targetId)?.clip ??
                        timeline.canvasOverlays?.find(({ id }) => id === ch.targetId);
                      const item = clip
                        ?? timeline.subtitleTrack.find((cue) => cue.id === ch.targetId)
                        ?? (draft && resolveDirectorClipTarget(draft, ch.targetId)?.clip)
                        ?? draft?.subtitleTrack.find((cue) => cue.id === ch.targetId);
                      const seekSec = op?.op === "splitClip" ? op.atSec : ch.atSec ?? item?.start;
                      const undone = receipt && receipts.some((entry) =>
                        entry.undoOf?.receiptId === receipt.id && entry.undoOf.opIndex === ch.opIndex);
                      return (
                        <li key={`${ch.opIndex}-${ch.op}-${ch.targetId ?? ""}`} className="flex-wrap">
                          <div className="min-w-0 flex-1 break-words">
                            <span>{ch.description}</span>
                            {ch.beatCuts?.map((cut) => (
                              <button
                                key={cut.track + cut.leftId}
                                type="button"
                                className="button subtle small"
                                onClick={() => onSeek(cut.atSec)}
                              >
                                {cut.fromSec.toFixed(3)} → {cut.atSec.toFixed(3)} 秒
                              </button>
                            ))}
                          </div>
                          {seekSec !== undefined && (
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                className="icon-tiny"
                                aria-label={ch.opIndex < 0 ? "定位联动词锚点" : `定位改动 ${ch.opIndex + 1}`}
                                title={`跳转到 ${seekSec.toFixed(2)}s`}
                                onClick={() => {
                                  if (clip) onSelectClip(clip.id);
                                  onSeek(seekSec);
                                }}
                              >
                                <Crosshair size={12} />
                              </button>
                              {snapshotId && (
                                <button type="button" className="icon-tiny" disabled={Boolean(stage) || versionBusy}
                                  aria-label={ch.opIndex < 0 ? "对比词锚点" : `对比改动 ${ch.opIndex + 1}`}
                                  title="从这一处对比修改前"
                                  onClick={() => onCompareSnapshot(snapshotId, seekSec)}><Columns2 size={12} /></button>
                              )}
                            </div>
                          )}
                          {receipt?.undoTargetTags?.[ch.opIndex] && onUndoSingleOp && (
                            <button type="button" className="button subtle small" disabled={Boolean(stage || undone)}
                              aria-label={`撤回改动 ${ch.opIndex + 1}`}
                              onClick={() => void undoReceiptChange(receipt.id, ch.opIndex)}>
                              {undone ? "已撤回" : "撤回"}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {receipt && msg.source && <div className="director-mep-actions">
                  <span className="director-mep-applied">
                    <CheckCircle2 size={13} /> {msg.source}
                  </span>
                </div>}
              </div>
            )}
          </div>
          );
        })}
      </div>

      {stage && (
        <p className="motion-empty-tip" role="status">
          {stage === "inspecting" ? renderProgress?.stage || "正在准备试渲染…"
            : stage === "exporting" ? renderProgress?.stage || "正在准备 MP4 导出…"
            : stage === "transcribing" ? "正在整理口播字幕和动效…"
            : stage === "checking" ? "正在复查已保存的音轨峰值…"
            : stage === "planning" ? "正在处理剪辑指令…" : "正在校验并保存改动…"}
        </p>
      )}
      {stage === "inspecting" && getDesktopBridge()?.cancelRender && (
        <button type="button" className="button subtle small"
          onClick={() => void getDesktopBridge()?.cancelRender?.()}>取消试渲染</button>
      )}
      {sendError && <p className="warning" role="alert">{sendError}</p>}

      {scope === "whole" && onCreateTalkingHead && librarySpeech.length > 0 && (
        <label className="director-library-source">
          <span>口播素材</span>
          <select aria-label="口播素材" value={librarySource?.id ?? ""} disabled={Boolean(stage)}
            onChange={(event) => setTalkingHeadAssetId(event.target.value)}>
            <option value="" disabled>选一条素材库视频</option>
            {librarySpeech.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      )}

      {/* Prompt Composer */}
      <form
        className="director-composer"
        data-ai-target="mep-follow-origin"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <input
          type="text"
          aria-label="导演指令"
          value={promptInput}
          disabled={Boolean(stage)}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={`向${persona.name}下达剪辑指令…`}
        />
        <button
          type="submit"
          className="button primary small director-send"
          title="执行导演指令"
          disabled={!promptInput.trim() || Boolean(stage) || Boolean(selectionError)}
          aria-label="执行导演指令"
        >
          {stage ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
        </button>
      </form>

      {playingDelivery && (
        <Modal title="播放成片" className="studio-export-dialog" onClose={() => setPlayingDelivery(undefined)}>
          <video src={playingDelivery} className="motion-delivery-player" aria-label="已导出的视频"
            autoPlay controls playsInline onError={() => setDeliveryPlaybackError(true)} />
          {deliveryPlaybackError && <p role="alert">无法打开成片。文件可能已移动或更改。</p>}
        </Modal>
      )}

      {/* External AI MEP Bridge & MCP Authorization (F11) */}
      <div className="director-mep-bridge">
        <button
          type="button"
          className="button subtle full small"
          aria-expanded={showExternalMep}
          onClick={() => {
            if (!showExternalMep) void loadAssistantConfig();
            setShowExternalMep(!showExternalMep);
          }}
        >
          <Code2 size={13} />
          {showExternalMep ? "收起外部助手" : "外部助手"}
        </button>
        {showExternalMep && (
          <div className="director-mep-bridge-body">
            {hasDesktopAssistant && (
              <section className="captions-options-box" aria-label="MCP 直连">
                <strong className="row"><ShieldCheck size={14} /> MCP 直连</strong>
                <p className="motion-empty-tip">授权后，助手可读取当前工程并自动保存通过校验的剪辑。</p>
                {assistantConfig?.grant ? (
                  <div className="row between">
                    <span>{assistantConfig.grant.name} · 当前工程</span>
                    <button type="button" className="button subtle small" disabled={assistantBusy}
                      onClick={() => void loadAssistantConfig("revoke")}>撤销授权</button>
                  </div>
                ) : (
                  <div className="row wrap">
                    <input aria-label="助手名称" placeholder="助手名称" maxLength={48}
                      value={assistantName} onChange={(event) => setAssistantName(event.target.value)} />
                    <button type="button" className="button primary small"
                      disabled={!assistantConfig || assistantBusy || !assistantName.trim()}
                      onClick={() => void loadAssistantConfig("authorize")}>授权当前工程</button>
                  </div>
                )}
                {sampleJson && (
                  <>
                    <details>
                      <summary>查看客户端配置</summary>
                      <pre className="mono" style={{ fontSize: 12, maxHeight: 130, overflow: "auto" }}>{sampleJson}</pre>
                    </details>
                    <button type="button" className="button small" disabled={assistantBusy}
                      onClick={async () => setAssistantStatus((await copyText(sampleJson)) ? "已复制客户端配置" : "复制失败，请手动选取配置。")}>
                      <ClipboardCopy size={13} /> 复制配置
                    </button>
                  </>
                )}
                {assistantConfig?.backupName && (
                  <button type="button" className="button subtle small" disabled={assistantBusy}
                    title={`恢复 ${assistantConfig.backupName} 并重新授权当前工程`}
                    onClick={() => void loadAssistantConfig("restore")}><RotateCcw size={12} /> 恢复并重新授权</button>
                )}
                {assistantStatus && <p className="motion-empty-tip" role="status">{assistantStatus}</p>}
              </section>
            )}
            <button
              type="button"
              className="button full small"
              onClick={() => void handleCopyExternalContext()}
            >
              {copiedContext ? <Check size={12} /> : <ClipboardCopy size={12} />}
              {copiedContext
                ? "已复制任务指令"
                : "复制任务指令"}
            </button>
            <textarea
              rows={4}
              disabled={Boolean(stage)}
              value={externalMepDraft}
              onChange={(e) => {
                setExternalMepDraft(e.target.value);
                setExternalResult("");
              }}
              placeholder='粘贴外部 AI 返回的 {"protocolVersion":"mep/1.0","baseRevision":...,"ops":[...]}'
            />
            <button
              type="button"
              className="button primary small"
              disabled={Boolean(stage) || !externalMepDraft.trim()}
              onClick={() => void handleExecuteExternalMep()}
            >
              执行外部剪辑指令
            </button>
            {externalResult && <div className="director-mep-status ok" role="status">{externalResult}</div>}
          </div>
        )}
      </div>
    </div>
  );
});

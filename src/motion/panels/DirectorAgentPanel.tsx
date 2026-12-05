import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Crosshair,
  Loader2,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { MotionTimeline } from "../schema";
import type { TalkingHeadSummary, VersionTarget } from "../versions";
import { getDesktopBridge, type ProjectExportResult, type ProjectInspection, type RenderProgressPayload } from "../desktopBridge";
import { copyText } from "../clipboard";
import type { WorkspaceMediaAsset } from "./MediaLibraryPanel";
import {
  DIRECTOR_AGENTS,
  directorBatchScopeError,
  directorSelectionError,
  locateTimelineTargets,
  resolveDirectorClipTarget,
  type AgentPersona,
  type ChatEditScope,
} from "../../shared/directorAgents";
import {
  buildMepContextForExternalAi,
  MeasuredPauseReviewSchema,
  previewMepBatch,
  type DirectorAgentRole,
  type MeasuredPauseReview,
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
  source?: "本地规则" | "在线模型" | "原声检测";
  highlights?: HighlightReport;
  delivery?: ProjectExportResult;
  qcFindings?: QcFinding[];
  qcRecheck?: string;
  inspection?: ProjectInspection;
  pauseReview?: MeasuredPauseReview;
}

function pauseSelection(command: string): number[] | undefined {
  const match = /^(?:请\s*)?(?:只)?(?:剪掉|剪除|去除)\s*第\s*(\d+(?:\s*[、,，]\s*\d+)*)\s*处停顿[。！!]?$/.exec(command.trim());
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

export const DirectorAgentPanel = React.memo(function DirectorAgentPanel({
  timeline,
  revision,
  mediaAssets,
  selectedClipId,
  prefillPause = false,
  onSelectClip,
  onSeek,
  onApplyMepBatch,
  onInsertIntro,
  onCreateTalkingHead,
  onExportTalkingHead,
  onInspectProject,
  renderProgress,
}: {
  timeline: MotionTimeline;
  mediaAssets?: readonly WorkspaceMediaAsset[];
  revision: number;
  selectedClipId: string;
  prefillPause?: boolean;
  onSelectClip: (clipId: string) => void;
  onSeek: (sec: number) => void;
  onApplyMepBatch: (batch: MepBatchRequest, preview: MepPreviewResult, sourceTimeline: MotionTimeline, expected?: VersionTarget) => Promise<MotionTimeline>;
  onInsertIntro?: (durationSec?: number) => Promise<number>;
  onCreateTalkingHead?: (assetId?: string) => Promise<TalkingHeadSummary>;
  onExportTalkingHead?: (target?: VersionTarget) => Promise<ProjectExportResult>;
  onInspectProject?: () => Promise<ProjectInspection>;
  renderProgress?: RenderProgressPayload | null;
}) {
  const [activeAgent, setActiveAgent] =
    useState<AgentPersona["role"]>("director");
  const [scope, setScope] = useState<ChatEditScope>(prefillPause ? "clip" : "whole");
  const [rangeStart, setRangeStart] = useState(2);
  const [rangeEnd, setRangeEnd] = useState(5);
  const [locatorQuery, setLocatorQuery] = useState("");
  const [talkingHeadAssetId, setTalkingHeadAssetId] = useState("");
  const librarySpeech = useMemo(() => timeline.mediaTrack.length ? [] : (mediaAssets ?? [])
    .filter((asset) => asset.kind === "video" && asset.hasAudio && !asset.missing),
  [mediaAssets, timeline.mediaTrack.length]);
  const librarySource = librarySpeech.find(({ id }) => id === talkingHeadAssetId) ??
    (librarySpeech.length === 1 ? librarySpeech[0] : undefined);
  const [promptInput, setPromptInput] = useState(prefillPause ? "查找选中片段内的停顿" : "");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "agent",
      agentRole: "director",
      text: "选择整条视频、选中片段或时间区间，然后下达指令。校验通过后直接执行，已保存的改动可以定位和撤销。",
    },
  ]);
  const [showExternalMep, setShowExternalMep] = useState(false);
  const [externalMepDraft, setExternalMepDraft] = useState("");
  const [externalResult, setExternalResult] = useState("");
  const [copiedContext, setCopiedContext] = useState(false);
  const activeRequest = useRef(false);
  const [stage, setStage] = useState<"planning" | "saving" | "transcribing" | "exporting" | "checking" | "inspecting" | null>(null);
  const [sendError, setSendError] = useState("");
  const latestPauseReview = [...messages].reverse().find((message) => message.pauseReview)?.pauseReview;
  const selectedPauses = pauseSelection(promptInput) ?? [];
  const [mcpConfigState, setMcpConfigState] = useState<{
    authorized: boolean;
    hasBackup: boolean;
    sampleJson: string;
    status: string;
  } | null>(null);

  const loadMcpConfig = async () => {
    try {
      const res = await fetch("/__motion/mcp-config");
      if (!res.ok) return;
      const data = await res.json();
      setMcpConfigState({
        authorized: Boolean(data.config?.authorized),
        hasBackup: Boolean(data.hasBackup),
        sampleJson: JSON.stringify(data.sampleClientConfig || {}, null, 2),
        status: "",
      });
    } catch {
      // offline static fallback
      setMcpConfigState({
        authorized: false,
        hasBackup: false,
        sampleJson: JSON.stringify(
          {
            mcpServers: {
              "ai-motion-studio": {
                command: "node",
                args: ["scripts/mcp_motion_server.mjs"],
                env: { MOTION_MCP_AUTHORIZED: "0" },
              },
            },
          },
          null,
          2,
        ),
        status: "本地预览模式（启动桌面服务后可持久化授权与备份）",
      });
    }
  };

  const handleToggleMcpAuth = async (authorized: boolean) => {
    try {
      const res = await fetch("/__motion/mcp-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authorized }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setMcpConfigState({
        authorized: Boolean(data.config?.authorized),
        hasBackup: Boolean(data.hasBackup),
        sampleJson: JSON.stringify(data.sampleClientConfig || {}, null, 2),
        status: authorized
          ? "已授权外部 MCP 助手访问当前工程（已自动备份旧配置）"
          : "已撤销外部 MCP 助手授权（已自动备份旧配置）",
      });
    } catch {
      setMcpConfigState((prev) =>
        prev ? { ...prev, authorized, status: "离线模式仅预览配置差异" } : prev,
      );
    }
  };

  const handleRestoreMcpBackup = async () => {
    try {
      const res = await fetch("/__motion/mcp-config/restore", { method: "POST" });
      if (!res.ok) return;
      const data = await res.json();
      setMcpConfigState({
        authorized: Boolean(data.config?.authorized),
        hasBackup: Boolean(data.hasBackup),
        sampleJson: JSON.stringify(data.sampleClientConfig || {}, null, 2),
        status: "已从备份恢复上一份 MCP 配置 ✓",
      });
    } catch {
      // ignore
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
  const selectedClip = selectedTarget?.clip;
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
          label: "查找停顿",
          prompt: "查找选中片段内的停顿",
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
    const data = res.headers.get("content-type")?.includes("application/json") ? await res.json() : null;
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || data?.summary || `剪辑服务返回 ${res.status}`);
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
      const chosenPauses = pauseSelection(text);
      if (chosenPauses) {
        const report = latestPauseReview;
        const candidate = report?.batch?.ops[0];
        if (!report?.batch || candidate?.op !== "cutMeasuredPauses") throw new Error("请先查找停顿。");
        const batch: MepBatchRequest = {
          ...report.batch, ops: [{ ...candidate, selected: chosenPauses }],
        };
        const scopeError = directorBatchScopeError(timeline, selection, batch);
        if (scopeError) throw new Error(scopeError);
        const preview = previewMepBatch(timeline, revision, batch);
        if (!preview.ok) throw new Error(preview.error || "去停顿方案已过期，请重新查找。");
        setStage("saving");
        await onApplyMepBatch(batch, preview, timeline, report.target);
        setPromptInput("");
        setMessages((prev) => [...prev.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: batch.agentRole,
          text: "选中的停顿已剪去，后续内容同步前移，可一次撤销。",
          source: "原声检测", batch, preview,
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
      const talkingHead = /^(?:请\s*)?(?:(?:自动)?(?:生成|制作)口播成片|自动转写并套用口播模板|用素材(?:库)?(?:里)?的口播[，,\s]*按这套(?:口播)?模板(?:做成我的视频|生成口播成片))(并导出(?:\s*MP4)?)?[。！!]?$/.exec(text);
      const exportOnly = /^(?:请\s*)?导出(?:口播成片|当前(?:视频|成片)|这条(?:视频|成片)?)(?:\s*MP4)?[。！!]?$/.test(text);
      if ((talkingHead && onCreateTalkingHead) || exportOnly) {
        if (scope !== "whole") throw new Error("口播成片需要整条视频，请切换范围后发送。");
        let result: TalkingHeadSummary | undefined;
        if (talkingHead && onCreateTalkingHead) {
          if (!timeline.mediaTrack.length && !librarySource) {
            throw new Error(librarySpeech.length ? "请在「口播素材」中选一条视频。" : "请先向素材库导入一条有声口播视频。");
          }
          setStage("transcribing");
          result = await onCreateTalkingHead(librarySource?.id);
        }
        const delivery = exportOnly || talkingHead?.[1] ? await deliverTalkingHead(result?.exportTarget) : undefined;
        setPromptInput("");
        setMessages((prev) => [...prev.slice(-14), userMsg, {
          id: crypto.randomUUID(), sender: "agent", agentRole: activeAgent,
          source: result?.asrUsed ? "在线模型" : "本地规则",
          text: !result ? "导出已保存的工程版本。" : result.changed
            ? `口播成片已保存。更新 ${result.captions} 条字幕，添加 ${result.effects} 个动效，可一次撤销。`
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
      if (!data.noOp) {
        if (!data.batch || !data.preview?.ok || !data.preview.changes.length) {
          throw new Error(data?.summary || "剪辑服务没有返回可执行的改动。");
        }
        const scopeError = directorBatchScopeError(timeline, selection, data.batch);
        if (scopeError) throw new Error(scopeError);

        setStage("saving");
        const saved = await onApplyMepBatch(data.batch, data.preview, timeline);
        if (data.recheckPeak) {
          setStage("checking");
          try {
            const report = await requestDirector("复查音频峰值", saved);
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
      await onApplyMepBatch(batch, preview, timeline, inspection.target);
      const response: ChatMessage = {
        id: crypto.randomUUID(), sender: "agent", agentRole: "qc", batch, preview,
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
    const { prompt } = buildMepContextForExternalAi(timeline, revision);
    const ok = await copyText(prompt);
    if (ok) {
      setCopiedContext(true);
      window.setTimeout(() => setCopiedContext(false), 1800);
    }
  };

  const handleExecuteExternalMep = async () => {
    const text = externalMepDraft.trim();
    if (!text || activeRequest.current) return;
    activeRequest.current = true;
    setStage("saving");
    setSendError("");
    setExternalResult("");
    try {
      const batch = JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
      const preview = previewMepBatch(timeline, revision, batch);
      if (!preview.ok || !preview.changes.length) {
        throw new Error(preview.error || "批次中没有可执行的改动。");
      }
      await onApplyMepBatch(batch, preview, timeline);
      setExternalMepDraft("");
      setExternalResult(`已保存 ${preview.changes.length} 项改动，可通过撤销恢复。`);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "外部批次执行失败。");
    } finally {
      activeRequest.current = false;
      setStage(null);
    }
  };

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
        {messages.map((msg) => (
          <div key={msg.id} className={`director-msg ${msg.sender}`}>
            <p>{msg.text}</p>
            {msg.delivery && (msg.delivery.ok ? (
              <div className="director-mep-card ok">
                <strong>{msg.delivery.outputPath.split(/[\\/]/).at(-1)}</strong>
                <p>{msg.delivery.findings ? `MP4 已导出，质检有 ${msg.delivery.findings} 项提示。` : "MP4 已导出，完整解码通过。"}</p>
                <button type="button" className="button subtle small"
                  onClick={() => { if (msg.delivery?.ok) void getDesktopBridge()?.revealInFolder(msg.delivery.outputPath); }}>
                  在文件夹中显示
                </button>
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
                <summary>停顿检测</summary>
                <ul className="director-mep-changes">
                  {msg.pauseReview.batch?.ops.flatMap((op) => op.op === "cutMeasuredPauses" ? op.cuts.map((cut, index) => {
                    const number = index + 1;
                    const canSelect = latestPauseReview === msg.pauseReview && revision === msg.pauseReview?.batch?.baseRevision;
                    return (
                      <li key={`cut-${number}`}>
                        <label className="director-pause-choice">
                          <input type="checkbox" aria-label={`选择停顿 ${number}`}
                            checked={canSelect && selectedPauses.includes(number)} disabled={Boolean(stage || !canSelect)}
                            onChange={(event) => {
                              const next = event.target.checked ? [...selectedPauses, number].sort((a, b) => a - b)
                                : selectedPauses.filter((item) => item !== number);
                              setPromptInput(next.length ? `剪掉第 ${next.join("、")} 处停顿` : "");
                            }} />
                          {number}. 剪去 {(cut.end - cut.start).toFixed(2)} 秒
                        </label>
                        <button type="button" className="button subtle small mono" onClick={() => onSeek(cut.start)}>
                          {cut.start.toFixed(2)}–{cut.end.toFixed(2)} 秒
                        </button>
                      </li>
                    );
                  }) : [])}
                  {msg.pauseReview.kept.map((cut) => (
                    <li key={`keep-${cut.clipId}-${cut.start}`}>
                      <span>保留 · {cut.reason}</span>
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
            {msg.preview && msg.batch && (
              <div className={`director-mep-card ${msg.preview.ok ? "ok" : "err"}`}>
                <div className="director-mep-head">
                  <span className="mono">
                    MEP/1.0 · r{msg.preview.baseRevision}→r{msg.preview.nextRevision}
                  </span>
                  <span className="mono">
                    {msg.preview.durationBeforeSec.toFixed(1)}s →{" "}
                    {msg.preview.durationAfterSec.toFixed(1)}s
                  </span>
                </div>
                {msg.preview.changes.length > 0 && (
                  <ul className="director-mep-changes">
                    {msg.preview.changes.map((ch) => {
                      const op = msg.batch?.ops[ch.opIndex];
                      const draft = msg.preview?.nextTimeline;
                      const clip = resolveDirectorClipTarget(timeline, ch.targetId)?.clip;
                      const item = clip
                        ?? timeline.subtitleTrack.find((cue) => cue.id === ch.targetId)
                        ?? (draft && resolveDirectorClipTarget(draft, ch.targetId)?.clip)
                        ?? draft?.subtitleTrack.find((cue) => cue.id === ch.targetId);
                      const seekSec = op?.op === "splitClip" ? op.atSec : ch.atSec ?? item?.start;
                      return (
                        <li key={`${ch.opIndex}-${ch.op}-${ch.targetId ?? ""}`}>
                          <code>{ch.op}</code>
                          <div>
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
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="director-mep-actions">
                  <span className="director-mep-applied">
                    <CheckCircle2 size={13} /> {msg.source} · 已执行并保存
                  </span>
                </div>
              </div>
            )}
          </div>
        ))}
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

      {/* External AI MEP Bridge & MCP Authorization (F11) */}
      <div className="director-mep-bridge">
        <button
          type="button"
          className="button subtle full small"
          onClick={() => {
            setShowExternalMep((v) => {
              const next = !v;
              if (next && !mcpConfigState) void loadMcpConfig();
              return next;
            });
          }}
        >
          <Code2 size={13} />
          {showExternalMep ? "收起外部 AI / MCP 配置" : "外部 AI 协议桥接 & MCP 授权"}
        </button>
        {showExternalMep && (
          <div className="director-mep-bridge-body">
            {mcpConfigState && (
              <div className="captions-options-box" style={{ marginBottom: 6 }}>
                <div className="row between">
                  <strong style={{ fontSize: 12 }}>
                    <ShieldCheck size={12} style={{ verticalAlign: -2 }} /> 外部 MCP 助手授权
                  </strong>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className={`button small ${mcpConfigState.authorized ? "primary" : "subtle"}`}
                      onClick={() => void handleToggleMcpAuth(!mcpConfigState.authorized)}
                    >
                      {mcpConfigState.authorized ? "已授权 · 点击撤销" : "开启当前工程授权"}
                    </button>
                    {mcpConfigState.hasBackup && (
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() => void handleRestoreMcpBackup()}
                        title="恢复上一份 MCP 配置备份"
                      >
                        <RotateCcw size={11} /> 恢复备份
                      </button>
                    )}
                  </div>
                </div>
                <pre className="mono" style={{ fontSize: 10, maxHeight: 110, overflow: "auto", margin: "4px 0 0", opacity: 0.85 }}>
                  {mcpConfigState.sampleJson}
                </pre>
                {mcpConfigState.status && (
                  <p className="motion-empty-tip" style={{ margin: "4px 0 0", fontSize: 11 }}>
                    {mcpConfigState.status}
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              className="button full small"
              onClick={() => void handleCopyExternalContext()}
            >
              {copiedContext ? <Check size={12} /> : <ClipboardCopy size={12} />}
              {copiedContext
                ? "已复制安全 MEP 上下文 ✓"
                : `复制安全 MEP 上下文 (rev ${revision})`}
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

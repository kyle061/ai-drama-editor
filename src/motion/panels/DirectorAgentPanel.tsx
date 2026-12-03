import React, { useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Crosshair,
  Play,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { MotionTimeline } from "../schema";
import { copyText } from "../clipboard";
import {
  DIRECTOR_AGENTS,
  directorBatchScopeError,
  directorSelectionError,
  locateTimelineTargets,
  planDirectorPrompt,
  resolveDirectorClipTarget,
  type AgentPersona,
  type ChatEditScope,
} from "../../shared/directorAgents";
import {
  buildMepContextForExternalAi,
  previewMepBatch,
  type DirectorAgentRole,
  type MepBatchRequest,
  type MepPreviewResult,
} from "../../shared/mepProtocol";

interface ChatMessage {
  id: string;
  sender: "user" | "agent";
  agentRole?: DirectorAgentRole;
  text: string;
  batch?: MepBatchRequest | null;
  preview?: MepPreviewResult | null;
  applied?: boolean;
  sourceTimeline?: MotionTimeline;
}

export const DirectorAgentPanel = React.memo(function DirectorAgentPanel({
  timeline,
  revision,
  selectedClipId,
  onSelectClip,
  onSeek,
  onApproveMepBatch,
}: {
  timeline: MotionTimeline;
  revision: number;
  selectedClipId: string;
  onSelectClip: (clipId: string) => void;
  onSeek: (sec: number) => void;
  onApproveMepBatch: (batch: MepBatchRequest, preview: MepPreviewResult, reviewedTimeline: MotionTimeline) => Promise<void>;
}) {
  const [activeAgent, setActiveAgent] =
    useState<AgentPersona["role"]>("director");
  const [scope, setScope] = useState<ChatEditScope>("whole");
  const [rangeStart, setRangeStart] = useState(2);
  const [rangeEnd, setRangeEnd] = useState(5);
  const [locatorQuery, setLocatorQuery] = useState("");
  const [promptInput, setPromptInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "agent",
      agentRole: "director",
      text: "选择作用范围（整条视频 / 选中片段 / 时间区间），用一句话描述修改；方案将先预演差异并定位到时间线，确认后才写入并可随时撤销。",
    },
  ]);
  const [showExternalMep, setShowExternalMep] = useState(false);
  const [externalMepDraft, setExternalMepDraft] = useState("");
  const [externalReview, setExternalReview] = useState<{
    preview: MepPreviewResult;
    batch: MepBatchRequest | null;
    sourceTimeline: MotionTimeline;
  } | null>(null);
  const externalPreview = externalReview?.preview;
  const externalBatch = externalReview?.batch;
  const [copiedContext, setCopiedContext] = useState(false);
  const [sending, setSending] = useState(false);
  const [applying, setApplying] = useState(false);
  const [approvalError, setApprovalError] = useState("");
  const [sendError, setSendError] = useState("");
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
        }] : []),
      ];
    }
    if (scope === "range") {
      return [{
        label: "修改字幕",
        prompt: `把 ${rangeStart}–${rangeEnd} 秒的字幕改为「修正后的精准口播文案」`,
      }];
    }
    return [
      {
        label: "去除停顿",
        prompt: "去除全部语气词和长停顿，并磁力无缝衔接",
      },
      {
        label: "修改字幕",
        prompt: "把字幕改为「修正后的精准口播文案」",
      },
      {
        label: "添加标题",
        prompt: "将开场改为 3 秒爆款标题「AI 代码式视频工作台」",
      },
      {
        label: "科技线条",
        prompt: "应用科技线条流程图并切换午夜青主题与科技 BGM",
      },
    ];
  }, [scope, rangeStart, rangeEnd, selectedTarget]);

  const handleSend = async () => {
    const text = promptInput.trim();
    if (!text || sending || selectionError) return;
    setSending(true);
    setSendError("");
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      sender: "user",
      text,
    };

    try {
      let plannedReply = "";
      let plannedRole: DirectorAgentRole = activeAgent;
      let plannedBatch: MepBatchRequest | null = null;
      let plannedPreview: MepPreviewResult | null = null;
      let focusSec: number | undefined;

      let handledByServer = false;
      try {
        const res = await fetch("/__motion/director-chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: text,
            scope,
            targetClipId: selectedClipId,
            rangeStart,
            rangeEnd,
            agentRole: activeAgent,
            timeline,
          }),
        });
        const data = res.headers.get("content-type")?.includes("application/json")
          ? await res.json().catch(() => null)
          : null;
        if (res.status >= 500 || [401, 403, 429].includes(res.status)) {
          const message = data?.error || data?.summary || `服务返回 ${res.status}`;
          setPromptInput(text);
          setSendError(`生成编辑方案失败（${message}），可修改指令后重试。`);
          return;
        }
        if (typeof data?.summary === "string") {
          plannedReply = data.summary;
          plannedRole = data.agentRole || activeAgent;
          plannedBatch = data.batch || null;
          plannedPreview = data.preview || null;
          if (plannedBatch) {
            const scopeError = directorBatchScopeError(timeline, selection, plannedBatch);
            if (scopeError) {
              plannedReply = scopeError;
              plannedBatch = null;
              plannedPreview = null;
            }
          }
          const targetId = plannedPreview?.changes[0]?.targetId;
          const target = resolveDirectorClipTarget(timeline, targetId)?.clip
            ?? timeline.subtitleTrack.find((cue) => cue.id === targetId);
          focusSec = target?.start;
          handledByServer = true;
        }
      } catch {
        // A static or offline editor can use the local planner.
      }

      if (!handledByServer) {
        const planned = planDirectorPrompt({
          timeline,
          revision,
          agentRole: activeAgent,
          prompt: text,
          selectedClipId,
          scope,
          rangeStartSec: rangeStart,
          rangeEndSec: rangeEnd,
        });
        plannedReply = planned.reply;
        plannedRole = planned.agentRole;
        plannedBatch = planned.batch;
        plannedPreview = planned.preview;
        focusSec = planned.focusSec;
      }

      setPromptInput("");
      if (typeof focusSec === "number") {
        onSeek(focusSec);
      }
      const agentMsg: ChatMessage = {
        id: `a_${Date.now() + 1}`,
        sender: "agent",
        agentRole: plannedRole,
        text: plannedReply,
        batch: plannedBatch,
        preview: plannedPreview,
        applied: false,
        sourceTimeline: timeline,
      };
      setMessages((prev) => [...prev.slice(-14), userMsg, agentMsg]);
    } finally {
      setSending(false);
    }
  };

  const handleCancelProposal = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, batch: null, preview: null, text: `${m.text}（已取消，工程版本保持不变）` }
          : m,
      ),
    );
  };

  const handleApproveMessage = async (msg: ChatMessage) => {
    if (!msg.batch || !msg.preview || applying) return;
    if (msg.sourceTimeline !== timeline || msg.batch.baseRevision !== revision) {
      setApprovalError("工程已变化，请重新生成方案。");
      return;
    }
    setApprovalError("");
    setApplying(true);
    try {
      await onApproveMepBatch(msg.batch, msg.preview, msg.sourceTimeline);
      setMessages((previous) =>
        previous.map((item) => item.id === msg.id ? { ...item, applied: true } : item),
      );
    } catch (error) {
      setApprovalError(error instanceof Error ? error.message : "修改未确认，请检查工程。");
    } finally {
      setApplying(false);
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

  const handlePreviewExternalMep = () => {
    try {
      const cleaned = externalMepDraft
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");
      const parsed = JSON.parse(cleaned);
      const preview = previewMepBatch(timeline, revision, parsed);
      setExternalReview({
        preview,
        batch: preview.ok ? (parsed as MepBatchRequest) : null,
        sourceTimeline: timeline,
      });
    } catch (err) {
      setExternalReview({
        batch: null,
        sourceTimeline: timeline,
        preview: {
          ok: false,
          error: err instanceof Error ? err.message : "JSON 解析失败",
          baseRevision: -1,
          currentRevision: revision,
          nextRevision: revision,
          durationBeforeSec: timeline.durationSec,
          durationAfterSec: timeline.durationSec,
          durationDeltaSec: 0,
          changes: [],
          issues: [],
        },
      });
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

      {/* 5 Specialized ADu Director Agents */}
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
        {prefillActions.map((act) => (
          <button
            key={act.label}
            type="button"
            className="director-prefill-pill"
            title="预填指令到输入框，可修改后再发送"
            onClick={() => setPromptInput(act.prompt)}
          >
            <Sparkles size={11} />
            {act.label}
          </button>
        ))}
      </div>

      {/* Chat Thread + Reviewable MEP Proposal Cards */}
      <div className="director-chat-log" aria-live="polite">
        {messages.map((msg) => (
          <div key={msg.id} className={`director-msg ${msg.sender}`}>
            <p>{msg.text}</p>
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
                      const seekSec = op?.op === "splitClip" ? op.atSec : item?.start;
                      return (
                        <li key={`${ch.opIndex}-${ch.op}`}>
                          <code>{ch.op}</code>
                          <span>{ch.description}</span>
                          {seekSec !== undefined && (
                            <button
                              type="button"
                              className="icon-tiny"
                              aria-label={`定位改动 ${ch.opIndex + 1}`}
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
                {msg.preview.ok && (
                  <div className="director-mep-actions">
                    {msg.applied ? (
                      <span className="director-mep-applied">
                        <CheckCircle2 size={13} /> 已原子执行并记录审计回执
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="button subtle small"
                          disabled={applying}
                          onClick={() => handleCancelProposal(msg.id)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="button primary small"
                          disabled={applying}
                          onClick={() => void handleApproveMessage(msg)}
                        >
                          <Play size={12} /> {applying ? "正在保存…" : `确认应用（${msg.batch.ops.length} 项）`}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Retryable Error Banner (preserves user input without auto-retrying) */}
      {sendError && (
        <div className="media-error-box" role="alert">
          <div className="row between" style={{ gap: 6 }}>
            <span style={{ fontSize: 11 }}>{sendError}</span>
            <button
              type="button"
              className="button small"
              onClick={() => void handleSend()}
              disabled={Boolean(selectionError) || !promptInput.trim() || sending}
            >
              <RotateCcw size={11} /> 重试
            </button>
          </div>
        </div>
      )}

      {approvalError && <p className="warning" role="alert">{approvalError}</p>}

      {/* Prompt Composer */}
      <form
        className="director-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={`向${persona.name}下达剪辑指令…`}
        />
        <button
          type="submit"
          className="button primary small"
          disabled={!promptInput.trim() || sending || Boolean(selectionError)}
          aria-label="发送导演指令"
        >
          <Send size={13} />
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
              disabled={applying}
              value={externalMepDraft}
              onChange={(e) => {
                setExternalMepDraft(e.target.value);
                setExternalReview(null);
              }}
              placeholder='粘贴外部 AI 返回的 {"protocolVersion":"mep/1.0","baseRevision":...,"ops":[...]}'
            />
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="button small"
                disabled={!externalMepDraft.trim()}
                onClick={handlePreviewExternalMep}
              >
                干跑校验
              </button>
              {externalReview && externalPreview?.ok && externalBatch && (
                <button
                  type="button"
                  className="button primary small"
                  disabled={applying}
                  onClick={async () => {
                    if (externalReview.sourceTimeline !== timeline || externalBatch.baseRevision !== revision) {
                      setApprovalError("工程已变化，请重新干跑校验。");
                      return;
                    }
                    setApprovalError("");
                    setApplying(true);
                    try {
                      await onApproveMepBatch(externalBatch, externalPreview, externalReview.sourceTimeline);
                      setExternalMepDraft("");
                      setExternalReview(null);
                    } catch (error) {
                      setApprovalError(error instanceof Error ? error.message : "修改未确认，请检查工程。");
                    } finally {
                      setApplying(false);
                    }
                  }}
                >
                  确认应用 ({externalBatch.ops.length} 步)
                </button>
              )}
            </div>
            {externalPreview && (
              <div
                className={`director-mep-status ${externalPreview.ok ? "ok" : "err"}`}
              >
                {externalPreview.ok
                  ? `校验通过：${externalPreview.changes.length} 项原子操作准备就绪`
                  : externalPreview.error}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

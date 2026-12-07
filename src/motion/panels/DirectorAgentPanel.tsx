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
  locateTimelineTargets,
  planDirectorPrompt,
  type AgentPersona,
  type ChatEditGear,
  type ChatEditScope,
} from "../../shared/directorAgents";
import {
  buildUnifiedDiff,
  generateCompositionHtml,
} from "../../shared/motionPrdCore";
import {
  DEFAULT_AI_SCOPE_TIER,
  type AiScopeTier,
} from "../../shared/aduDirectorP0";
import {
  createAiEditProposal,
  parseTimedFeedback,
  respondToAiProposal,
  type AiEditProposal,
} from "../../shared/aduDirectorP1";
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
  onApproveMepBatch: (batch: MepBatchRequest, preview: MepPreviewResult) => void;
}) {
  const [activeAgent, setActiveAgent] =
    useState<AgentPersona["role"]>("director");
  // Direct zero-confirm execution by default (like the demo video: submit task -> execute immediately with beams & cursors; toggle to 👁 方案先行 anytime)
  const [autoExecute, setAutoExecute] = useState(true);
  // FR-05 / FR-34: Four-level edit gear (小改 / 一段 / 整级 / 自动, default 自动)
  const [gear, setGear] = useState<ChatEditGear>("auto");
  const [diffMsgId, setDiffMsgId] = useState<string | null>(null);
  const [scope, setScope] = useState<ChatEditScope>("whole");
  const [rangeStart, setRangeStart] = useState(2);
  const [rangeEnd, setRangeEnd] = useState(5);
  const [locatorQuery, setLocatorQuery] = useState("");
  const [promptInput, setPromptInput] = useState("");
  const [scopeTier, setScopeTier] = useState<AiScopeTier>(DEFAULT_AI_SCOPE_TIER);
  const [activeProposal, setActiveProposal] = useState<AiEditProposal | null>(null);
  const [clarificationHint, setClarificationHint] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "agent",
      agentRole: "director",
      text: "已开启「免询问直出执行」模式：直接说一句话或点下方快捷动作，AI 会自动分析并在时间轴上直接执行（带 10 彩色光标与流光动画），每步自动记入审计回执、随时可一键撤销。",
    },
  ]);
  const [showExternalMep, setShowExternalMep] = useState(false);
  const [externalMepDraft, setExternalMepDraft] = useState("");
  const [externalPreview, setExternalPreview] =
    useState<MepPreviewResult | null>(null);
  const [externalBatch, setExternalBatch] = useState<MepBatchRequest | null>(
    null,
  );
  const [copiedContext, setCopiedContext] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<{ prompt: string; message: string } | null>(null);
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

  const selectedClip = useMemo(
    () => timeline.motionTrack.find((c) => c.id === selectedClipId),
    [timeline.motionTrack, selectedClipId],
  );

  const prefillActions = useMemo(() => {
    const scopePrefix =
      scope === "range"
        ? `在 ${rangeStart}–${rangeEnd} 秒区间内，`
        : scope === "clip" && selectedClip
          ? `针对「${selectedClip.label || selectedClip.id}」，`
          : "";
    return [
      {
        label: "去除停顿",
        prompt: `${scopePrefix}去除全部语气词和长停顿，并磁力无缝衔接`,
      },
      {
        label: "修改字幕",
        prompt:
          scope === "range"
            ? `把 ${rangeStart}–${rangeEnd} 秒的字幕改为「修正后的精准口播文案」`
            : "把第 2–5 秒的字幕改为「修正后的精准口播文案」",
      },
      {
        label: "添加标题",
        prompt: `${scopePrefix}将开场改为 3 秒爆款标题「AI 代码式视频工作台」`,
      },
      {
        label: "科技线条",
        prompt: `${scopePrefix}应用科技线条流程图并切换午夜青主题与科技 BGM`,
      },
      {
        label: "自动配乐",
        prompt: `${scopePrefix}根据当前视频节奏自动匹配免版权 BGM 并裁剪对齐时长`,
      },
      {
        label: "无缝衔接",
        prompt: `${scopePrefix}磁力消除全部空隙并将所有短片首尾无缝衔接`,
      },
    ];
  }, [scope, rangeStart, rangeEnd, selectedClip]);

  const handleSend = async (raw?: string) => {
    const text = (raw ?? promptInput).trim();
    if (!text || sending) return;

    // FR-11: Replying "好" / "确认" approves the most recent pending proposal
    if (/^(好|好的|确认|同意|执行|ok|yes)[。！!]?$/i.test(text)) {
      const pending = [...messages]
        .reverse()
        .find((m) => m.sender === "agent" && m.batch && m.preview?.ok && !m.applied);
      if (pending && pending.batch && pending.preview) {
        setPromptInput("");
        onApproveMepBatch(pending.batch, pending.preview);
        setMessages((prev) =>
          prev.map((m) => (m.id === pending.id ? { ...m, applied: true } : m)),
        );
        return;
      }
    }

    setSending(true);
    setSendError(null);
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

      // Try server-side director chat endpoint first; fall back cleanly to local deterministic planner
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
        if (res.ok) {
          const data = await res.json();
          plannedReply = String(data.summary || "");
          plannedRole = data.agentRole || activeAgent;
          plannedBatch = data.batch || null;
          plannedPreview = data.preview || null;
          handledByServer = true;
        } else if (res.status >= 500) {
          throw new Error(`服务返回 ${res.status}`);
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("服务返回")) {
          // Preserve user's input and show clear retryable error without auto-retrying (F04)
          setPromptInput(text);
          setSendError({ prompt: text, message: `生成编辑方案失败（${err.message}），已保留你的输入，请点击重试。` });
          return;
        }
      }

      if (!handledByServer) {
        const planned = planDirectorPrompt({
          timeline,
          revision,
          agentRole: activeAgent,
          prompt: text,
          selectedClipId,
          scope,
          gear,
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
      const shouldAutoApply =
        autoExecute && Boolean(plannedBatch && plannedPreview?.ok);
      if (shouldAutoApply && plannedBatch && plannedPreview) {
        onApproveMepBatch(plannedBatch, plannedPreview);
      }
      const agentMsg: ChatMessage = {
        id: `a_${Date.now() + 1}`,
        sender: "agent",
        agentRole: plannedRole,
        text: plannedReply,
        batch: plannedBatch,
        preview: plannedPreview,
        applied: shouldAutoApply,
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

  const handleApproveMessage = (msg: ChatMessage) => {
    if (!msg.batch) return;
    // Re-validate against latest timeline & revision before executing
    const freshBatch: MepBatchRequest = {
      ...msg.batch,
      baseRevision: revision,
    };
    const freshPreview = previewMepBatch(timeline, revision, freshBatch);
    if (!freshPreview.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          sender: "agent",
          agentRole: activeAgent,
          text: `方案已过期或校验未通过：${freshPreview.error}`,
        },
      ]);
      return;
    }
    onApproveMepBatch(freshBatch, freshPreview);
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, applied: true } : m)),
    );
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
      setExternalPreview(preview);
      setExternalBatch(preview.ok ? (parsed as MepBatchRequest) : null);
    } catch (err) {
      setExternalBatch(null);
      setExternalPreview({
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
                  if (hit.kind === "motion") onSelectClip(hit.id);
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

      {/* 5 Specialized ClipForge Agents */}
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
            目标：{selectedClip ? `${selectedClip.label || selectedClip.id} (${selectedClip.start.toFixed(1)}s–${selectedClip.end.toFixed(1)}s)` : "未选中片段"}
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
      </div>

      {/* Quick Action Chips: Direct Zero-Confirm Execute when autoExecute is ON */}
      <div className="director-prefill-row">
        <button
          type="button"
          className={
            "director-prefill-pill" + (autoExecute ? " active" : "")
          }
          title={
            autoExecute
              ? "当前：免询问直接执行（点击切换为先预览再确认）"
              : "当前：先预览再确认（点击切换为免询问直接执行）"
          }
          onClick={() => setAutoExecute((v) => !v)}
          style={
            autoExecute
              ? {
                  borderColor: "#30d158",
                  background: "rgba(48, 209, 88, 0.16)",
                  color: "#7ee787",
                }
              : undefined
          }
        >
          {autoExecute ? "⚡ 直出执行" : "👁 方案先行"}
        </button>
        <select
          aria-label="对话修改档位"
          title="FR-34 对话修改档位：小改 / 一段 / 整级 / 自动（默认自动）"
          value={gear}
          onChange={(e) => setGear(e.target.value as ChatEditGear)}
          style={{ fontSize: 11, padding: "2px 6px", borderRadius: 999 }}
        >
          <option value="auto">档位：自动</option>
          <option value="small">档位：小改</option>
          <option value="segment">档位：一段</option>
          <option value="whole">档位：整级</option>
        </select>
        {prefillActions.map((act) => (
          <button
            key={act.label}
            type="button"
            className="director-prefill-pill"
            title={
              autoExecute
                ? "点击立即免询问直接执行"
                : "预填指令到输入框，可修改后再发送"
            }
            onClick={() => {
              if (autoExecute) {
                void handleSend(act.prompt);
              } else {
                setPromptInput(act.prompt);
              }
            }}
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
                    {msg.preview.changes.map((ch) => (
                      <li key={`${ch.opIndex}-${ch.op}`}>
                        <code>{ch.op}</code>
                        <span>{ch.description}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {msg.preview.ok && (
                  <>
                    <div className="director-mep-actions">
                      <button
                        type="button"
                        className="button subtle small"
                        onClick={() =>
                          setDiffMsgId((cur) => (cur === msg.id ? null : msg.id))
                        }
                      >
                        <Code2 size={12} /> {diffMsgId === msg.id ? "收起 Diff" : "看改动 Diff"}
                      </button>
                      {msg.applied ? (
                        <span className="director-mep-applied">
                          <CheckCircle2 size={13} /> 已原子执行并记录审计回执
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="button subtle small"
                            onClick={() => handleCancelProposal(msg.id)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="button primary small"
                            onClick={() => handleApproveMessage(msg)}
                          >
                            <Play size={12} /> 确认应用 ({msg.batch.ops.length} 步)
                          </button>
                        </>
                      )}
                    </div>
                    {diffMsgId === msg.id && msg.preview.nextTimeline && (
                      <pre className="director-code-diff mono">
                        {buildUnifiedDiff(
                          generateCompositionHtml(timeline),
                          generateCompositionHtml(msg.preview.nextTimeline),
                        )
                          .filter((l) => l.kind !== "context")
                          .slice(0, 24)
                          .map((line, idx) => (
                            <div
                              key={idx}
                              className={`diff-line ${line.kind}`}
                            >
                              {line.prefix} {line.text}
                            </div>
                          ))}
                      </pre>
                    )}
                  </>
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
            <span style={{ fontSize: 11 }}>{sendError.message}</span>
            <button
              type="button"
              className="button small"
              onClick={() => void handleSend(sendError.prompt)}
            >
              <RotateCcw size={11} /> 重试
            </button>
          </div>
        </div>
      )}

      {/* FR-11 Plan-First Confirmation Card & FR-13 Clarification Hint */}
      {clarificationHint && (
        <div
          className="small"
          style={{
            padding: "6px 10px",
            marginBottom: 6,
            borderRadius: 8,
            background: "rgba(245,158,11,0.14)",
            color: "#fbbf24",
          }}
        >
          {clarificationHint}
        </div>
      )}

      {activeProposal && activeProposal.status === "awaiting_confirmation" && (
        <div
          data-testid="ai-plan-proposal-card"
          style={{
            padding: "10px 12px",
            marginBottom: 8,
            borderRadius: 10,
            background: "rgba(59,130,246,0.12)",
            border: "1px solid rgba(59,130,246,0.35)",
            fontSize: 12,
          }}
        >
          <div className="row between" style={{ marginBottom: 4 }}>
            <strong>方案先行确认 · v{activeProposal.revision}</strong>
            <span className="muted">档位：{scopeTier}</span>
          </div>
          <p style={{ margin: "0 0 6px" }}>{activeProposal.summary}</p>
          <ul style={{ margin: "0 0 8px", paddingLeft: 16 }}>
            {activeProposal.steps.map((st, idx) => (
              <li key={idx}>
                {st.atSec}s–{st.endSec}s：{st.visualPlan} / {st.musicPlan}
              </li>
            ))}
          </ul>
          <div className="row wrap" style={{ gap: 6 }}>
            <button
              type="button"
              className="button primary small"
              onClick={() => {
                const approved = respondToAiProposal(activeProposal, "好");
                setActiveProposal(approved);
                void handleSend(activeProposal.idea);
              }}
            >
              好，开始执行
            </button>
            <button
              type="button"
              className="button subtle small"
              onClick={() => {
                const note = promptInput.trim() || "节奏再紧凑一点";
                setActiveProposal(respondToAiProposal(activeProposal, note));
                setPromptInput("");
              }}
            >
              按输入框意见改方案
            </button>
            <button
              type="button"
              className="button subtle small"
              onClick={() => setActiveProposal(null)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Prompt Composer */}
      <form
        className="director-composer"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = promptInput.trim();
          if (!trimmed) return;
          const fb = parseTimedFeedback(trimmed);
          if (trimmed.length <= 8 && fb.needsClarification && !/^(好|确认|开始)/.test(trimmed)) {
            setClarificationHint(fb.clarificationPrompt);
          } else {
            setClarificationHint(null);
          }
          void handleSend();
        }}
      >
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder={`向${persona.name}下达剪辑指令（当前档位：${scopeTier}）…`}
        />
        <button
          type="button"
          className="button subtle small"
          title="FR-11 方案先行：先出剪辑方案，确认后再动手"
          disabled={!promptInput.trim()}
          onClick={() => {
            if (!promptInput.trim()) return;
            setClarificationHint(null);
            setActiveProposal(createAiEditProposal(promptInput.trim(), timeline));
          }}
        >
          出方案
        </button>
        <button
          type="submit"
          className="button primary small"
          disabled={!promptInput.trim() || sending}
          aria-label="发送导演指令"
        >
          <Send size={13} />
        </button>
      </form>

      {/* FR-05 & FR-34 AI Scope Tier Selector */}
      <div
        className="row between wrap"
        data-testid="ai-scope-tier-bar"
        style={{ gap: 6, marginTop: 6, marginBottom: 6, fontSize: 11 }}
      >
        <span className="muted">修改档位：</span>
        <div className="row" style={{ gap: 4 }}>
          {(["小改", "一段", "整级", "自动"] as AiScopeTier[]).map((tier) => (
            <button
              key={tier}
              type="button"
              className={scopeTier === tier ? "button primary small" : "button subtle small"}
              onClick={() => setScopeTier(tier)}
            >
              {tier}
            </button>
          ))}
        </div>
      </div>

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
              value={externalMepDraft}
              onChange={(e) => setExternalMepDraft(e.target.value)}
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
              {externalPreview?.ok && externalBatch && (
                <button
                  type="button"
                  className="button primary small"
                  onClick={() => {
                    onApproveMepBatch(externalBatch, externalPreview);
                    setExternalMepDraft("");
                    setExternalPreview(null);
                    setExternalBatch(null);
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

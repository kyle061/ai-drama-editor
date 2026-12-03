import React, { useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Crosshair,
  Play,
  Search,
  Send,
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
  const [locatorQuery, setLocatorQuery] = useState("");
  const [promptInput, setPromptInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "agent",
      agentRole: "director",
      text: "你好，我是 AI 导演团队。直接告诉我剪辑意图（如去语气词、改开场、换配色、配 BGM），我会生成可预演、可撤回的 MEP 原子方案。",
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

  const persona = useMemo(
    () => DIRECTOR_AGENTS.find((a) => a.role === activeAgent) || DIRECTOR_AGENTS[0],
    [activeAgent],
  );

  const locatorHits = useMemo(
    () => locateTimelineTargets(timeline, locatorQuery),
    [timeline, locatorQuery],
  );

  const handleSend = (raw?: string) => {
    const text = (raw ?? promptInput).trim();
    if (!text) return;
    setPromptInput("");
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      sender: "user",
      text,
    };
    const planned = planDirectorPrompt({
      timeline,
      revision,
      agentRole: activeAgent,
      prompt: text,
      selectedClipId,
    });
    const agentMsg: ChatMessage = {
      id: `a_${Date.now() + 1}`,
      sender: "agent",
      agentRole: planned.agentRole,
      text: planned.reply,
      batch: planned.batch,
      preview: planned.preview,
      applied: false,
    };
    setMessages((prev) => [...prev.slice(-14), userMsg, agentMsg]);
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

      {/* Quick Prompt Chips */}
      <div className="director-quick-prompts">
        {persona.quickPrompts.map((qp) => (
          <button
            key={qp}
            type="button"
            className="director-quick-chip"
            onClick={() => handleSend(qp)}
          >
            <Sparkles size={11} />
            <span>{qp}</span>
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
                  <div className="director-mep-actions">
                    {msg.applied ? (
                      <span className="director-mep-applied">
                        <CheckCircle2 size={13} /> 已原子执行并记录审计回执
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="button primary small"
                        onClick={() => handleApproveMessage(msg)}
                      >
                        <Play size={12} /> 批准执行 ({msg.batch.ops.length} 步)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Prompt Composer */}
      <form
        className="director-composer"
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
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
          disabled={!promptInput.trim()}
          aria-label="发送导演指令"
        >
          <Send size={13} />
        </button>
      </form>

      {/* External AI MEP Bridge */}
      <div className="director-mep-bridge">
        <button
          type="button"
          className="button subtle full small"
          onClick={() => setShowExternalMep((v) => !v)}
        >
          <Code2 size={13} />
          {showExternalMep ? "收起外部 AI MEP 桥接" : "外部 AI 助手 MEP 协议桥接"}
        </button>
        {showExternalMep && (
          <div className="director-mep-bridge-body">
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

import { BatchEditor } from "./BatchEditor";
import { OperationTrace } from "./OperationTrace";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  Send,
  Settings2,
  Video,
  Captions,
  Check,
  Circle,
  Eye,
  Pause,
  AlertCircle,
  Loader2,
  Scissors,
  Upload,
} from "lucide-react";
import { api, type Bootstrap } from "./api";
import { emptyConversationOptions, useEditorState } from "./editorState";
import type { Project, ProviderConfig } from "../core/types";
import type {
  ProductionOverview,
  ProductionTask,
  WorkflowState,
} from "../core/workflow";
import type { AssistantReport } from "../core/assistant";
import { formatTimecode } from "../core/time";
import { speechFailure, withoutSubtitlesRequest } from "./conversationRecovery";
import "./editor-conversation.css";

type Receipt = {
  message?: string;
  report?: AssistantReport;
  evidence?: {
    frames: { assetId: string; sourceMs: number; sha256: string }[];
    sampled: boolean;
    audioAnalyzed: boolean;
  };
  usage?: { inputTokens?: number; outputTokens?: number } | null;
};
const states: Record<WorkflowState, string> = {
  pending: "等待开始",
  queued: "已排队",
  running: "处理中",
  waiting_approval: "等待审核",
  succeeded: "已回复",
  failed: "处理失败",
  cancelled: "已取消",
  paused: "已暂停",
};
export function EditorConversation({
  project,
  busy,
  status,
  speechStatus,
  transcriptionEnabled,
  framesAllowed,
  providers,
  onExecute,
  onStarted,
  onSettings,
  onSeek,
  onCaptions,
  onBatch,
  onLocate,
  onImport,
  advanced,
}: {
  project: Project;
  busy: boolean;
  status: Bootstrap["aiTextTasks"]["plan"];
  speechStatus: Bootstrap["aiSpeechTask"];
  transcriptionEnabled: boolean;
  framesAllowed: boolean;
  providers: ProviderConfig[];
  onExecute: (id: string) => void;
  onStarted: (id: string) => void;
  onSettings: (providerId?: string) => void;
  onImport: () => void;
  advanced: boolean;
  onSeek: (assetId: string, sourceMs: number) => void;
  onCaptions: () => void;
  onBatch: (request: unknown) => Promise<Project | undefined>;
  onLocate: (clipId: string, atMs: number) => void;
}) {
  const hasVisual = project.clips.some((c) => c.track === "video");
  const draft = useEditorState((s) => s.conversationDrafts[project.id] || "");
  const setDraft = useEditorState((s) => s.setConversationDraft);
  const options = useEditorState(
    (s) => s.conversationOptions[project.id] || emptyConversationOptions,
  );
  const setOptions = useEditorState((s) => s.setConversationOptions);
  const patchOptions = (patch: Partial<typeof options>) =>
    setOptions(project.id, patch);
  const { subtitles, seconds, language } = options;
  const frames = options.frames ?? framesAllowed;
  const [batchOpen, setBatchOpen] = useState(false);
  const [sending, setSending] = useState(false),
    [error, setError] = useState("");
  const [retryProvider, setRetryProvider] = useState("");
  const messages = useRef<HTMLDivElement>(null);
  const newestMessage = useRef<HTMLElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const query = useQuery({
    queryKey: ["editor-conversation", project.id],
    queryFn: () =>
      api<ProductionOverview>(
        "/production?projectId=" + encodeURIComponent(project.id),
      ),
    refetchInterval: 1000,
  });
  const tasks = (query.data?.tasks || [])
    .filter((t) => t.input.editor?.conversation)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const working = (query.data?.tasks || []).some(
    (t) => t.input.editor && ["pending", "queued", "running"].includes(t.state),
  );
  const latest = tasks.at(-1);
  const prerequisite = !project.clips.length
    ? "media"
    : !status.ready
      ? "plan"
      : subtitles && !speechStatus.ready
        ? "speech"
        : null;
  const invalidSeconds =
    !Number.isInteger(seconds) || seconds < 1 || seconds > 3600;
  const modelLabel = status.ready
    ? `${status.providerName} · ${status.model}`
    : status.message;
  const sendLabel = sending
    ? "正在保存…"
    : working
      ? "正在处理消息"
      : prerequisite === "media"
        ? "导入素材"
        : prerequisite === "plan"
          ? "配置 AI 服务"
          : prerequisite === "speech"
            ? "配置语音识别"
            : "发送给 AI";
  const SendIcon =
    sending || working
      ? Loader2
      : prerequisite === "media"
        ? Upload
        : prerequisite
          ? Settings2
          : Send;

  useEffect(() => {
    if (messages.current && newestMessage.current)
      messages.current.scrollTop = newestMessage.current.offsetTop;
  }, [latest?.id]);
  useEffect(() => {
    if (!advanced) setBatchOpen(false);
  }, [advanced]);

  function useStarter(goal: string) {
    setDraft(project.id, goal);
    composer.current?.focus();
  }

  async function control(task: ProductionTask, action: string) {
    if (sending) return;
    setSending(true);
    setError("");
    try {
      const node = task.steps.find((s) => s.requiresRetry)?.nodeId;
      const speech = node?.startsWith("asr_")
        ? task.input.editor!.transcription
        : undefined;
      const binding =
        speech?.overrides?.[node!] || speech || task.input.editor!;
      const provider = providers.find(
        (p) => p.id === (retryProvider || binding.providerId),
      );
      await api("/production/tasks/" + task.id + "/control", {
        action,
        revision: task.revision,
        ...(action === "retry"
          ? {
              providerId: provider?.id || binding.providerId,
              providerModel: provider?.model || binding.providerModel,
            }
          : {}),
      });
      if (["start", "resume", "retry"].includes(action)) onStarted(task.id);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "操作失败，请核对任务状态",
      );
    } finally {
      await query.refetch();
      setSending(false);
    }
  }
  async function send() {
    if (sending || working || busy) return;
    if (prerequisite === "media") {
      onImport();
      return;
    }
    if (!status.ready) {
      onSettings(status.providerId);
      return;
    }
    if (subtitles && !speechStatus.ready) {
      onSettings(speechStatus.providerId);
      return;
    }
    if (!draft.trim() || invalidSeconds || query.error || query.isPending)
      return;
    setSending(true);
    setError("");
    try {
      const task = await api<ProductionTask>(
        "/production/editor-conversation",
        {
          projectId: project.id,
          requestId: "chat_" + crypto.randomUUID(),
          providerId: status.providerId,
          providerModel: status.model,
          parentTaskId: latest?.id || "",
          inspectFrames: frames && framesAllowed && hasVisual,
          ...(subtitles
            ? {
                transcription: {
                  providerId: speechStatus.providerId,
                  providerModel: speechStatus.model,
                },
              }
            : {}),
          input: {
            autoCut: true,
            subtitles,
            goal: draft,
            durationMs: seconds * 1000,
            language,
          },
        },
      );
      setDraft(project.id, "");
      await query.refetch();
      await api("/production/tasks/" + task.id + "/control", {
        action: "start",
        revision: task.revision,
      });
      onStarted(task.id);
    } catch (cause) {
      setError(
        (cause instanceof Error ? cause.message : "消息未能完成") +
          "；请核对已保存的对话，操作不会自动重发。",
      );
    } finally {
      await query.refetch();
      setSending(false);
    }
  }
  async function continueWithoutSubtitles(task: ProductionTask) {
    if (sending || working || busy) return;
    if (!status.ready) {
      onSettings();
      return;
    }
    setSending(true);
    setError("");
    try {
      const next = await api<ProductionTask>(
        "/production/editor-conversation",
        withoutSubtitlesRequest(
          task,
          status,
          "without-asr_" + crypto.randomUUID(),
          framesAllowed && hasVisual,
        ),
      );
      patchOptions({ subtitles: false });
      await query.refetch();
      await api("/production/tasks/" + next.id + "/control", {
        action: "start",
        revision: next.revision,
      });
      onStarted(next.id);
    } catch (cause) {
      setError(
        (cause instanceof Error ? cause.message : "继续剪辑失败") +
          "；请核对已保存消息，不会自动重发。",
      );
    } finally {
      await query.refetch();
      setSending(false);
    }
  }
  return (
    <section aria-label="AI剪辑对话" className="editor-conversation">
      <div className="conversation-model" data-ready={status.ready}>
        <span className="conversation-model-state" aria-hidden="true" />
        <span className="conversation-model-label" title={modelLabel}>
          {modelLabel}
        </span>
        <button
          className="icon-button"
          type="button"
          aria-label="对话模型设置"
          title="对话模型设置"
          onClick={() => onSettings(status.providerId)}
        >
          <Settings2 size={15} aria-hidden="true" />
        </button>
      </div>
      <div
        ref={messages}
        aria-label="对话记录"
        className="conversation-messages"
      >
        {query.error && (
          <div className="conversation-read-error">
            <p role="alert">对话记录读取失败。</p>
            <button className="button" onClick={() => void query.refetch()}>
              重新读取
            </button>
          </div>
        )}
        {query.isPending && (
          <p role="status" className="conversation-loading">
            <Loader2 size={14} aria-hidden="true" /> 正在读取对话…
          </p>
        )}
        {!query.isPending && !query.error && !tasks.length && (
          <div className="conversation-start">
            <h3>
              {project.clips.length ? "告诉 AI 怎么剪" : "将素材添加到时间线"}
            </h3>
            <p>
              {project.clips.length
                ? "告诉它要保留什么、删去什么。"
                : "素材入轨后，可分析画面、规划剪辑或生成字幕。"}
            </p>
            {project.clips.length > 0 && (
              <div className="conversation-starters">
                {hasVisual && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy || sending || batchOpen}
                    onClick={() =>
                      useStarter(
                        "分析这段视频的画面，告诉我有哪些内容，先不要修改时间线。",
                      )
                    }
                  >
                    <Eye size={15} aria-hidden="true" />
                    分析视频内容
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="button"
                  disabled={busy || sending || batchOpen}
                  onClick={() =>
                    useStarter(
                      `保留核心内容，去掉重复片段，剪成约${seconds}秒；关键事件放不下时先告诉我。`,
                    )
                  }
                >
                  <Scissors size={15} aria-hidden="true" />
                  剪到目标时长
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
        {tasks.map((task) => {
          const result = task.steps.find((s) => s.nodeId === "plan")?.output as
            Receipt | undefined;
          const attempts = task.steps.flatMap((s) =>
            s.attempts.map((a) => ({ ...a, nodeId: s.nodeId })),
          );
          const current = task.steps.find(
            (s) =>
              s.state === "running" ||
              (s.state === "paused" && s.requiresRetry),
          );
          const currentLabel = task.workflow.nodes.find(
            (n) => n.id === current?.nodeId,
          )?.label;
          const asr = task.steps.filter((s) => s.nodeId.startsWith("asr_"));
          const applied = project.history.some(
            (h) => h.assistantTaskId === task.id,
          );
          const retry = task.steps.some((s) => s.requiresRetry);
          return (
            <article
              key={task.id}
              ref={task.id === latest?.id ? newestMessage : undefined}
              className="conversation-message"
              data-state={task.state}
            >
              <p className="conversation-request">
                {task.input.editor!.input.goal}
              </p>
              <p role="status" className="conversation-message-state">
                {applied
                  ? "已应用过此方案"
                  : currentLabel
                    ? `${states[task.state]} · ${currentLabel}`
                    : task.state === "succeeded" && result?.report
                      ? "方案已生成"
                      : states[task.state]}
              </p>
              {task.id === latest?.id &&
                !["succeeded", "cancelled"].includes(task.state) && (
                  <ol
                    className="conversation-task-steps"
                    aria-label="当前任务步骤"
                  >
                    {task.workflow.nodes.map((node) => {
                      const step = task.steps.find((s) => s.nodeId === node.id);
                      const state = step?.state || "pending";
                      const binding = node.id.startsWith("asr_")
                        ? task.input.editor?.transcription?.overrides?.[
                            node.id
                          ] || task.input.editor?.transcription
                        : node.id === "plan"
                          ? task.input.editor
                          : undefined;
                      const Icon =
                        state === "succeeded"
                          ? Check
                          : state === "running"
                            ? Loader2
                            : state === "paused"
                              ? Pause
                              : state === "failed"
                                ? AlertCircle
                                : Circle;
                      return (
                        <li key={node.id} data-state={state}>
                          <Icon size={14} aria-hidden="true" />
                          <div>
                            <span>{node.label}</span>
                            {binding && (
                              <small>
                                {binding.providerId} · {binding.providerModel}
                              </small>
                            )}
                          </div>
                          <span>
                            {state === "succeeded"
                              ? "完成"
                              : state === "running"
                                ? "进行中"
                                : state === "paused"
                                  ? "已暂停"
                                  : state === "failed"
                                    ? "失败"
                                    : state === "cancelled"
                                      ? "已取消"
                                      : "等待"}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              {result?.report && task.state === "succeeded" && !applied && (
                <div className="conversation-preview-action">
                  <button
                    className="button primary"
                    aria-label="执行剪辑方案"
                    aria-describedby={`conversation-preview-${task.id}`}
                    disabled={busy || sending || working}
                    onClick={() => onExecute(task.id)}
                  >
                    <Eye size={16} aria-hidden="true" />
                    <span className="conversation-preview-text">
                      <span>执行剪辑方案</span>
                      <small id={`conversation-preview-${task.id}`}>
                        {result.report.clips.length} 个片段 ·{" "}
                        {formatTimecode(result.report.durationMs)}
                      </small>
                    </span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </div>
              )}
              {result?.message && (
                <p className="conversation-response">
                  {applied && result.report
                    ? result.report.summary
                    : result.message}
                </p>
              )}
              {result?.evidence && (
                <details className="conversation-receipt">
                  <summary>
                    {result.evidence.frames.length
                      ? `实际分析 ${result.evidence.frames.length} 张抽样画面${asr.length ? " · 原声另经ASR识别" : " · 未发送音频"}`
                      : asr.length
                        ? "依据真实ASR与文字 · 未分析画面"
                        : "仅依据文字与已有字幕 · 未分析画面/音频"}
                  </summary>
                  <p className="mt-2 leading-5">
                    抽样不能覆盖所有事件。以下时间来自源素材，点击定位当前时间线中的对应画面。
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {result.evidence.frames.map((f, i) => (
                      <button
                        className="button"
                        key={i}
                        onClick={() => onSeek(f.assetId, f.sourceMs)}
                      >
                        {formatTimecode(f.sourceMs)}
                      </button>
                    ))}
                  </div>
                </details>
              )}
              {asr.length > 0 && (
                <details className="conversation-receipt">
                  <summary>
                    原声识别与字幕 ·{" "}
                    {asr.filter((s) => s.state === "succeeded").length}/
                    {asr.length} 份
                  </summary>
                  <p className="mt-2 leading-5">
                    {applied
                      ? "这些是原始识别结果；已确认的字幕随裁切映射，当前以字幕轨和人工校对为准。"
                      : "识别结果尚未写入工程。剪辑保存时映射到保留片段，已校对字幕继续保留。"}
                  </p>
                  {asr.map((step) => {
                    const receipt = step.output as
                      | {
                          providerId: string;
                          model: string;
                          result: {
                            assetId: string;
                            segments: {
                              startMs: number;
                              endMs: number;
                              text: string;
                            }[];
                            chunks: number;
                            cachedChunks: number;
                          };
                        }
                      | undefined;
                    return (
                      <div key={step.nodeId} className="mt-3">
                        <p>
                          {
                            task.workflow.nodes.find(
                              (n) => n.id === step.nodeId,
                            )?.label
                          }{" "}
                          ·{" "}
                          {step.state === "succeeded"
                            ? "识别结果已保存"
                            : states[step.state]}
                        </p>
                        {receipt && (
                          <>
                            <p className="my-2">
                              {receipt.providerId} · {receipt.model} ·{" "}
                              {receipt.result.chunks} 段，复用缓存{" "}
                              {receipt.result.cachedChunks}{" "}
                              段；Token与费用未返回。
                            </p>
                            <div
                              className="max-h-48 overflow-auto space-y-2"
                              aria-label="真实转写字幕"
                            >
                              {receipt.result.segments.map((s, i) => (
                                <button
                                  key={i}
                                  className="block w-full text-left leading-5 hover:text-[var(--text)]"
                                  onClick={() =>
                                    onSeek(receipt.result.assetId, s.startMs)
                                  }
                                >
                                  {formatTimecode(s.startMs)}–
                                  {formatTimecode(s.endMs)} {s.text}
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </details>
              )}
              {applied && (
                <details className="conversation-receipt">
                  <summary>已保存的原子操作</summary>
                  <OperationTrace
                    operations={
                      project.history.find((h) => h.assistantTaskId === task.id)
                        ?.operations || []
                    }
                    saved
                    onLocate={onLocate}
                  />
                </details>
              )}
              {task.error && (
                <p role="alert" className="warning conversation-error">
                  {task.error}
                </p>
              )}
              {speechFailure(task) && (
                <div className="conversation-recovery">
                  <p>
                    原声识别未完成，尚未生成剪辑方案。可以先跳过字幕，继续画面分析和剪辑；原错误与用量保留。
                  </p>
                  <button
                    className="button primary"
                    disabled={sending || busy || working}
                    onClick={() => void continueWithoutSubtitles(task)}
                  >
                    跳过字幕，继续剪辑
                  </button>
                  <button
                    className="button"
                    disabled={sending}
                    onClick={() =>
                      onSettings(task.input.editor?.transcription?.providerId)
                    }
                  >
                    配置语音识别服务
                  </button>
                </div>
              )}
              <details className="conversation-receipt">
                <summary>执行记录与用量</summary>
                <p className="mt-2 break-words">
                  {task.input.editor!.providerId} ·{" "}
                  {task.input.editor!.providerModel}
                </p>
                <ol className="my-2 space-y-1">
                  {task.steps.map((s) => (
                    <li key={s.nodeId}>
                      {
                        task.workflow.nodes.find((n) => n.id === s.nodeId)
                          ?.label
                      }{" "}
                      · {states[s.state]}
                    </li>
                  ))}
                </ol>
                <p>
                  {result?.usage
                    ? `Token：输入 ${result.usage.inputTokens ?? "未返回"} / 输出 ${result.usage.outputTokens ?? "未返回"}`
                    : "服务尚未返回用量"}{" "}
                  · 费用未定价
                </p>
                {attempts.map((attempt) => {
                  const raw = attempt.receipt as
                    (Receipt & { receipt?: Receipt }) | undefined;
                  const usage = (raw?.receipt || raw)?.usage;
                  return (
                    <p
                      key={attempt.nodeId + attempt.number}
                      className="mt-2 leading-5"
                    >
                      {attempt.nodeId} · 第{attempt.number}次：
                      {attempt.error || "已完成"}；
                      {usage
                        ? `输入 ${usage.inputTokens ?? "未返回"} / 输出 ${usage.outputTokens ?? "未返回"} Token`
                        : "未取得用量回执"}
                      ，费用未定价。
                    </p>
                  );
                })}
              </details>
              <div className="conversation-task-actions">
                {task.state === "pending" && (
                  <button
                    className="button"
                    disabled={sending || busy}
                    onClick={() => void control(task, "start")}
                  >
                    开始此消息
                  </button>
                )}
                {["running", "queued"].includes(task.state) && (
                  <button
                    className="button"
                    disabled={sending}
                    onClick={() => void control(task, "pause")}
                  >
                    暂停处理
                  </button>
                )}
                {task.state === "paused" && (
                  <>
                    <select
                      aria-label="对话重试服务"
                      value={retryProvider}
                      onChange={(e) => setRetryProvider(e.target.value)}
                      disabled={sending}
                    >
                      <option value="">使用原服务</option>
                      {providers
                        .filter(
                          (p) =>
                            p.enabled && p.model.trim() && p.kind !== "video",
                        )
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.model}
                          </option>
                        ))}
                    </select>
                    <button
                      className="button"
                      disabled={sending || busy || working}
                      onClick={() =>
                        void control(task, retry ? "retry" : "resume")
                      }
                    >
                      {retry ? "手动重试此消息" : "继续处理"}
                    </button>
                  </>
                )}
                {["pending", "running", "queued", "paused"].includes(
                  task.state,
                ) && (
                  <button
                    className="button"
                    disabled={sending}
                    onClick={() => void control(task, "cancel")}
                  >
                    取消
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {error && (
        <p className="warning conversation-error" role="alert">
          {error}
        </p>
      )}
      {!batchOpen && (
        <form
          className="conversation-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div className="conversation-draft">
            <label className="sr-only" htmlFor="editor-chat-message">
              向 AI 说明剪辑要求
            </label>
            <textarea
              ref={composer}
              id="editor-chat-message"
              rows={2}
              value={draft}
              maxLength={10000}
              onChange={(e) => setDraft(project.id, e.target.value)}
              placeholder="例如：保留制作过程，剪掉重复片段"
              disabled={sending}
              onKeyDown={(e) => {
                if (
                  (e.ctrlKey || e.metaKey) &&
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <div className="conversation-options">
              {hasVisual && !framesAllowed ? (
                <button
                  type="button"
                  className="conversation-frame-access"
                  onClick={() => onSettings(status.providerId)}
                >
                  <Video size={14} aria-hidden="true" /> 授权画面分析
                </button>
              ) : (
                <label
                  className="conversation-check"
                  title={hasVisual ? undefined : "当前时间线没有视频片段"}
                >
                  <input
                    type="checkbox"
                    checked={frames && framesAllowed && hasVisual}
                    disabled={!hasVisual || sending || working}
                    onChange={(e) => patchOptions({ frames: e.target.checked })}
                  />
                  画面分析
                </label>
              )}
              {transcriptionEnabled && (
                <label className="conversation-check">
                  <input
                    type="checkbox"
                    checked={subtitles}
                    disabled={sending || working}
                    onChange={(e) =>
                      patchOptions({ subtitles: e.target.checked })
                    }
                  />
                  自动字幕
                </label>
              )}
              <label className="conversation-duration">
                时长
                <input
                  aria-label="对话剪辑目标时长（秒）"
                  aria-invalid={invalidSeconds}
                  aria-describedby={
                    invalidSeconds ? "editor-chat-hint" : undefined
                  }
                  type="number"
                  min={1}
                  max={3600}
                  value={seconds}
                  onChange={(e) =>
                    patchOptions({ seconds: Number(e.target.value) })
                  }
                />
                秒
              </label>
            </div>
          </div>
          {subtitles && (
            <details className="conversation-receipt conversation-subtitle-options">
              <summary>字幕设置</summary>
              <label>
                原声语言
                <select
                  aria-label="对话原声语言"
                  value={language}
                  onChange={(e) => patchOptions({ language: e.target.value })}
                  disabled={sending || working}
                >
                  <option value="">自动识别</option>
                  <option value="zh">中文</option>
                  <option value="en">英语</option>
                  <option value="ja">日语</option>
                  <option value="ko">韩语</option>
                  <option value="es">西班牙语</option>
                  <option value="fr">法语</option>
                </select>
              </label>
              <p>
                {speechStatus.ready
                  ? `${speechStatus.providerName} · ${speechStatus.model}`
                  : speechStatus.message}
              </p>
            </details>
          )}
          <div className="conversation-actions">
            <button
              className="button primary"
              type={prerequisite ? "button" : "submit"}
              onClick={prerequisite ? () => void send() : undefined}
              aria-busy={sending || working}
              disabled={
                sending ||
                working ||
                busy ||
                (!prerequisite &&
                  (query.isPending ||
                    !!query.error ||
                    !draft.trim() ||
                    invalidSeconds))
              }
            >
              <SendIcon size={14} aria-hidden="true" />
              {sendLabel}
            </button>
            <button
              className="button"
              type="button"
              aria-label="字幕识别与校对"
              title="字幕识别与校对"
              onClick={onCaptions}
            >
              <Captions size={16} aria-hidden="true" />
            </button>
          </div>
          <p id="editor-chat-hint" className="conversation-hint">
            {invalidSeconds
              ? "目标时长为 1～3600 整数秒。"
              : prerequisite === "speech"
                ? "自动字幕需要配置语音识别服务。"
                : "生成后自动校验并修改时间线。"}
          </p>
        </form>
      )}
      {advanced && (
        <BatchEditor
          project={project}
          busy={busy || sending || working}
          onPrepare={onBatch}
          onOpenChange={setBatchOpen}
        />
      )}
    </section>
  );
}

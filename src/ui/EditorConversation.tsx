import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send, Settings2, Video, Captions } from "lucide-react";
import { api, type Bootstrap } from "./api";
import { useEditorState } from "./editorState";
import type { Project, ProviderConfig } from "../core/types";
import type {
  ProductionOverview,
  ProductionTask,
  WorkflowState,
} from "../core/workflow";
import type { AssistantReport } from "../core/assistant";
import { formatTimecode } from "../core/time";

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
  pending: "消息已保存，等待开始",
  queued: "已排队",
  running: "正在读取素材并请求模型",
  waiting_approval: "等待审核",
  succeeded: "回答已保存",
  failed: "处理失败",
  cancelled: "已取消",
  paused: "已暂停",
};
export function EditorConversation({
  project,
  busy,
  status,
  framesAllowed,
  providers,
  onPreview,
  onSettings,
  onSeek,
  onCaptions,
}: {
  project: Project;
  busy: boolean;
  status: Bootstrap["aiTextTasks"]["plan"];
  framesAllowed: boolean;
  providers: ProviderConfig[];
  onPreview: (id: string) => void;
  onSettings: () => void;
  onSeek: (assetId: string, sourceMs: number) => void;
  onCaptions: () => void;
}) {
  const hasVisual = project.clips.some((c) => c.track === "video");
  const draft = useEditorState((s) => s.conversationDrafts[project.id] || "");
  const setDraft = useEditorState((s) => s.setConversationDraft);
  const [frames, setFrames] = useState(framesAllowed);
  const [seconds, setSeconds] = useState(60);
  const [sending, setSending] = useState(false),
    [error, setError] = useState("");
  const [retryProvider, setRetryProvider] = useState("");
  const end = useRef<HTMLElement>(null);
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
  useEffect(() => {
    end.current?.scrollIntoView({ block: "start" });
  }, [tasks.length, latest?.state]);
  async function control(task: ProductionTask, action: string) {
    if (sending) return;
    setSending(true);
    setError("");
    try {
      const provider = providers.find(
        (p) => p.id === (retryProvider || task.input.editor!.providerId),
      );
      await api("/production/tasks/" + task.id + "/control", {
        action,
        revision: task.revision,
        ...(action === "retry"
          ? {
              providerId: provider?.id || task.input.editor!.providerId,
              providerModel:
                provider?.model || task.input.editor!.providerModel,
            }
          : {}),
      });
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
    if (sending || working || busy || !draft.trim()) return;
    if (!status.ready) {
      onSettings();
      return;
    }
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
          input: {
            autoCut: true,
            subtitles: false,
            goal: draft,
            durationMs: seconds * 1000,
            language: "",
          },
        },
      );
      setDraft(project.id, "");
      await query.refetch();
      await api("/production/tasks/" + task.id + "/control", {
        action: "start",
        revision: task.revision,
      });
    } catch (cause) {
      setError(
        (cause instanceof Error ? cause.message : "消息未能完成") +
          "；请核对下方已保存记录，操作不会自动重发。",
      );
    } finally {
      await query.refetch();
      setSending(false);
    }
  }
  return (
    <section
      aria-label="AI剪辑对话"
      className="editor-conversation flex min-h-0 flex-col gap-3 text-[13px]"
    >
      <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
        <span className="min-w-0 break-words">
          {status.ready
            ? status.providerName + " · " + status.model
            : status.message}
        </span>
        <button
          className="button shrink-0"
          aria-label="对话模型设置"
          onClick={onSettings}
        >
          <Settings2 size={14} />
        </button>
      </div>
      {!tasks.length && (
        <div className="py-5 leading-6 text-[var(--muted)]">
          <p className="mb-2 text-[var(--text)]">和 AI 一起剪辑这条视频</p>
          <p>
            先分析画面，或直接说明想保留的内容。剪辑方案会先预览，确认后再修改时间线。
          </p>
          <button
            className="button mt-3"
            disabled={busy || sending}
            onClick={() =>
              setDraft(
                project.id,
                "分析这段视频的画面，告诉我有哪些内容，先不要修改时间线。",
              )
            }
          >
            先分析视频
          </button>
        </div>
      )}
      {query.error && (
        <p role="alert" className="warning">
          对话记录读取失败。
          <button className="button" onClick={() => void query.refetch()}>
            重新读取
          </button>
        </p>
      )}
      <div
        aria-label="对话记录"
        aria-busy={working}
        className="conversation-messages flex flex-col gap-5"
      >
        {tasks.map((task) => {
          const result = task.steps.find((s) => s.nodeId === "plan")?.output as
            Receipt | undefined;
          const attempts =
            task.steps.find((s) => s.nodeId === "plan")?.attempts || [];
          const applied = project.history.some(
            (h) => h.assistantTaskId === task.id,
          );
          const retry = task.steps.some((s) => s.requiresRetry);
          return (
            <article
              key={task.id}
              ref={task.id === latest?.id ? end : undefined}
              className="min-w-0 border-b border-[var(--line)] pb-4"
            >
              <p className="mb-3 whitespace-pre-wrap break-words rounded-lg bg-[var(--surface)] p-3 leading-6">
                {task.input.editor!.input.goal}
              </p>
              <p role="status" className="mb-2 text-xs text-[var(--muted)]">
                {applied ? "方案曾应用，当前以时间线为准" : states[task.state]}
              </p>
              {result?.message && (
                <p className="whitespace-pre-wrap break-words leading-6">
                  {applied && result.report
                    ? result.report.summary
                    : result.message}
                </p>
              )}
              {result?.evidence && (
                <details className="mt-3 text-xs text-[var(--muted)]">
                  <summary className="cursor-pointer">
                    {result.evidence.frames.length
                      ? `实际分析 ${result.evidence.frames.length} 张抽样画面 · 未发送音频`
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
              {result?.report && task.state === "succeeded" && !applied && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    className="button primary"
                    disabled={busy || sending || working}
                    onClick={() => onPreview(task.id)}
                  >
                    预览剪辑方案
                  </button>
                  <span className="text-xs text-[var(--muted)]">
                    确认后才应用
                  </span>
                </div>
              )}
              {task.error && (
                <p role="alert" className="warning mt-2">
                  {task.error}
                </p>
              )}
              <details className="mt-3 text-xs text-[var(--muted)]">
                <summary className="cursor-pointer">执行记录与用量</summary>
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
                    <p key={attempt.number} className="mt-2 leading-5">
                      第{attempt.number}次：{attempt.error || "已完成"}；
                      {usage
                        ? `输入 ${usage.inputTokens ?? "未返回"} / 输出 ${usage.outputTokens ?? "未返回"} Token`
                        : "未取得用量回执"}
                      ，费用未定价。
                    </p>
                  );
                })}
              </details>
              <div className="mt-2 flex flex-wrap gap-2">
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
                        .filter((p) => p.enabled && p.kind !== "video")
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
      <form
        className="mt-1 flex flex-col gap-3 border-t border-[var(--line)] pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="conversation-options">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={frames && framesAllowed && hasVisual}
              disabled={!framesAllowed || !hasVisual || sending || working}
              onChange={(e) => setFrames(e.target.checked)}
            />
            <Video size={14} />
            分析实际画面
          </label>
          {!framesAllowed && (
            <p className="text-xs leading-5 text-[var(--muted)]">
              需要在App设置授权当前服务接收视频关键帧；也可先进行文字对话。
            </p>
          )}
          <label className="flex items-center justify-between gap-2 text-xs">
            时长（秒）
            <input
              aria-label="对话剪辑目标时长"
              className="w-20"
              type="number"
              min={1}
              max={3600}
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
            />
          </label>
        </div>
        <label className="sr-only" htmlFor="editor-chat-message">
          向AI说明剪辑要求
        </label>
        <textarea
          id="editor-chat-message"
          className="resize-y text-[13px] leading-6"
          rows={3}
          value={draft}
          maxLength={10000}
          onChange={(e) => setDraft(project.id, e.target.value)}
          placeholder="例如：分析视频，保留制作过程，去掉重复片段…"
          disabled={sending}
        />
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
        <div className="conversation-actions">
          <button
            className="button primary"
            type="submit"
            disabled={
              sending ||
              working ||
              busy ||
              query.isPending ||
              !!query.error ||
              !draft.trim() ||
              !Number.isFinite(seconds) ||
              seconds < 1 ||
              seconds > 3600
            }
          >
            <Send size={14} />
            {sending
              ? "正在保存…"
              : working
                ? "正在处理已保存消息"
                : status.ready
                  ? "发送给 AI"
                  : "配置 AI 服务"}
          </button>
          <button
            className="button"
            type="button"
            aria-label="字幕识别与校对"
            onClick={onCaptions}
          >
            <Captions size={16} />
          </button>
        </div>
        <p className="text-xs leading-5 text-[var(--muted)]">
          支持抽样分析与裁切重排；字幕需ASR服务。
        </p>
      </form>
    </section>
  );
}

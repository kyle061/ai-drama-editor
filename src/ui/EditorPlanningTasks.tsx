import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Project, ProviderConfig } from "../core/types";
import type {
  ProductionOverview,
  ProductionTask,
  WorkflowState,
} from "../core/workflow";
import type { AssistantInput, AssistantReport } from "../core/assistant";
import { AssistantReportView } from "./AssistantReportView";

const labels: Record<WorkflowState, string> = {
  pending: "已保存，等待开始",
  queued: "排队中",
  running: "正在生成方案",
  waiting_approval: "等待审核",
  succeeded: "方案已保存，待预览确认",
  failed: "执行失败",
  cancelled: "已取消",
  paused: "已暂停",
};
export function EditorPlanningTasks({
  project,
  requestedTaskId,
  busy,
  providers,
  onPreview,
  onReady,
  onWorkingChange,
  onRestore,
}: {
  project: Project;
  requestedTaskId: string;
  busy: boolean;
  providers: ProviderConfig[];
  onPreview: (taskId: string) => void;
  onReady: (taskId: string) => void;
  onWorkingChange: (working: boolean) => void;
  onRestore: (input: AssistantInput) => void;
}) {
  const query = useQuery({
    queryKey: ["editor-planning-tasks", project.id],
    queryFn: () =>
      api<ProductionOverview>(
        "/production?projectId=" + encodeURIComponent(project.id),
      ),
    refetchInterval: 1000,
  });
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const [retryProvider, setRetryProvider] = useState("");
  const opened = useRef(new Set<string>());
  const tasks =
    query.data?.tasks.filter(
      (t) => !!t.input.editor && !t.input.editor.conversation,
    ) || [];
  const task =
    tasks.find((t) => t.id === (selected || requestedTaskId)) || tasks[0];
  const working = tasks.some((t) =>
    ["running", "queued", "pending"].includes(t.state),
  );
  useEffect(() => {
    onWorkingChange(working);
    return () => onWorkingChange(false);
  }, [working, onWorkingChange]);
  useEffect(() => {
    if (requestedTaskId) {
      setSelected(requestedTaskId);
      void query.refetch();
    }
  }, [requestedTaskId]);
  useEffect(() => {
    if (
      task?.id === requestedTaskId &&
      task.state === "succeeded" &&
      !busy &&
      !opened.current.has(task.id)
    ) {
      opened.current.add(task.id);
      onReady(task.id);
    }
  }, [task?.id, task?.state, requestedTaskId, busy, onReady]);
  useEffect(() => {
    setRetryProvider("");
    setError("");
  }, [task?.id]);
  async function control(action: string) {
    if (!task || pending) return;
    setPending(true);
    setError("");
    try {
      await api("/production/tasks/" + task.id + "/control", {
        action,
        revision: task.revision,
        ...(action === "retry"
          ? {
              providerId: retryProvider || task.input.editor!.providerId,
              providerModel:
                providers.find(
                  (p) =>
                    p.id === (retryProvider || task.input.editor!.providerId),
                )?.model || task.input.editor!.providerModel,
            }
          : {}),
      });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "操作失败，请刷新任务状态",
      );
    } finally {
      await query.refetch();
      setPending(false);
    }
  }
  const result = task?.steps.find((s) => s.nodeId === "plan")?.output as
    | {
        report?: AssistantReport;
        model?: string;
        providerId?: string;
        usage?: { inputTokens?: number; outputTokens?: number } | null;
      }
    | undefined;
  const applied =
    task && project.history.some((h) => h.assistantTaskId === task.id);
  const needsRetry = task?.steps.some((s) => s.requiresRetry);
  if (query.isPending)
    return (
      <p role="status" className="muted small">
        正在读取已保存的剪辑任务…
      </p>
    );
  if (query.error)
    return (
      <p role="alert" className="warning">
        剪辑任务读取失败。
        <button className="button" onClick={() => void query.refetch()}>
          重新读取
        </button>
      </p>
    );
  if (!task) return null;
  return (
    <section className="assistant-run" aria-label="已保存的剪辑任务">
      <h3>剪辑任务</h3>
      <label>
        任务记录
        <select
          aria-label="选择剪辑任务"
          value={task.id}
          disabled={pending}
          onChange={(e) => setSelected(e.target.value)}
        >
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {new Date(t.createdAt).toLocaleString("zh-CN")} ·{" "}
              {t.input.editor!.input.goal.slice(0, 40)}
            </option>
          ))}
        </select>
      </label>
      <p role="status">
        {applied ? "曾应用到工程，当前以时间线为准" : labels[task.state]}
      </p>
      <p className="small muted">
        服务：{result?.providerId || task.input.editor?.providerId}
        {" · " + (result?.model || task.input.editor?.providerModel)}
      </p>
      {result && (
        <p className="small muted">
          {result.usage
            ? `Token：输入 ${result.usage.inputTokens ?? "未返回"} / 输出 ${result.usage.outputTokens ?? "未返回"}`
            : "服务未返回 Token 用量"}
          {" · 费用未定价，以服务账单为准"}
        </p>
      )}
      <details
        open={["running", "queued", "paused", "failed"].includes(task.state)}
      >
        <summary>
          执行步骤 · {task.steps.filter((s) => s.state === "succeeded").length}/
          {task.steps.length}
        </summary>
        <ol className="assistant-stages">
          {task.steps.map((s) => (
            <li key={s.nodeId}>
              <strong>
                {task.workflow.nodes.find((n) => n.id === s.nodeId)?.label} ·{" "}
                {s.state === "succeeded" ? "已完成" : labels[s.state]}
              </strong>
              {s.error && <span>{s.error}</span>}
            </li>
          ))}
        </ol>
      </details>
      {task.error && (
        <p role="alert" className="warning">
          {task.error}
        </p>
      )}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {(needsRetry || task.state === "failed") && (
        <p className="small muted">
          已完成步骤和回执保留。请先核对失败原因，再选择重试；不会自动重复请求模型。
        </p>
      )}
      <div className="row wrap">
        {task.state === "pending" && (
          <button
            className="button"
            disabled={pending || busy}
            onClick={() => void control("start")}
          >
            开始已保存任务
          </button>
        )}
        {["running", "queued"].includes(task.state) && (
          <button
            className="button"
            disabled={pending || busy}
            onClick={() => void control("pause")}
          >
            暂停任务
          </button>
        )}
        {task.state === "paused" && !needsRetry && (
          <button
            className="button"
            disabled={pending || busy}
            onClick={() => void control("resume")}
          >
            恢复任务
          </button>
        )}
        {(needsRetry || task.state === "failed") && task.retryCount < 3 && (
          <>
            <label>
              重试模型服务
              <select
                aria-label="重试剪辑模型服务"
                value={retryProvider || task.input.editor?.providerId}
                disabled={pending || busy}
                onChange={(e) => setRetryProvider(e.target.value)}
              >
                {providers
                  .filter((p) => p.enabled && p.model)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))}
              </select>
            </label>
            <button
              className="button"
              disabled={pending || busy}
              onClick={() => void control("retry")}
            >
              重试失败步骤
            </button>
          </>
        )}
        {!["succeeded", "cancelled"].includes(task.state) && (
          <button
            className="button"
            disabled={pending || busy}
            onClick={() => void control("cancel")}
          >
            取消任务
          </button>
        )}
        {task.state === "succeeded" && (
          <button
            className="button primary"
            disabled={pending || busy || !!applied}
            onClick={() => onPreview(task.id)}
          >
            {applied ? "已有应用记录" : "预览已保存方案"}
          </button>
        )}
        <button
          className="button"
          disabled={pending || busy}
          onClick={() => onRestore(task.input.editor!.input)}
        >
          使用此目标
        </button>
      </div>
      {result?.report && (
        <details>
          <summary>查看完整方案</summary>
          <AssistantReportView compact report={result.report} />
        </details>
      )}
      <details>
        <summary>任务日志 · {task.logs.length}</summary>
        <ol>
          {task.logs.slice(-15).map((l) => (
            <li key={l.sequence}>
              {new Date(l.at).toLocaleTimeString("zh-CN")} · {l.message}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

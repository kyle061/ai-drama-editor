import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Clock3,
  Download,
  GitBranch,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Workflow,
} from "lucide-react";
import type { Project } from "../core/types";
import type {
  ProductionOverview,
  ProductionTask,
  WorkflowDefinition,
  WorkflowState,
} from "../core/workflow";
import { api } from "./api";

const labels: Record<WorkflowState, string> = {
  pending: "待开始",
  queued: "排队中",
  running: "执行中",
  waiting_approval: "等待审核",
  succeeded: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
  paused: "已暂停",
};
const stamp = (value: string) =>
  new Date(value).toLocaleTimeString("zh-CN", { hour12: false });
function StateIcon({ state }: { state: WorkflowState }) {
  if (state === "running") return <Loader2 className="spin" size={17} />;
  if (state === "succeeded") return <CheckCircle2 size={17} />;
  if (state === "waiting_approval") return <Clock3 size={17} />;
  if (state === "paused") return <Pause size={17} />;
  return <Circle size={17} />;
}

export function ProductionPage({ project }: { project: Project | null }) {
  const [selected, setSelected] = useState("");
  const [templateKey, setTemplateKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [definitionText, setDefinitionText] = useState("");
  const query = useQuery({
    queryKey: ["production", project?.id],
    queryFn: () =>
      api<ProductionOverview>(
        "/production" +
          (project ? "?projectId=" + encodeURIComponent(project.id) : ""),
      ),
    refetchInterval: 1500,
  });
  const data = query.data;
  const template =
    data?.templates.find((d) => d.id + ":" + d.version === templateKey) ||
    data?.templates[0];
  const task = data?.tasks.find((t) => t.id === selected) || data?.tasks[0];
  const perform = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "请求失败，请刷新任务状态后重试",
      );
    } finally {
      await query.refetch();
      setBusy(false);
    }
  };
  const create = () =>
    perform(async () => {
      if (!project || !template) return;
      const saved = await api<ProductionTask>("/production/tasks", {
        projectId: project.id,
        workflowId: template.id,
        version: template.version,
        requestId: crypto.randomUUID(),
      });
      setSelected(saved.id);
      await api("/production/tasks/" + saved.id + "/control", {
        action: "start",
        revision: saved.revision,
      });
    });
  const control = (action: string, nodeId?: string) =>
    perform(async () => {
      if (!task) return;
      await api("/production/tasks/" + task.id + "/control", {
        action,
        revision: task.revision,
        ...(nodeId ? { nodeId } : {}),
      });
    });
  const saveTemplate = () =>
    perform(async () => {
      const parsed: unknown = JSON.parse(definitionText);
      const saved = await api<WorkflowDefinition>(
        "/production/templates",
        parsed,
      );
      setTemplateKey(saved.id + ":" + saved.version);
      setEditing(false);
    });
  const editTemplate = (copy: boolean) => {
    if (!template) return;
    const latest = Math.max(
      ...(data?.templates
        .filter((d) => d.id === template.id)
        .map((d) => d.version) || [template.version]),
    );
    setDefinitionText(
      JSON.stringify(
        {
          ...template,
          id: copy ? "" : template.id,
          version: copy ? 1 : latest + 1,
          name: copy ? template.name + "（副本）" : template.name,
        },
        null,
        2,
      ),
    );
    setEditing(true);
    setError("");
  };
  const report = task?.steps.find(
    (s) =>
      task.workflow.nodes.find((n) => n.id === s.nodeId)?.kind === "report" &&
      s.state === "succeeded",
  );
  const download = () => {
    if (!task) return;
    const file = new Blob([JSON.stringify(task, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = task.id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="content-page production-page">
      <div className="page-heading">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs text-[var(--muted)]">
            <Workflow size={15} /> AI AUTO PRODUCTION{" "}
            <span className="production-tag">PHASE A</span>
          </div>
          <h1>自动化生产中心</h1>
          <p className="muted">
            把每一步保存下来，让任务可以审核、暂停和继续。
          </p>
        </div>
        <button
          className="button"
          onClick={() => void query.refetch()}
          disabled={busy}
        >
          <RefreshCw size={16} />
          刷新
        </button>
      </div>
      {(error || query.error) && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-400/30 bg-red-400/5 p-4 text-sm text-red-200"
        >
          {error ||
            (query.error instanceof Error
              ? query.error.message
              : "无法读取工作流")}
        </div>
      )}
      <section className="mb-6 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="mb-1 text-base font-semibold">从工程就绪检查开始</h2>
            <p className="text-sm text-[var(--muted)]">
              读取工程 → 并行检查 EDL 与素材 → 人工审核 → 保存报告
            </p>
          </div>
          <span className="production-tag">
            本地执行 · 不调用模型 · 费用 ¥0
          </span>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-64 flex-1 flex-col gap-2 text-xs text-[var(--muted)]">
            工作流模板
            <select
              aria-label="工作流模板"
              value={template ? template.id + ":" + template.version : ""}
              disabled={busy || !data}
              onChange={(e) => setTemplateKey(e.target.value)}
            >
              {data?.templates.map((d) => (
                <option
                  key={d.id + ":" + d.version}
                  value={d.id + ":" + d.version}
                >
                  {d.name} · v{d.version}
                </option>
              ))}
            </select>
          </label>
          <div className="min-w-48 flex-1 text-sm">
            <span className="mb-2 block text-xs text-[var(--muted)]">
              当前工程
            </span>
            <strong>{project?.name || "先从项目页打开一个工程"}</strong>
          </div>
          <button
            className="button primary"
            disabled={busy || !project || !template || !!query.error}
            onClick={() => void create()}
          >
            {busy ? <Loader2 className="spin" /> : <Plus />}新建并运行
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[var(--muted)]">
          <p className="grow">
            {template?.description || "正在读取已保存模板…"}
          </p>
          <button
            className="button"
            disabled={!template || busy}
            onClick={() => editTemplate(true)}
          >
            复制模板
          </button>
          <button
            className="button"
            disabled={!template || busy}
            onClick={() => editTemplate(false)}
          >
            编辑新版本
          </button>
        </div>
        {editing && (
          <div className="mt-5 border-t border-[var(--line)] pt-4">
            <label
              className="mb-2 block text-sm font-semibold"
              htmlFor="workflow-definition"
            >
              模板定义
            </label>
            <p className="mb-3 text-xs text-[var(--muted)]">
              可修改名称、节点、依赖与超时。保存会校验 DAG
              和可用能力；已有任务始终使用创建时的版本。
            </p>
            <textarea
              id="workflow-definition"
              className="min-h-64 w-full font-mono text-xs"
              value={definitionText}
              onChange={(e) => setDefinitionText(e.target.value)}
              disabled={busy}
              spellCheck={false}
            />
            <div className="mt-3 flex justify-end gap-2">
              <button
                className="button"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                取消
              </button>
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void saveTemplate()}
              >
                保存模板
              </button>
            </div>
          </div>
        )}
      </section>
      <div className="production-layout">
        <aside className="production-history rounded-xl border border-[var(--line)] bg-[var(--panel)]">
          <div className="border-b border-[var(--line)] p-4">
            <h2 className="text-sm font-semibold">
              生产任务{" "}
              <span className="ml-1 text-[var(--muted)]">
                {data?.tasks.length || 0}
              </span>
            </h2>
          </div>
          {query.isPending ? (
            <p className="p-4 text-sm text-[var(--muted)]">正在读取任务…</p>
          ) : !data?.tasks.length ? (
            <div className="p-5 text-sm leading-7 text-[var(--muted)]">
              还没有生产任务。选择当前工程，运行第一份检查；执行记录会保留在本地。
            </div>
          ) : (
            data.tasks.map((t) => (
              <button
                key={t.id}
                className={
                  "production-task " + (task?.id === t.id ? "selected" : "")
                }
                aria-pressed={task?.id === t.id}
                onClick={() => setSelected(t.id)}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <strong className="text-sm">{t.workflow.name}</strong>
                  <span className={"production-state " + t.state}>
                    {labels[t.state]}
                  </span>
                </div>
                <p className="text-xs text-[var(--muted)]">
                  {new Date(t.createdAt).toLocaleString("zh-CN")} · v
                  {t.workflow.version}
                </p>
              </button>
            ))
          )}
        </aside>
        <section className="min-w-0 rounded-xl border border-[var(--line)] bg-[var(--panel)]">
          {!task ? (
            <div className="flex min-h-80 flex-col items-center justify-center gap-3 p-6 text-center text-[var(--muted)]">
              <GitBranch size={32} />
              <h2 className="text-base font-semibold text-[var(--text)]">
                每一步都有记录
              </h2>
              <p className="max-w-md text-sm leading-7">
                这里会显示真实节点、依赖、执行结果与日志。当前阶段只检查工程，不生成视频或修改时间线。
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] p-5">
                <div>
                  <div className="flex items-center gap-3">
                    <h2 className="text-base font-semibold">
                      {task.workflow.name}
                    </h2>
                    <span className={"production-state " + task.state}>
                      {labels[task.state]}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-[var(--muted)]">
                    工程版本 {task.input.projectRevision} · 已完成{" "}
                    {task.steps.filter((s) => s.state === "succeeded").length}/
                    {task.steps.length} 步 · 本地检查 ¥0
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {task.state === "pending" && (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => void control("start")}
                    >
                      <Play />
                      开始
                    </button>
                  )}
                  {["running", "queued", "waiting_approval"].includes(
                    task.state,
                  ) && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => void control("pause")}
                    >
                      <Pause />
                      暂停
                    </button>
                  )}
                  {task.state === "paused" && (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => void control("resume")}
                    >
                      <Play />
                      恢复
                    </button>
                  )}
                  {task.state === "failed" && task.retryCount < 3 && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => void control("retry")}
                    >
                      <RefreshCw />
                      重试失败节点
                    </button>
                  )}
                  {!["succeeded", "cancelled"].includes(task.state) && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => void control("cancel")}
                    >
                      <Square />
                      取消
                    </button>
                  )}
                  <button className="button" onClick={download}>
                    <Download />
                    下载记录
                  </button>
                </div>
              </div>
              {task.error && (
                <div
                  role="status"
                  className="m-5 rounded-lg border border-amber-300/25 p-4 text-sm text-amber-200"
                >
                  {task.error}
                </div>
              )}
              <div className="production-nodes p-5" aria-label="工作流节点">
                {task.workflow.nodes.map((n, i) => {
                  const s = task.steps[i];
                  return (
                    <div className={"production-node " + s.state} key={n.id}>
                      <div className="flex items-center gap-3">
                        <span className="production-node-icon">
                          <StateIcon state={s.state} />
                        </span>
                        <div className="grow">
                          <h3 className="text-sm font-semibold">{n.label}</h3>
                          <p className="mt-1 text-xs text-[var(--muted)]">
                            {n.needs.length
                              ? "依赖：" +
                                n.needs
                                  .map(
                                    (id) =>
                                      task.workflow.nodes.find(
                                        (v) => v.id === id,
                                      )?.label || id,
                                  )
                                  .join("、")
                              : "起始节点"}{" "}
                            ·{" "}
                            {n.kind === "approval"
                              ? "人工确认，不自动过期"
                              : `${n.timeoutMs / 1000} 秒执行超时`}
                          </p>
                        </div>
                        <span className={"production-state " + s.state}>
                          {labels[s.state]}
                        </span>
                      </div>
                      {(s.output !== undefined ||
                        s.error ||
                        s.attempts.length > 0) && (
                        <details className="mt-3 pl-10">
                          <summary className="cursor-pointer text-xs text-[var(--muted)]">
                            执行记录
                            {s.attempts.length > 0
                              ? " · " + s.attempts.length + " 次尝试"
                              : ""}
                          </summary>
                          {s.error && (
                            <p className="mt-2 text-xs text-red-200">
                              {s.error}
                            </p>
                          )}
                          {s.output !== undefined && (
                            <pre className="production-json mt-3 rounded-md p-3 text-xs">
                              {JSON.stringify(s.output, null, 2)}
                            </pre>
                          )}
                        </details>
                      )}
                      {s.state === "waiting_approval" &&
                        task.state === "waiting_approval" && (
                          <div className="mt-4 rounded-lg border border-[var(--mint)]/25 bg-[var(--mint)]/5 p-4">
                            <p className="mb-3 text-sm">
                              请展开前置节点检查结果，审核后继续。批准只保存本次工程检查报告，不修改工程。
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <button
                                className="button"
                                disabled={busy}
                                onClick={() => void control("reject", n.id)}
                              >
                                拒绝并结束
                              </button>
                              <button
                                className="button primary"
                                disabled={busy}
                                onClick={() => void control("approve", n.id)}
                              >
                                <Check />
                                批准并继续
                                <ArrowRight size={15} />
                              </button>
                            </div>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
              {report && (
                <div className="mx-5 mb-5 rounded-lg border border-[var(--mint)]/25 p-4">
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--mint)]">
                    <CheckCircle2 size={17} />
                    检查报告已保存
                  </div>
                  <p className="text-sm leading-6 text-[var(--muted)]">
                    包含当前工程版本、EDL
                    校验、素材检查和审核记录。检查完成不代表已生成视频或通过成片质量验收。
                  </p>
                </div>
              )}
              <div className="border-t border-[var(--line)] p-5">
                <h3 className="mb-3 text-sm font-semibold">执行日志</h3>
                <ol
                  className="max-h-64 space-y-2 overflow-y-auto"
                  aria-label="执行日志"
                >
                  {task.logs.map((l) => (
                    <li
                      key={l.sequence}
                      className="flex gap-3 text-xs leading-6"
                    >
                      <time className="shrink-0 font-mono text-[var(--muted)]">
                        {stamp(l.at)}
                      </time>
                      <span>{l.message}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

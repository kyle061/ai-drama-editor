import { useMemo, useState } from "react";
import type { AssistantProgress } from "../core/assistant";
import type { OperationExecution } from "../core/operationExecution";
import type { OperationPreview } from "../core/edl";
import type { AtomicOperationRecord, Project } from "../core/types";

export type AiEngineLogLevel = "info" | "success" | "error";

export interface AiEngineLogEntry {
  id: string;
  at: string;
  level: AiEngineLogLevel;
  source: "execution" | "plan" | "receipt" | "error";
  message: string;
  detail?: string;
}

export interface AiEngineLogSource {
  project: Project;
  operation?: OperationPreview | null;
  execution?: OperationExecution | null;
  completedOperation?: AtomicOperationRecord;
  assistantProgress?: AssistantProgress[];
  assistantError?: string;
}

const operationLabel = (operation: AtomicOperationRecord) =>
  operation.operationType || "编辑操作";

export function deriveAiEngineLog(source: AiEngineLogSource): AiEngineLogEntry[] {
  const { project } = source;
  const entries: AiEngineLogEntry[] = [];
  for (const plan of project.plans) {
    entries.push({
      id: `plan:${plan.id}`,
      at: plan.createdAt,
      level: plan.invalidated ? "error" : "info",
      source: "plan",
      message: plan.invalidated ? "剪辑方案已失效" : "已生成剪辑方案",
      detail: plan.summary,
    });
    if (plan.quality) {
      entries.push({
        id: `plan-quality:${plan.id}`,
        at: plan.createdAt,
        level: plan.quality.canConfirm ? "success" : "error",
        source: "plan",
        message: "方案校验完成",
        detail: plan.quality.summary,
      });
    }
    for (const step of plan.steps.filter((item) => item.error)) {
      entries.push({
        id: `plan-step-error:${plan.id}:${step.id}`,
        at: plan.createdAt,
        level: "error",
        source: "error",
        message: `方案步骤失败 · ${step.targetLabel}`,
        detail: step.error,
      });
    }
  }
  for (const history of project.history) {
    entries.push({
      id: `receipt:${history.id}`,
      at: history.at,
      level: "success",
      source: "receipt",
      message: history.label || "编辑已保存",
      detail: history.impact,
    });
    for (const operation of history.operations || []) {
      entries.push({
        id: `receipt:${history.id}:${operation.operationId}`,
        at: history.at,
        level: "success",
        source: "receipt",
        message: `已保存 · ${operationLabel(operation)}`,
        detail: operation.targetId,
      });
    }
  }
  const execution = source.execution;
  if (execution) {
    entries.push({
      id: `execution:${execution.id}:${execution.version}:${execution.state}`,
      at: project.updatedAt,
      level: execution.state === "failed" ? "error" : "info",
      source: execution.state === "failed" ? "error" : "execution",
      message: `执行 ${execution.cursor}/${execution.total} · ${execution.state}`,
      detail: execution.error,
    });
    for (const [index, operation] of (source.operation?.operations || [])
      .slice(0, execution.cursor)
      .entries()) {
      entries.push({
        id: `execution-step:${execution.id}:${index}`,
        at: project.updatedAt,
        level: "success",
        source: "execution",
        message: `执行步骤 ${index + 1}/${execution.total} · ${operationLabel(
          operation,
        )}`,
        detail: operation.targetId,
      });
    }
  }
  if (source.completedOperation) {
    entries.push({
      id: `completed:${source.completedOperation.operationId}`,
      at: project.updatedAt,
      level: "success",
      source: "receipt",
      message: `已收到编辑回执 · ${operationLabel(source.completedOperation)}`,
      detail: source.completedOperation.targetId,
    });
  }
  for (const progress of source.assistantProgress || []) {
    entries.push({
      id: `assistant:${progress.stage}:${progress.detail}`,
      at: project.updatedAt,
      level: progress.stage === "ready" ? "success" : "info",
      source: "execution",
      message: progress.detail,
      detail: progress.provider || progress.model,
    });
  }
  if (project.saveError) {
    entries.push({
      id: "error:save",
      at: project.updatedAt,
      level: "error",
      source: "error",
      message: "工程保存失败",
      detail: project.saveError,
    });
  }
  for (const job of project.jobs.filter((item) => item.error)) {
    entries.push({
      id: `error:job:${job.id}`,
      at: job.updatedAt,
      level: "error",
      source: "error",
      message: `任务失败 · ${job.kind}`,
      detail: job.error,
    });
  }
  if (source.assistantError) {
    entries.push({
      id: "error:assistant",
      at: project.updatedAt,
      level: "error",
      source: "error",
      message: "AI 剪辑失败",
      detail: source.assistantError,
    });
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
}

export function AiEngineLogPanel(source: AiEngineLogSource) {
  const [open, setOpen] = useState(true);
  const entries = useMemo(
    () => deriveAiEngineLog(source).slice(-80).reverse(),
    [source],
  );
  return (
    <details
      className="ai-engine-log-panel"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span>AI 引擎实时日志</span>
        <em>{entries.length}</em>
      </summary>
      <div className="ai-engine-log-list" aria-live="polite">
        {entries.length ? (
          entries.map((entry) => (
            <article className={`ai-engine-log-entry ${entry.level}`} key={entry.id}>
              <time dateTime={entry.at}>
                {new Date(entry.at).toLocaleTimeString("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </time>
              <div>
                <strong>{entry.message}</strong>
                {entry.detail && <span>{entry.detail}</span>}
              </div>
            </article>
          ))
        ) : (
          <p className="muted">等待真实引擎事件</p>
        )}
      </div>
    </details>
  );
}


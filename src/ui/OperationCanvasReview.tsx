import type { OperationPreview } from "../core/edl";
import type { AtomicOperationRecord } from "../core/types";
import { Check, Crosshair, X } from "lucide-react";
import { formatTimecode } from "../core/time";
import {
  operationNames,
  operationTarget,
  OperationTrace,
} from "./OperationTrace";
import { AssistantReportView } from "./AssistantReportView";
import { createPortal } from "react-dom";

export type StepApprovalOptions = { automatic: boolean; seconds: number };
export function ApprovalOptions({
  value,
  onChange,
  disabled = false,
}: {
  value: StepApprovalOptions;
  onChange: (value: StepApprovalOptions) => void;
  disabled?: boolean;
}) {
  return (
    <div className="canvas-approval-options">
      <label>
        <input
          type="checkbox"
          checked={value.automatic}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, automatic: e.target.checked })}
        />
        自动审批每一步
      </label>
      <label>
        等待
        <input
          aria-label="自动审批等待秒数"
          type="number"
          min={1}
          max={60}
          value={value.seconds}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...value, seconds: Number(e.target.value) })
          }
        />
        秒
      </label>
    </div>
  );
}

export function CanvasOperationHint({
  operation,
  applied = false,
  count,
  total,
  compact = false,
}: {
  operation: AtomicOperationRecord;
  applied?: boolean;
  count: number;
  total: number;
  compact?: boolean;
}) {
  const { before, after, cue, at } = operationTarget(operation, [], applied);
  return (
    <div
      className={"canvas-operation-hint" + (applied ? " applied" : "")}
      role="status"
      aria-label={applied ? "真实执行效果" : "画布下一步提示"}
    >
      <span className="canvas-hint-icon">
        {applied ? <Check size={17} /> : <Crosshair size={17} />}
      </span>
      <div>
        <strong>
          {applied ? "已执行" : "下一步"} ·{" "}
          {operationNames[operation.operationType] || operation.operationType}
        </strong>
        <p>
          {at !== undefined && <span>{formatTimecode(at)} · </span>}
          {count} / {total}
        </p>
        {!compact &&
          before &&
          after &&
          (before.sourceInMs !== after.sourceInMs ||
            before.sourceOutMs !== after.sourceOutMs) && (
            <p>
              源 {formatTimecode(before.sourceInMs)}–
              {formatTimecode(before.sourceOutMs)} →{" "}
              {formatTimecode(after.sourceInMs)}–
              {formatTimecode(after.sourceOutMs)}
            </p>
          )}
        {cue && !compact && <p>{cue.text}</p>}
      </div>
    </div>
  );
}

export function OperationCanvasReview({
  preview,
  busy,
  error,
  invalid,
  options,
  onOptions,
  onCancel,
  onConfirm,
  onLocate,
  detailsHost,
}: {
  preview: OperationPreview;
  busy: boolean;
  error: string;
  invalid: boolean;
  options: StepApprovalOptions;
  onOptions: (options: StepApprovalOptions) => void;
  onCancel: () => void;
  onConfirm: () => void;
  onLocate: (clipId: string, atMs: number) => void;
  detailsHost: HTMLElement | null;
}) {
  return (
    <section className="canvas-review" aria-label="画布方案审阅">
      <div className="canvas-review-heading">
        <div>
          <strong>
            {preview.readOnly ? "当前时间线无需修改" : "审阅本次剪辑"}
          </strong>
          <p>
            {formatTimecode(preview.before.durationMs)} →{" "}
            {formatTimecode(preview.after.durationMs)} ·{" "}
            {preview.operations.length} 项操作
          </p>
        </div>
        <button
          className="icon-button"
          aria-label="关闭画布方案"
          disabled={busy}
          onClick={onCancel}
        >
          <X size={16} />
        </button>
      </div>
      {detailsHost &&
        createPortal(
          <section className="canvas-plan-details" aria-label="完整方案与变化">
            <h2>完整方案与变化</h2>
            {preview.assistantReport && (
              <AssistantReportView report={preview.assistantReport} />
            )}
            <OperationTrace
              operations={preview.operations}
              clips={[...preview.before.clips, ...preview.after.clips]}
              onLocate={onLocate}
            />
            {preview.changes.map((c, i) => (
              <p key={i}>
                {c.target}：{c.before} → {c.after}
              </p>
            ))}
            {preview.warnings.map((w, i) => (
              <p key={i} className="warning">
                {w}
              </p>
            ))}
          </section>,
          detailsHost,
        )}
      {!preview.readOnly && preview.executionAvailable && (
        <ApprovalOptions value={options} onChange={onOptions} disabled={busy} />
      )}
      <div className="canvas-review-actions">
        <span>
          {preview.readOnly ? "未修改工程" : "每步先标注位置，否决后暂停并修订"}
        </span>
        <button className="button" disabled={busy} onClick={onCancel}>
          {preview.readOnly ? "完成" : "否决方案"}
        </button>
        {!preview.readOnly && (
          <button
            className="button primary"
            disabled={
              busy ||
              invalid ||
              !Number.isInteger(options.seconds) ||
              options.seconds < 1 ||
              options.seconds > 60
            }
            onClick={onConfirm}
          >
            {busy
              ? "处理中…"
              : preview.executionAvailable
                ? "批准方案并开始"
                : "确认整批应用"}
          </button>
        )}
      </div>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

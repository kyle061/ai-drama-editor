import type { OperationPreview } from "../core/edl";
import type { AtomicOperationRecord } from "../core/types";
import { Check, Crosshair, Play, X } from "lucide-react";
import { formatTimecode } from "../core/time";
import {
  operationNames,
  operationTarget,
  OperationTrace,
} from "./OperationTrace";
import { AssistantReportView } from "./AssistantReportView";
import { createPortal } from "react-dom";
import { useMemo } from "react";

export function openingTitlePreviewCue(preview: OperationPreview) {
  const target = preview.operations.find(
    ({ operationType }) =>
      operationType === "addCue" || operationType === "updateCue",
  );
  return preview.after.cues.find(({ id }) => id === target?.targetId);
}

function removedPauses(preview: OperationPreview) {
  const sourceClips = new Map(
    preview.before.clips.map((clip) => [clip.id, clip]),
  );
  return preview.operations.flatMap((operation) => {
    if (operation.operationType === "split") {
      const original = sourceClips.get(operation.targetId);
      const added = operation.after.clips.find(
        (clip) =>
          !operation.before.clips.some((before) => before.id === clip.id),
      );
      if (original && added) sourceClips.set(added.id, original);
      return [];
    }
    if (operation.operationType !== "trim") return [];
    const original = sourceClips.get(operation.targetId);
    const before = operation.before.clips.find(
      (clip) => clip.id === operation.targetId,
    );
    const after = operation.after.clips.find(
      (clip) => clip.id === operation.targetId,
    );
    if (
      !original ||
      !before ||
      !after ||
      before.sourceOutMs <= after.sourceOutMs
    )
      return [];
    return [
      {
        clipId: original.id,
        start: original.timelineInMs + after.sourceOutMs - original.sourceInMs,
        end: original.timelineInMs + before.sourceOutMs - original.sourceInMs,
      },
    ];
  });
}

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
  localResult = false,
  onLocalResult,
  onReplayOpening,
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
  localResult?: boolean;
  onLocalResult?: (result: boolean) => void;
  onReplayOpening?: () => void;
  onOptions: (options: StepApprovalOptions) => void;
  onCancel: () => void;
  onConfirm: () => void;
  onLocate: (clipId: string, atMs: number) => void;
  detailsHost: HTMLElement | null;
}) {
  const roughCut = preview.action === "rough-cut";
  const openingTitle = preview.action === "opening-title";
  const local = roughCut || openingTitle;
  const title = openingTitle ? openingTitlePreviewCue(preview) : undefined;
  const updatingTitle =
    !!title && preview.before.cues.some((cue) => cue.id === title.id);
  const fadeIn = title?.style?.animation === "fade-in";
  const pauses = useMemo(
    () =>
      roughCut ? removedPauses(preview).sort((a, b) => a.start - b.start) : [],
    [preview, roughCut],
  );
  return (
    <section className="canvas-review" aria-label="画布方案审阅">
      <div className="canvas-review-heading">
        <div>
          <strong>
            {roughCut
              ? preview.readOnly
                ? "没有可剪除的停顿"
                : "去停顿预览"
              : openingTitle
                ? "片头标题预览"
                : preview.readOnly
                  ? "当前时间线无需修改"
                  : "审阅本次剪辑"}
          </strong>
          <p>
            {roughCut && !preview.readOnly ? (
              <>
                {pauses.length} 段停顿 · 减少{" "}
                {(
                  (preview.before.durationMs - preview.after.durationMs) /
                  1000
                ).toFixed(2)}{" "}
                秒
              </>
            ) : openingTitle ? (
              <>
                画面顶部 ·{" "}
                {title ? `${title.durationMs / 1000} 秒` : formatTimecode(0)} ·{" "}
                {fadeIn ? "淡入" : "静态"}
              </>
            ) : !preview.readOnly ? (
              <>
                {formatTimecode(preview.before.durationMs)} →{" "}
                {formatTimecode(preview.after.durationMs)} ·{" "}
                {preview.operations.length} 项操作
              </>
            ) : null}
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
            <h2>
              {roughCut
                ? "停顿检测结果"
                : openingTitle
                  ? "片头变化"
                  : "完整方案与变化"}
            </h2>
            {local && preview.assistantReport?.summary && (
              <p>{preview.assistantReport.summary}</p>
            )}
            {roughCut && pauses.length > 0 && (
              <ul className="rough-cut-pauses" aria-label="将剪除的停顿">
                {pauses.map(({ clipId, start, end }) => (
                  <li key={clipId + ":" + start}>
                    <button
                      className="button"
                      onClick={() => onLocate(clipId, start)}
                    >
                      <Crosshair size={14} />
                      {formatTimecode(start)}–{formatTimecode(end)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!local && preview.assistantReport && (
              <AssistantReportView report={preview.assistantReport} />
            )}
            {!roughCut && (
              <OperationTrace
                operations={preview.operations}
                clips={[...preview.before.clips, ...preview.after.clips]}
                onLocate={onLocate}
              />
            )}
            {!roughCut &&
              preview.changes.map((c, i) => (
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
      {roughCut && preview.readOnly && (
        <p className="rough-cut-no-match">{preview.assistantReport?.summary}</p>
      )}
      {local && !preview.readOnly && (
        <div
          className="segments local-preview-switch"
          role="group"
          aria-label="对照预览"
        >
          <button
            aria-pressed={!localResult}
            className={!localResult ? "active" : ""}
            disabled={busy}
            onClick={() => onLocalResult?.(false)}
          >
            预览原片
          </button>
          <button
            aria-pressed={localResult}
            className={localResult ? "active" : ""}
            disabled={busy}
            onClick={() => onLocalResult?.(true)}
          >
            {roughCut ? "预览粗剪" : "预览标题"}
          </button>
          {fadeIn && (
            <button disabled={busy} onClick={onReplayOpening}>
              <Play size={13} />
              从头播放
            </button>
          )}
        </div>
      )}
      {!preview.readOnly && preview.executionAvailable && !local && (
        <ApprovalOptions value={options} onChange={onOptions} disabled={busy} />
      )}
      <div className="canvas-review-actions">
        <span>
          {preview.readOnly ? "未修改工程" : "每步先标注位置，否决后暂停并修订"}
        </span>
        <button className="button" disabled={busy} onClick={onCancel}>
          {preview.readOnly
            ? roughCut
              ? "返回设置"
              : "完成"
            : local
              ? "取消"
              : "否决方案"}
        </button>
        {!preview.readOnly && (
          <button
            className="button primary"
            disabled={
              busy ||
              invalid ||
              (!local &&
                !!preview.executionAvailable &&
                (!Number.isInteger(options.seconds) ||
                  options.seconds < 1 ||
                  options.seconds > 60))
            }
            onClick={onConfirm}
          >
            {busy
              ? "处理中…"
              : roughCut
                ? "应用粗剪"
                : openingTitle
                  ? updatingTitle
                    ? "更新标题"
                    : "添加标题"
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

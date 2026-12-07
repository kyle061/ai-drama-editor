import type { OperationPreview } from "../core/edl";
import type { AtomicOperationRecord, Clip } from "../core/types";
import { Check, Crosshair, Play, X } from "lucide-react";
import { clipDurationMs, formatTimecode } from "../core/time";
import {
  operationNames,
  operationTarget,
  OperationTrace,
} from "./OperationTrace";
import { AssistantReportView } from "./AssistantReportView";
import { createPortal } from "react-dom";

export function openingTitlePreviewCue(preview: OperationPreview) {
  const target = preview.operations.find(
    ({ operationType }) =>
      operationType === "addCue" || operationType === "updateCue",
  );
  return preview.after.cues.find(({ id }) => id === target?.targetId);
}

function rangeText(start: number, end: number) {
  return `${formatTimecode(start)} – ${formatTimecode(end)}`;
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
  clips = [],
  applied = false,
  count,
  total,
  compact = false,
}: {
  operation: AtomicOperationRecord;
  clips?: Clip[];
  applied?: boolean;
  count: number;
  total: number;
  compact?: boolean;
}) {
  const { before, after, cue, at } = operationTarget(operation, clips, applied);
  return (
    <div
      className={"canvas-operation-hint" + (applied ? " applied" : "")}
      data-execution-target={applied ? undefined : operation.operationId}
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
  updatingRoughCut = false,
  onRoughCutSelection,
  onRetryRoughCut,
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
  updatingRoughCut?: boolean;
  onRoughCutSelection?: (excludedIds: string[]) => Promise<void>;
  onRetryRoughCut?: () => void;
  detailsHost: HTMLElement | null;
}) {
  const roughCut = preview.action === "rough-cut";
  const openingTitle = preview.action === "opening-title";
  const sceneSplit = preview.action === "scene-split";
  const fitMusic = preview.action === "fit-music";
  const trimId = fitMusic
    ? preview.operations.find((op) => op.operationType === "trim")?.targetId
    : undefined;
  const musicBefore =
    trimId && preview.before.clips.find((clip) => clip.id === trimId);
  const musicAfter =
    trimId && preview.after.clips.find((clip) => clip.id === trimId);
  const local = roughCut || openingTitle || fitMusic;
  const title = openingTitle ? openingTitlePreviewCue(preview) : undefined;
  const updatingTitle =
    !!title && preview.before.cues.some((cue) => cue.id === title.id);
  const fadeIn = title?.style?.animation === "fade-in";
  const selection = roughCut ? preview.roughCut : undefined;
  const candidateCount = selection?.candidates.length || 0;
  const excluded = new Set(selection?.excludedIds);
  const selectedCount = candidateCount - excluded.size;
  const assetNames = selection
    ? new Map(preview.before.assets.map(({ id, name }) => [id, name]))
    : undefined;
  const secondsRemoved = (
    (preview.before.durationMs - preview.after.durationMs) /
    1000
  ).toFixed(2);
  return (
    <section className="canvas-review" aria-label="画布方案审阅">
      <div className="canvas-review-heading">
        <div>
          <strong>
            {roughCut
              ? preview.readOnly && !candidateCount
                ? "没有可剪除的停顿"
                : "去停顿预览"
              : openingTitle
                ? "片头标题预览"
                : fitMusic
                  ? "音乐裁切预览"
                  : sceneSplit
                    ? "镜头分割预览"
                    : preview.readOnly
                      ? "当前时间线无需修改"
                      : "审阅本次剪辑"}
          </strong>
          <p>
            {roughCut && candidateCount > 0 ? (
              <>
                剪除 {selectedCount}/{candidateCount} 段 · 保留 {excluded.size}{" "}
                段 · 减少 {secondsRemoved} 秒
              </>
            ) : openingTitle ? (
              <>
                画面顶部 ·{" "}
                {title ? `${title.durationMs / 1000} 秒` : formatTimecode(0)} ·{" "}
                {title?.style?.animation === "tech-line" ? "科技线条" : fadeIn ? "淡入" : "静态"}
              </>
            ) : musicBefore && musicAfter ? (
              <>
                音乐时长 {formatTimecode(clipDurationMs(musicBefore))} →{" "}
                {formatTimecode(clipDurationMs(musicAfter))}
              </>
            ) : sceneSplit ? (
              preview.assistantReport?.summary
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
        (!sceneSplit || !preview.readOnly) &&
        createPortal(
          <section className="canvas-plan-details" aria-label="完整方案与变化">
            <h2>
              {roughCut
                ? "停顿检测结果"
                : openingTitle
                  ? "片头变化"
                  : "完整方案与变化"}
            </h2>
            {local && !candidateCount && preview.assistantReport?.summary && (
              <p>{preview.assistantReport.summary}</p>
            )}
            {selection && candidateCount > 0 && (
              <>
                <dl className="rough-cut-totals" aria-live="polite">
                  <dt>预计时长</dt>
                  <dd>
                    <strong>{formatTimecode(preview.after.durationMs)}</strong>
                  </dd>
                  <dt>原片时长</dt>
                  <dd>{formatTimecode(preview.before.durationMs)}</dd>
                </dl>
                <p className="rough-cut-caption">
                  {selection.options.thresholdDb} dB · 最短停顿{" "}
                  {selection.options.minSilenceMs} ms · 两端各保留{" "}
                  {selection.options.paddingMs} ms
                </p>
                <ul className="rough-cut-pauses" aria-label="停顿候选">
                  {selection.candidates.map((candidate, index) => {
                    const included = !excluded.has(candidate.id);
                    const assetName =
                      assetNames?.get(candidate.assetId) || "源素材";
                    const interval = rangeText(
                      candidate.timelineInMs,
                      candidate.timelineOutMs,
                    );
                    return (
                      <li key={candidate.id}>
                        <div className="rough-cut-pause-heading">
                          <label>
                            <input
                              type="checkbox"
                              aria-label={`剪除第 ${index + 1} 段停顿`}
                              checked={included}
                              disabled={busy || invalid || !onRoughCutSelection}
                              onChange={(event) => {
                                const control = event.currentTarget;
                                const focused =
                                  document.activeElement === control;
                                void onRoughCutSelection?.(
                                  control.checked
                                    ? selection.excludedIds.filter(
                                        (id) => id !== candidate.id,
                                      )
                                    : [...selection.excludedIds, candidate.id],
                                ).then(() => {
                                  if (!focused) return;
                                  requestAnimationFrame(() => {
                                    if (
                                      control.isConnected &&
                                      document.activeElement === document.body
                                    )
                                      control.focus({ preventScroll: true });
                                  });
                                });
                              }}
                            />
                            {included ? "剪除" : "保留"}
                          </label>
                          <strong title={assetName}>{assetName}</strong>
                        </div>
                        <dl className="rough-cut-pause-times">
                          <dt>源检测</dt>
                          <dd>
                            {rangeText(
                              candidate.detectedSourceInMs,
                              candidate.detectedSourceOutMs,
                            )}
                          </dd>
                          <dt>源剪切</dt>
                          <dd>
                            {rangeText(
                              candidate.sourceInMs,
                              candidate.sourceOutMs,
                            )}
                          </dd>
                          <dt>拟剪时长</dt>
                          <dd>
                            {Math.round(
                              candidate.sourceOutMs - candidate.sourceInMs,
                            )}{" "}
                            ms
                          </dd>
                        </dl>
                        <button
                          type="button"
                          className="button"
                          disabled={busy}
                          aria-label={`定位第 ${index + 1} 段停顿，原片 ${interval}`}
                          onClick={() =>
                            onLocate(candidate.clipId, candidate.timelineInMs)
                          }
                        >
                          <Crosshair size={14} aria-hidden="true" />
                          {interval}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            {!roughCut && (
              <OperationTrace
                operations={preview.operations}
                clips={[...preview.before.clips, ...preview.after.clips]}
                onLocate={onLocate}
              />
            )}
            {!local && !sceneSplit && preview.assistantReport && (
              <AssistantReportView report={preview.assistantReport} />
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
      {roughCut && preview.readOnly && !candidateCount && (
        <p className="rough-cut-no-match">{preview.assistantReport?.summary}</p>
      )}
      {roughCut && preview.readOnly && candidateCount > 0 && (
        <p className="rough-cut-no-match">保留全部候选。勾选后可重新预览。</p>
      )}
      {updatingRoughCut && (
        <p className="rough-cut-update-status" role="status">
          正在重算预览…
        </p>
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
            {fitMusic ? "试听原音轨" : "预览原片"}
          </button>
          <button
            aria-pressed={localResult}
            className={localResult ? "active" : ""}
            disabled={busy}
            onClick={() => onLocalResult?.(true)}
          >
            {roughCut ? "预览粗剪" : fitMusic ? "试听裁切结果" : "预览标题"}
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
              ? candidateCount
                ? "完成"
                : "返回设置"
              : "完成"
            : local || sceneSplit
              ? "取消"
              : "否决方案"}
        </button>
        {!preview.readOnly && (
          <button
            className="button primary"
            disabled={
              busy ||
              invalid ||
              !!onRetryRoughCut ||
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
                  : fitMusic
                    ? "应用音乐裁切"
                    : preview.executionAvailable
                      ? "批准方案并开始"
                      : sceneSplit
                        ? "应用分割"
                        : "确认整批应用"}
          </button>
        )}
      </div>
      {error && (
        <div className="canvas-review-error">
          <p className="warning" role="alert">
            {error}
          </p>
          {onRetryRoughCut && (
            <button
              type="button"
              className="button"
              disabled={busy || invalid}
              onClick={onRetryRoughCut}
            >
              重试更新
            </button>
          )}
        </div>
      )}
    </section>
  );
}

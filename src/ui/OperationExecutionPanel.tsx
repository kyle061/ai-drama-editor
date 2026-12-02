import { useEffect, useRef, useState } from "react";
import { Check, Pause, Play, Square, Hand, RefreshCw } from "lucide-react";
import type { OperationPreview } from "../core/edl";
import type {
  ExecutionControl,
  OperationExecution,
} from "../core/operationExecution";
import { clipDurationMs, formatTimecode } from "../core/time";
import type { AtomicOperationRecord, Clip } from "../core/types";
import { api } from "./api";
import {
  operationNames,
  operationTarget,
  OperationGlyph,
  OperationTrace,
} from "./OperationTrace";
import {
  ApprovalOptions,
  CanvasOperationHint,
  type StepApprovalOptions,
} from "./OperationCanvasReview";
import { StepApprovalGate } from "./stepApproval";
import { createPortal } from "react-dom";
import "./action-execution.css";

function timelineRange(inMs: number, outMs: number) {
  return `${formatTimecode(inMs)}–${formatTimecode(outMs)}`;
}

function operationLocation(operation: AtomicOperationRecord, clips: Clip[]) {
  const { at } = operationTarget(operation, clips);
  if (operation.operationType === "split" && at !== undefined)
    return `切点 ${formatTimecode(at)}`;

  const range = ({
    clips: changedClips,
    cues,
  }: AtomicOperationRecord["before"]) => {
    const cue = cues.find(({ id }) => id === operation.targetId);
    const clip = cue
      ? changedClips.find(({ id }) => id === cue.clipId) ||
        clips.find(({ id }) => id === cue.clipId)
      : changedClips.find(({ id }) => id === operation.targetId);
    if (cue) {
      const start =
        cue.clipId && clip
          ? clip.timelineInMs + cue.offsetInClipMs
          : cue.absoluteInMs;
      if (start !== undefined)
        return timelineRange(start, start + cue.durationMs);
    } else if (clip) {
      return timelineRange(
        clip.timelineInMs,
        clip.timelineInMs + clipDurationMs(clip),
      );
    }
    return null;
  };
  const before = range(operation.before);
  const after = range(operation.after);
  if (before && after && before !== after) return `${before} → ${after}`;
  return before || after || (at !== undefined ? formatTimecode(at) : "");
}

function operationName(operation: AtomicOperationRecord) {
  return operationNames[operation.operationType] || operation.operationType;
}

export function OperationExecutionPanel({
  preview,
  busy,
  saveError,
  onProgress,
  onReplay,
  onCommit,
  onDiscard,
  onLocate,
  options,
  onOptions,
  onRevise,
  detailsHost,
  initialView,
}: {
  preview: OperationPreview;
  busy: boolean;
  saveError: string;
  onProgress: (
    view: OperationExecution,
    completedOperation?: AtomicOperationRecord,
  ) => void;
  onReplay?: (receipt: AtomicOperationRecord) => void;
  onCommit: () => void;
  onDiscard: (takeover: boolean) => void;
  onLocate: (clipId: string, atMs: number) => void;
  options: StepApprovalOptions;
  onOptions: (options: StepApprovalOptions) => void;
  onRevise?: (goal: string) => Promise<void>;
  detailsHost: HTMLElement | null;
  initialView?: OperationExecution | null;
}) {
  const [view, setView] = useState<OperationExecution | null>(
    initialView ?? null,
  );
  const [recentReceipt, setRecentReceipt] = useState<string>();
  const [error, setError] = useState(
    initialView?.state === "failed"
      ? initialView.error || "此前执行失败，工程尚未保存"
      : "",
  );
  const [pendingControl, setPendingControl] = useState(false);
  const [working, setWorking] = useState(false);
  const [needsSave, setNeedsSave] = useState(initialView?.state === "ready");
  const [remaining, setRemaining] = useState<number | null>(null);
  const [backgroundPaused, setBackgroundPaused] = useState(
    initialView?.state === "running",
  );
  const [denied, setDenied] = useState(false);
  const [revisionGoal, setRevisionGoal] = useState("");
  const gate = useRef(new StepApprovalGate());
  const latest = useRef<OperationExecution | null>(initialView ?? null);
  const inFlight = useRef<Promise<void> | null>(null);
  const uncertain = useRef(false);
  const halt = useRef(Boolean(initialView));
  const committed = useRef(initialView?.state === "ready");
  const begin = useRef<Promise<OperationExecution> | null>(null);
  const callbacks = useRef({ onProgress, onCommit, onDiscard });
  callbacks.current = { onProgress, onCommit, onDiscard };
  const route = "/projects/" + preview.projectId + "/operation-execution";
  function accept(
    next: OperationExecution,
    completedOperation?: AtomicOperationRecord,
  ) {
    latest.current = next;
    setView(next);
    setRecentReceipt(completedOperation?.operationId);
    callbacks.current.onProgress(next, completedOperation);
  }
  useEffect(() => {
    let active = true;
    halt.current = Boolean(initialView);
    begin.current ??= initialView
      ? Promise.resolve(initialView)
      : api<OperationExecution>(route, {
          previewId: preview.id,
          action: "start",
        });
    void begin.current
      .then((next) => {
        if (active) {
          if (initialView || next.cursor > 0) {
            halt.current = true;
            if (next.state === "running") setBackgroundPaused(true);
          }
          if (next.state === "failed")
            setError(next.error || "此前执行失败，工程尚未保存");
          if (next.state === "ready") {
            committed.current = true;
            setNeedsSave(true);
          }
          accept(next);
        }
      })
      .catch((failure: unknown) => {
        if (active) {
          uncertain.current = true;
          setError(failure instanceof Error ? failure.message : "无法开始执行");
        }
      });
    return () => {
      active = false;
      halt.current = true;
    };
  }, [preview.id]);

  async function send(action: ExecutionControl) {
    const current = latest.current;
    if (!current || uncertain.current || inFlight.current) return;
    gate.current.stop();
    setRemaining(null);
    setWorking(true);
    const work = (async () => {
      try {
        const next = await api<OperationExecution>(route, {
          previewId: preview.id,
          version: current.version,
          action,
        });
        accept(
          next,
          action === "advance" && next.cursor === current.cursor + 1
            ? next.last
            : undefined,
        );
        if (next.state === "failed") {
          halt.current = true;
          setError(next.error || "步骤执行失败，工程尚未保存");
        }
        if (next.state === "cancelled")
          callbacks.current.onDiscard(action === "takeover");
      } catch (failure) {
        halt.current = true;
        uncertain.current = true;
        setError(
          (failure instanceof Error ? failure.message : "执行请求失败") +
            "。已停止推进，请读取实际进度后再决定，操作不会自动重发。",
        );
      } finally {
        setWorking(false);
        inFlight.current = null;
      }
    })();
    inFlight.current = work;
    await work;
  }
  async function control(action: "pause" | "resume" | "cancel" | "takeover") {
    if (pendingControl || busy) return;
    halt.current = true;
    gate.current.stop();
    setRemaining(null);
    setPendingControl(true);
    try {
      await inFlight.current;
      if (uncertain.current) {
        if (action === "cancel" || action === "takeover")
          callbacks.current.onDiscard(action === "takeover");
        return;
      }
      if (action === "resume" && latest.current?.state === "running") {
        halt.current = false;
        setBackgroundPaused(false);
        setView({ ...latest.current });
      } else {
        await send(action);
        if (action === "resume" && !uncertain.current) {
          halt.current = false;
          setBackgroundPaused(false);
        }
      }
    } finally {
      setPendingControl(false);
    }
  }
  useEffect(() => {
    if (
      view?.state === "ready" &&
      !committed.current &&
      !halt.current &&
      !pendingControl &&
      !working
    ) {
      committed.current = true;
      callbacks.current.onCommit();
      return;
    }
    if (
      view?.state !== "running" ||
      working ||
      pendingControl ||
      error ||
      halt.current ||
      !options.automatic ||
      document.visibilityState !== "visible"
    )
      return;
    const key = preview.id + ":" + view.version;
    if (!gate.current.arm(key, options.seconds)) return;
    setRemaining(options.seconds);
    const timer = window.setInterval(() => {
      const left = gate.current.remaining(key);
      if (left === null) return;
      setRemaining(Math.ceil(left / 1000));
      if (
        !halt.current &&
        document.visibilityState === "visible" &&
        gate.current.consume(key)
      )
        void send("advance");
    }, 100);
    return () => {
      window.clearInterval(timer);
      gate.current.stop();
    };
  }, [
    view?.version,
    view?.state,
    working,
    pendingControl,
    error,
    options.automatic,
    options.seconds,
    backgroundPaused,
  ]);
  useEffect(() => {
    function stopForBackground() {
      halt.current = true;
      gate.current.stop();
      setRemaining(null);
      setBackgroundPaused(true);
    }
    function visibility() {
      if (document.visibilityState !== "visible") stopForBackground();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", stopForBackground);
    return () => {
      gate.current.stop();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", stopForBackground);
    };
  }, []);
  async function reread() {
    halt.current = true;
    setPendingControl(true);
    try {
      const next = await api<OperationExecution>(
        route + "?previewId=" + encodeURIComponent(preview.id),
      );
      uncertain.current = false;
      setBackgroundPaused(next.state === "running");
      setError(
        next.state === "failed" ? next.error || "执行失败，工程尚未保存" : "",
      );
      if (next.state === "ready") {
        committed.current = true;
        setNeedsSave(true);
      }
      accept(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法读取执行进度");
    } finally {
      setPendingControl(false);
    }
  }
  const count = view?.cursor || 0;
  const total = view?.total ?? preview.operations.length;
  const operation = count < total ? preview.operations[count] : undefined;
  const clips = view?.timeline.clips || preview.before.clips;
  const location = operation && operationLocation(operation, clips);
  const last = view?.last;
  const lastLocation = last && operationLocation(last, clips);
  const disabled = busy || pendingControl;
  const title = busy
    ? "正在原子保存"
    : error
      ? "执行已停止推进"
      : view?.state === "ready"
        ? "暂存已完成，等待保存"
        : pendingControl
          ? "正在更新执行状态…"
          : denied
            ? "已否决，暂停本批"
            : view?.state === "paused"
              ? "执行已暂停"
              : backgroundPaused
                ? "已暂停，请手动继续"
                : !view
                  ? "正在建立暂存执行…"
                  : working
                    ? "正在实际执行…"
                    : options.automatic && remaining !== null
                      ? `${remaining} 秒后执行第 ${count + 1} 步`
                      : `等待批准第 ${count + 1} 步`;
  return (
    <>
      <section
        className="execution-panel canvas-execution execution-director"
        aria-label="画布逐步审批"
      >
        {operation && (
          <section
            key={operation.operationId}
            className="execution-director-target"
            data-execution-target={operation.operationId}
            aria-label="当前执行步骤"
          >
            <span className="edit-action-glyph">
              <OperationGlyph type={operation.operationType} />
            </span>
            <div>
              <h2>{operationName(operation)}</h2>
              {location && <p>{location}</p>}
            </div>
          </section>
        )}
        {last && (
          <section
            key={last.operationId}
            className="execution-director-receipt"
            data-execution-result={last.operationId}
            data-animated={
              recentReceipt === last.operationId ? "true" : undefined
            }
            aria-label="真实执行效果"
          >
            <Check aria-hidden="true" size={14} />
            <div>
              <strong>
                已执行第 {count} 步 · {operationName(last)}
              </strong>
              {lastLocation && <p>{lastLocation}</p>}
            </div>
          </section>
        )}
        <header className="execution-director-status" role="status">
          <strong>{title}</strong>
          <span>
            已实际暂存 {count} / {total}
          </span>
        </header>
        <progress aria-label="实际暂存进度" value={count} max={total} />
        <ApprovalOptions
          value={options}
          onChange={(value) => {
            gate.current.stop();
            setRemaining(null);
            onOptions(value);
          }}
          disabled={disabled || working}
        />
        <div className="execution-director-controls flex flex-wrap gap-2">
          <button
            className="button primary"
            disabled={
              disabled ||
              working ||
              view?.state !== "running" ||
              !!error ||
              backgroundPaused ||
              denied
            }
            onClick={() => {
              gate.current.stop();
              void send("advance");
            }}
          >
            批准并执行本步
          </button>
          {onRevise && (
            <button
              className="button canvas-veto"
              disabled={
                disabled ||
                working ||
                !!error ||
                denied ||
                view?.state !== "running"
              }
              onClick={() => {
                setDenied(true);
                void control("pause");
              }}
            >
              否决本步并修改方案
            </button>
          )}
          <button
            className="button"
            disabled={
              disabled ||
              !view ||
              view.state === "ready" ||
              view.state === "failed" ||
              !!error ||
              denied
            }
            onClick={() =>
              void control(
                view?.state === "paused" || halt.current ? "resume" : "pause",
              )
            }
          >
            {view?.state === "paused" || halt.current ? (
              <Play size={14} />
            ) : (
              <Pause size={14} />
            )}
            {view?.state === "paused" || halt.current ? "继续执行" : "暂停"}
          </button>
        </div>
      </section>
      {detailsHost &&
        createPortal(
          <div
            className="canvas-step-details"
            aria-label={onRevise ? "步骤与修订详情" : "步骤详情"}
          >
            {denied && onRevise && (
              <form
                className="canvas-revision"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (revisionGoal.trim())
                    void onRevise(revisionGoal.trim()).catch((cause) =>
                      setError(
                        cause instanceof Error
                          ? cause.message
                          : "修订请求失败，请核对已保存消息",
                      ),
                    );
                }}
              >
                <label htmlFor="canvas-revision-goal">
                  本步已否决。修改要求后重新审阅
                </label>
                <textarea
                  id="canvas-revision-goal"
                  value={revisionGoal}
                  maxLength={4000}
                  rows={2}
                  onChange={(e) => setRevisionGoal(e.target.value)}
                  placeholder="例如：保留开头镜头，不执行这次裁切…"
                  disabled={disabled}
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    className="button primary"
                    disabled={
                      disabled ||
                      working ||
                      view?.state !== "paused" ||
                      !revisionGoal.trim()
                    }
                  >
                    生成修订方案
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={disabled || working || view?.state !== "paused"}
                    onClick={() => {
                      setDenied(false);
                      void control("resume");
                    }}
                  >
                    撤回否决，继续原方案
                  </button>
                </div>
                <p>
                  保留当前暂存供审阅；修订方案将从原工程重新预览，全部批准后再保存。此按钮会请求当前规划模型，不重新识别原声。
                </p>
              </form>
            )}
            {onRevise && !denied && view?.state === "paused" && (
              <button
                className="button"
                disabled={disabled}
                onClick={() => setDenied(true)}
              >
                修改暂停批次的要求
              </button>
            )}
            {view?.last && (
              <div className="edit-action-receipt">
                <div className="edit-action-row">
                  <span className="edit-action-glyph">
                    <Check size={15} aria-hidden="true" />
                  </span>
                  <strong>{operationName(view.last)}</strong>
                  {onReplay && (
                    <button
                      className="edit-action-time"
                      title="重播上一步"
                      aria-label="重播上一步"
                      disabled={disabled || working || remaining !== null}
                      onClick={() => onReplay(view.last!)}
                    >
                      <Play size={14} aria-hidden="true" />
                    </button>
                  )}
                  <span
                    className="edit-action-port"
                    data-execution-result={view.last.operationId}
                    aria-hidden="true"
                  />
                </div>
                <details className="canvas-receipt-details">
                  <summary>第 {count} 步执行回执</summary>
                  <CanvasOperationHint
                    operation={view.last}
                    clips={view.timeline.clips}
                    applied
                    count={count}
                    total={view.total}
                  />
                </details>
              </div>
            )}
            {(error || saveError || needsSave) && (
              <div role="alert" className="space-y-2 break-words leading-5">
                <p>{error || saveError}</p>
                {error && (
                  <button
                    className="button"
                    disabled={disabled || working}
                    onClick={() => void reread()}
                  >
                    <RefreshCw size={14} />
                    读取实际进度
                  </button>
                )}
                {(saveError || needsSave) && view?.state === "ready" && (
                  <button
                    className="button primary"
                    disabled={disabled}
                    onClick={onCommit}
                  >
                    {saveError ? "重试保存此批次" : "保存此批次"}
                  </button>
                )}
              </div>
            )}
            <OperationTrace
              live
              compact
              offset={count}
              operations={preview.operations.slice(count)}
              clips={view?.timeline.clips || preview.before.clips}
              onLocate={onLocate}
            />
            <div className="canvas-secondary-controls">
              <button
                className="button"
                disabled={disabled}
                onClick={() =>
                  view ? void control("takeover") : onDiscard(true)
                }
              >
                <Hand size={14} />
                接管手动编辑
              </button>
              <button
                className="button"
                disabled={disabled}
                onClick={() =>
                  view ? void control("cancel") : onDiscard(false)
                }
              >
                <Square size={14} />
                取消本批
              </button>
            </div>
            <p className="mt-auto leading-5 text-[var(--muted)]">
              {onRevise && "否决会暂停本批，可修改要求后重新审阅。"}
              全部完成后一次保存，可整批撤销。切到后台或离开窗口会停止倒计时，返回后手动继续。
            </p>
          </div>,
          detailsHost,
        )}
    </>
  );
}

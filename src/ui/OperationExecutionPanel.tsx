import { useEffect, useRef, useState } from "react";
import { Pause, Play, Square, Hand, RefreshCw } from "lucide-react";
import type { OperationPreview } from "../core/edl";
import type {
  ExecutionControl,
  OperationExecution,
} from "../core/operationExecution";
import { api } from "./api";
import { OperationTrace, operationNames } from "./OperationTrace";

export function OperationExecutionPanel({
  preview,
  busy,
  saveError,
  onProgress,
  onCommit,
  onDiscard,
  onLocate,
}: {
  preview: OperationPreview;
  busy: boolean;
  saveError: string;
  onProgress: (view: OperationExecution) => void;
  onCommit: () => void;
  onDiscard: (takeover: boolean) => void;
  onLocate: (clipId: string, atMs: number) => void;
}) {
  const [view, setView] = useState<OperationExecution | null>(null);
  const [error, setError] = useState("");
  const [pendingControl, setPendingControl] = useState(false);
  const [working, setWorking] = useState(false);
  const [needsSave, setNeedsSave] = useState(false);
  const latest = useRef<OperationExecution | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const uncertain = useRef(false);
  const halt = useRef(false);
  const committed = useRef(false);
  const begin = useRef<Promise<OperationExecution> | null>(null);
  const callbacks = useRef({ onProgress, onCommit, onDiscard });
  callbacks.current = { onProgress, onCommit, onDiscard };
  const route = "/projects/" + preview.projectId + "/operation-execution";
  function accept(next: OperationExecution) {
    latest.current = next;
    setView(next);
    callbacks.current.onProgress(next);
  }
  useEffect(() => {
    let active = true;
    halt.current = false;
    begin.current ??= api<OperationExecution>(route, {
      previewId: preview.id,
      action: "start",
    });
    void begin.current
      .then((next) => {
        if (active) {
          if (next.cursor > 0) halt.current = true;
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
    if (!current || uncertain.current) return;
    setWorking(true);
    const work = (async () => {
      try {
        const next = await api<OperationExecution>(route, {
          previewId: preview.id,
          version: current.version,
          action,
        });
        accept(next);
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
        setView({ ...latest.current });
      } else {
        await send(action);
        if (action === "resume" && !uncertain.current) halt.current = false;
      }
    } finally {
      setPendingControl(false);
    }
  }
  useEffect(() => {
    if (view?.state === "ready" && !committed.current) {
      committed.current = true;
      callbacks.current.onCommit();
      return;
    }
    if (
      view?.state !== "running" ||
      working ||
      pendingControl ||
      error ||
      halt.current
    )
      return;
    // This only gives the operator time to read and pause. Counts and timeline
    // change solely after Go has actually applied and verified the next command.
    const timer = window.setTimeout(
      () => {
        if (!halt.current) void send("advance");
      },
      Math.min(650, Math.max(80, 180000 / view.total)),
    );
    return () => window.clearTimeout(timer);
  }, [view?.version, view?.state, working, pendingControl, error]);
  async function reread() {
    halt.current = true;
    setPendingControl(true);
    try {
      const next = await api<OperationExecution>(
        route + "?previewId=" + encodeURIComponent(preview.id),
      );
      uncertain.current = false;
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
  const disabled = busy || pendingControl;
  return (
    <section
      className="execution-panel flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4 text-[13px]"
      aria-label="方案执行面板"
    >
      <div>
        <h2 className="font-semibold text-[15px]">
          {busy
            ? "正在原子保存"
            : view?.state === "paused"
              ? "执行已暂停"
              : error
                ? "执行已停止推进"
                : "执行已批准方案"}
        </h2>
        <p className="mt-2 leading-5 text-[var(--muted)]">{preview.label}</p>
      </div>
      <div
        className="flex justify-between gap-3"
        role="status"
        aria-live="polite"
      >
        <strong>
          已实际暂存 {count} / {view?.total ?? preview.operations.length}
        </strong>
        <span className="text-[var(--muted)]">尚未保存</span>
      </div>
      <progress
        className="h-1.5 w-full accent-[var(--accent)]"
        aria-label="实际暂存进度"
        value={count}
        max={view?.total || preview.operations.length}
      />
      {!view && !error && <p>正在建立已批准方案的暂存执行…</p>}
      {view?.last && (
        <p className="leading-5">
          已应用到暂存时间线：
          {operationNames[view.last.operationType] || view.last.operationType}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="button"
          disabled={
            disabled ||
            !view ||
            view.state === "ready" ||
            view.state === "failed" ||
            !!error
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
        <button
          className="button"
          disabled={disabled}
          onClick={() => (view ? void control("takeover") : onDiscard(true))}
        >
          <Hand size={14} />
          接管手动编辑
        </button>
        <button
          className="button"
          disabled={disabled}
          onClick={() => (view ? void control("cancel") : onDiscard(false))}
        >
          <Square size={14} />
          取消
        </button>
      </div>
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
        offset={count}
        operations={preview.operations.slice(count)}
        clips={view?.timeline.clips || preview.before.clips}
        onLocate={onLocate}
      />
      <p className="mt-auto leading-5 text-[var(--muted)]">
        播放器和时间线显示当前暂存结果；全部步骤完成后一次保存、一次撤销。取消或接管会放弃未提交步骤，返回原工程。应用重启后需重新预览，不会自动重放。
      </p>
    </section>
  );
}

import { useEffect, useState } from "react";
import { Circle, Pause, Play, Square } from "lucide-react";
import { Modal } from "../../ui/Modal";
import type { DesktopBridge, WorkbenchRecordingStatus } from "../desktopBridge";
import { workspaceMediaAsset, type WorkspaceMediaAsset } from "./MediaLibraryPanel";

const titles: Record<WorkbenchRecordingStatus["state"], string> = {
  idle: "待录制",
  recording: "录制中",
  waiting: "等待空闲",
  paused: "已暂停",
  saving: "正在保存…",
  retry: "待保存",
};

export function WorkbenchRecording({
  desktop, open, onOpenChange, onImported, onInsert,
}: {
  desktop: DesktopBridge;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (asset: WorkspaceMediaAsset) => void;
  onInsert: (asset: WorkspaceMediaAsset) => void;
}) {
  const [status, setStatus] = useState<WorkbenchRecordingStatus>({ state: "idle", seconds: 0 });
  const [idleOnly, setIdleOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<WorkspaceMediaAsset>();

  useEffect(() => {
    let active = true;
    let updated = false;
    const unsubscribe = desktop.onRecordingStatus((next) => {
      updated = true;
      setStatus(next);
      if (next.error) {
        setError(next.error);
        onOpenChange(true);
      }
    });
    void desktop.recordingStatus().then((next) => { if (active && !updated) setStatus(next); }).catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktop, onOpenChange]);

  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "录屏操作失败");
      onOpenChange(true);
    } finally {
      setBusy(false);
    }
  };
  const start = () => perform(async () => {
    setSaved(undefined);
    onOpenChange(false);
    setStatus(await desktop.startRecording(idleOnly));
  });
  const pause = () => perform(async () => setStatus(await desktop.pauseRecording(status.state !== "paused")));
  const stop = () => perform(async () => {
    const { asset } = await desktop.stopRecording();
    const item = workspaceMediaAsset(asset);
    onImported(item);
    setSaved(item);
    onOpenChange(true);
  });
  const discard = () => perform(async () => {
    setStatus(await desktop.discardRecording());
    onOpenChange(false);
  });

  const active = status.state !== "idle";
  const capturing = status.state === "recording" || status.state === "waiting" || status.state === "paused";
  const seconds = Math.floor(status.seconds);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <>
      {active && (
        <div role="group" aria-label="录屏控制" className="row gap-1">
          <button type="button" className="button subtle small" aria-label="显示录屏详情"
            onClick={() => onOpenChange(true)}>
            <Circle size={12} fill={status.state === "recording" ? "#ff453a" : "none"} />
            <span className="mono">{clock}</span>
          </button>
          {capturing && (
            <>
              <button type="button" className="icon-button" disabled={busy}
                aria-label={status.state === "paused" ? "继续录屏" : "暂停录屏"} onClick={pause}>
                {status.state === "paused" ? <Play size={14} /> : <Pause size={14} />}
              </button>
              <button type="button" className="icon-button" aria-label="结束并保存录屏"
                disabled={busy || !status.seconds} onClick={stop}><Square size={14} /></button>
            </>
          )}
        </div>
      )}
      {open && (
        <Modal title="录制工作台" onClose={() => onOpenChange(false)} className="studio-export-dialog">
          <div className="flex flex-col gap-3 text-sm">
            <p>录制 ClipForge 当前窗口的画面，保存为无声 MP4。完成后可从素材库加入时间线。</p>
            {!active && !saved && (
              <>
                <label className="row gap-2">
                  <input type="checkbox" checked={idleOnly} disabled={busy}
                    onChange={(event) => setIdleOnly(event.target.checked)} />
                  操作鼠标或键盘时暂停
                </label>
                {idleOnly && <p className="motion-empty-tip">空闲 3 秒后继续采集，暂停时段从录屏中省略。</p>}
              </>
            )}
            {active && <p role="status">{titles[status.state]} · {clock}</p>}
            {error && <p className="warning" role="alert">{error}</p>}
            {!active && saved && <p role="status">已保存至素材库 · {saved.name}</p>}
            <div className="modal-actions">
              {!active && !saved && <button type="button" className="button primary" disabled={busy} onClick={start}>开始录屏</button>}
              {capturing && (
                <button type="button" className="button subtle" disabled={busy} onClick={discard}>取消录屏</button>
              )}
              {(capturing || status.state === "retry") && (
                <button type="button" className="button primary" disabled={busy || !status.seconds} onClick={stop}>
                  {status.state === "retry" ? "重试保存" : "结束并保存"}
                </button>
              )}
              {status.state === "retry" && <button type="button" className="button subtle" disabled={busy} onClick={discard}>丢弃录屏</button>}
              {!active && saved && (
                <>
                  <button type="button" className="button subtle" onClick={() => setSaved(undefined)}>再录一段</button>
                  <button type="button" className="button primary" onClick={() => {
                    onInsert(saved);
                    onOpenChange(false);
                    setSaved(undefined);
                  }}>加入时间线</button>
                </>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

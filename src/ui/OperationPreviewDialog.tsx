import { Check, ArrowRight, AlertCircle } from "lucide-react";
import type { OperationPreview } from "../core/edl";
import { formatTimecode } from "../core/time";
import { Modal } from "./Modal";

export function OperationPreviewDialog({
  preview,
  busy,
  error,
  invalid,
  onCancel,
  onConfirm,
}: {
  preview: OperationPreview;
  busy: boolean;
  error: string;
  invalid: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      title="确认这次编辑"
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="operation-intro">
        <span className="operation-check">
          <Check size={20} />
        </span>
        <div>
          <h3>{preview.label}</h3>
          <p className="muted">查看变化，确认后应用并保存到当前工程。</p>
        </div>
      </div>
      <div className="operation-summary" aria-label="编辑前后概览">
        {(
          [
            [
              "总时长",
              formatTimecode(preview.before.durationMs),
              formatTimecode(preview.after.durationMs),
            ],
            ["片段", preview.before.clips.length, preview.after.clips.length],
            ["字幕", preview.before.cues.length, preview.after.cues.length],
          ] as const
        ).map(([label, before, after]) => (
          <div key={label}>
            <span className="muted">{label}</span>
            <strong>
              {before}
              <ArrowRight size={13} />
              {after}
            </strong>
          </div>
        ))}
      </div>
      <div className="operation-changes" aria-label="编辑变化明细">
        {preview.changes.map((change, i) => (
          <section key={i}>
            <h4>{change.target}</h4>
            <div className="operation-comparison">
              <div>
                <span className="muted small">编辑前</span>
                <p>{change.before}</p>
              </div>
              <div>
                <span className="small">编辑后</span>
                <p>{change.after}</p>
              </div>
            </div>
          </section>
        ))}
      </div>
      {preview.warnings.map((warning, i) => (
        <p className="info-note" key={i}>
          {warning}
        </p>
      ))}
      {error && (
        <p className="operation-error" role="alert">
          <AlertCircle size={16} />
          {error}
        </p>
      )}
      <footer className="operation-footer">
        <span className="muted small">
          预览有效至 {new Date(preview.expiresAt).toLocaleTimeString("zh-CN")}
        </span>
        <button className="button" disabled={busy} onClick={onCancel}>
          取消
        </button>
        <button
          className="button primary"
          disabled={busy || invalid}
          onClick={onConfirm}
        >
          {busy ? "处理中…" : "确认并应用"}
        </button>
      </footer>
    </Modal>
  );
}

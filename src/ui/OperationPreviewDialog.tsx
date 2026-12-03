import { OperationTrace } from "./OperationTrace";
import { Check, ArrowRight, AlertCircle } from "lucide-react";
import type { OperationPreview } from "../core/edl";
import { formatTimecode } from "../core/time";
import { Modal } from "./Modal";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { PreviewFrames } from "../core/edl";
import { AssistantReportView } from "./AssistantReportView";

export function OperationPreviewDialog({
  preview,
  busy,
  error,
  invalid,
  onCancel,
  onConfirm,
  onLocate,
}: {
  preview: OperationPreview;
  busy: boolean;
  error: string;
  invalid: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onLocate: (clipId: string, atMs: number) => void;
}) {
  const frames = useQuery({
    queryKey: ["operation-frames", preview.projectId, preview.id],
    queryFn: () =>
      api<PreviewFrames>("/projects/" + preview.projectId + "/preview-frames", {
        previewId: preview.id,
      }),
    staleTime: Infinity,
    gcTime: 0,
    enabled: !preview.readOnly,
  });
  return (
    <Modal
      className="operation-dialog"
      title={preview.readOnly ? "AI 方案已完成" : "确认这次编辑"}
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="operation-content">
        <div className="operation-intro">
          <span className="operation-check">
            <Check size={20} />
          </span>
          <div>
            <h3>{preview.label}</h3>
            <p className="muted">
              {preview.readOnly
                ? "模型已返回完整方案，当前时间线无需调整。"
                : "查看完整方案与变化，确认后应用并保存到当前工程。"}
            </p>
          </div>
        </div>
        {preview.assistantReport && (
          <AssistantReportView report={preview.assistantReport} />
        )}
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
        {!preview.readOnly && (
          <div
            className="operation-frames grid gap-3 sm:grid-cols-2"
            aria-label="真实画面前后对比"
          >
            {frames.isPending && <p role="status">正在生成真实画面预览…</p>}
            {frames.error && <p role="alert">{frames.error.message}</p>}
            {frames.data &&
              (["before", "after"] as const).map((side) => {
                const frame = frames.data[side];
                return (
                  <figure
                    className={side === "after" ? "changed-frame" : ""}
                    key={side}
                  >
                    <figcaption>
                      {side === "before" ? "原始画面" : "预计效果"} ·{" "}
                      {formatTimecode(frame.atMs)}
                    </figcaption>
                    <div className="operation-frame-image">
                      <img
                        src={frame.url}
                        alt={
                          side === "before"
                            ? "编辑前真实画面"
                            : "编辑后真实画面"
                        }
                      />
                      {frame.captions.length > 0 && (
                        <span className="frame-captions">
                          {frame.captions.join(" / ")}
                        </span>
                      )}
                    </div>
                  </figure>
                );
              })}
          </div>
        )}
        <OperationTrace
          operations={preview.operations}
          clips={[...preview.before.clips, ...preview.after.clips]}
          onLocate={onLocate}
        />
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
      </div>
      <footer className="operation-footer">
        <span className="muted small">
          预览有效至 {new Date(preview.expiresAt).toLocaleTimeString("zh-CN")}
        </span>
        <button className="button" disabled={busy} onClick={onCancel}>
          {preview.readOnly ? "完成，返回编辑器" : "取消"}
        </button>
        {!preview.readOnly && (
          <button
            className="button primary"
            disabled={busy || invalid}
            onClick={onConfirm}
          >
            {busy
              ? "处理中…"
              : preview.executionAvailable
                ? "确认并开始执行"
                : "确认并应用"}
          </button>
        )}
      </footer>
    </Modal>
  );
}

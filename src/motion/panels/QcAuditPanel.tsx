import React, { useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  EyeOff,
  History,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import type { MepAuditReceipt } from "../../shared/mepProtocol";
import type { TimelineQcReport } from "../../shared/motionQc";
import { copyText } from "../clipboard";

export const QcAuditPanel = React.memo(function QcAuditPanel({
  qcReport,
  receipts,
  onSeek,
  onAutoFixQc,
  onRunDeepMediaQc,
  deepQcBusy = false,
  onRollbackReceipt,
  onUndoSingleOp,
  onMarkIntentionalGap,
  onCreateNamedCheckpoint,
}: {
  qcReport: TimelineQcReport;
  receipts: MepAuditReceipt[];
  onSeek: (sec: number) => void;
  onAutoFixQc: (selectedFindingIds?: string[]) => void;
  onRunDeepMediaQc?: () => void;
  deepQcBusy?: boolean;
  onRollbackReceipt: (receiptId: string) => void;
  onUndoSingleOp?: (receiptId: string, opIndex: number) => void;
  onMarkIntentionalGap?: (gapId: string) => void;
  onCreateNamedCheckpoint?: (name: string) => void;
}) {
  const [checkpointName, setCheckpointName] = useState("");
  const [compareReceiptId, setCompareReceiptId] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [skippedFixIds, setSkippedFixIds] = useState<Record<string, boolean>>({});
  const autoFixableFindings = qcReport.findings.filter((f) => f.autoFixable);
  const selectedFixIds = autoFixableFindings
    .filter((f) => !skippedFixIds[f.id])
    .map((f) => f.id);
  const hasAutoFixable = autoFixableFindings.length > 0;

  return (
    <div className="qc-audit-panel">
      {/* Automated Pre-Export Safety & QC Summary */}
      <div
        className={`qc-summary-card ${
          qcReport.canExportSafely
            ? qcReport.warnings > 0
              ? "warn"
              : "pass"
            : "block"
        }`}
      >
        <div className="qc-summary-head">
          {qcReport.canExportSafely ? (
            <ShieldCheck size={16} />
          ) : (
            <ShieldAlert size={16} />
          )}
          <div>
            <strong>
              {qcReport.canExportSafely
                ? "导出安全质检通过"
                : `存在 ${qcReport.blockers} 项导出阻断风险`}
            </strong>
            <span>
              综合分 {qcReport.score}/100 · 通过 {qcReport.passedChecks} 项 · 警告{" "}
              {qcReport.warnings} 项
            </span>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          {onRunDeepMediaQc && (
            <button
              type="button"
              className="button subtle small"
              disabled={deepQcBusy}
              onClick={onRunDeepMediaQc}
              title="使用本地 FFmpeg 对落盘音视频素材执行黑屏、静音与 LUFS 响度实测"
            >
              <ShieldCheck size={12} /> {deepQcBusy ? "FFmpeg 深度检测中…" : "FFmpeg 深度质检"}
            </button>
          )}
          {hasAutoFixable && (
            <button
              type="button"
              className="button primary small"
              disabled={selectedFixIds.length === 0}
              onClick={() => onAutoFixQc(selectedFixIds)}
            >
              <Wrench size={12} /> 应用已选修复 ({selectedFixIds.length}/{autoFixableFindings.length})
            </button>
          )}
        </div>
      </div>

      {qcReport.findings.length === 0 ? (
        <div className="qc-all-clear">
          <CheckCircle2 size={14} />
          <span>无黑屏空隙、无轨道重叠、无音画越界或削波风险</span>
        </div>
      ) : (
        <ul className="qc-finding-list">
          {qcReport.findings.map((f) => (
            <li key={f.id} className={`qc-finding ${f.severity}`}>
              <div className="qc-finding-top">
                {f.autoFixable && (
                  <input
                    type="checkbox"
                    checked={!skippedFixIds[f.id]}
                    title="勾选后将在点击应用修复时执行此项，取消勾选则跳过"
                    onChange={(e) =>
                      setSkippedFixIds((prev) => ({
                        ...prev,
                        [f.id]: !e.target.checked,
                      }))
                    }
                  />
                )}
                <AlertTriangle size={13} />
                <strong>{f.title}</strong>
                {typeof f.atSec === "number" && (
                  <button
                    type="button"
                    className="qc-jump-btn mono"
                    onClick={() => onSeek(f.atSec!)}
                  >
                    {f.atSec.toFixed(1)}s
                  </button>
                )}
              </div>
              <p>{f.detail}</p>
              {f.category === "black_gap" && onMarkIntentionalGap && (
                <button
                  type="button"
                  className="button subtle small"
                  style={{ marginTop: 6 }}
                  onClick={() => onMarkIntentionalGap(f.id)}
                >
                  <EyeOff size={11} /> 标记为有意黑场（忽略此提示）
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Named Version Checkpoint (F01) */}
      {onCreateNamedCheckpoint && (
        <form
          className="qc-checkpoint-form"
          onSubmit={(e) => {
            e.preventDefault();
            const label = checkpointName.trim() || `版本检查点 ${new Date().toLocaleTimeString("zh-CN")}`;
            onCreateNamedCheckpoint(label);
            setCheckpointName("");
          }}
        >
          <input
            type="text"
            value={checkpointName}
            onChange={(e) => setCheckpointName(e.target.value)}
            placeholder="为当前版本命名存档（如：初剪定稿）"
          />
          <button type="submit" className="button small">
            <Bookmark size={12} /> 命名存档
          </button>
        </form>
      )}

      {/* MEP Audit Receipts & One-Step Rollback */}
      <div className="qc-audit-section">
        <h3>
          <History size={13} /> 当前工程修改记录
        </h3>
        {copyStatus && <p role="status">{copyStatus}</p>}
        {receipts.length === 0 ? (
          <p className="motion-empty-tip">
            导演指令或外部 MEP 批次保存后，修改原因和操作会显示在这里。
          </p>
        ) : (
          <ul className="qc-receipt-list">
            {receipts.map((r) => (
              <li key={r.id} className="qc-receipt-item">
                <div className="qc-receipt-head">
                  <span className="qc-rev-pill mono">r{r.revision}</span>
                  <span className="qc-role-pill">{r.externalAssistant?.name ?? r.agentRole}</span>
                  <span className="mono qc-dur-diff">
                    {r.durationBeforeSec.toFixed(1)}s→{r.durationAfterSec.toFixed(1)}s
                  </span>
                </div>
                <strong>{r.reason}</strong>
                <div className="qc-receipt-meta">
                  <span>
                    {r.opCount} 步 ·{" "}
                    {new Date(r.createdAt).toLocaleTimeString("zh-CN")}
                  </span>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="button subtle small"
                      onClick={() =>
                        setCompareReceiptId((cur) => (cur === r.id ? "" : r.id))
                      }
                    >
                      {compareReceiptId === r.id ? "收起对比" : "对比差异"}
                    </button>
                    <button type="button" className="button subtle small" onClick={async () => {
                      const text = [
                        `ClipForge · ${r.beforeTimeline.title}`,
                        `r${r.baseRevision} → r${r.revision} · ${r.externalAssistant?.name ?? r.agentRole} · ${r.createdAt}`,
                        r.reason,
                        ...r.changes.map((change) => {
                          const time = change.atSec === undefined ? "" : `${change.atSec.toFixed(2)} 秒 · `;
                          return `- ${time}${change.description}`;
                        }),
                      ].join("\n");
                      setCopyStatus(await copyText(text) ? `已复制 r${r.revision} 修改记录。` : "无法访问剪贴板。");
                    }}>
                      复制记录
                    </button>
                    <button
                      type="button"
                      className="button subtle small"
                      onClick={() => onRollbackReceipt(r.id)}
                    >
                      <RotateCcw size={11} /> 撤回
                    </button>
                  </div>
                </div>
                {compareReceiptId === r.id && (
                  <div className="qc-diff-box">
                    <div className="mono">
                      改动前：{r.beforeTimeline.motionTrack.length} 镜头 ·{" "}
                      {r.beforeTimeline.subtitleTrack.length} 字幕 · 主题{" "}
                      {r.beforeTimeline.theme} · {r.durationBeforeSec.toFixed(2)}s
                    </div>
                    <ul>
                      {r.changes.map((c) => (
                        <li
                          key={`${c.opIndex}-${c.op}-${c.targetId ?? ""}`}
                          className="row between"
                          style={{ gap: 6, alignItems: "center" }}
                        >
                          <div>
                            <code>{c.op}</code> {c.description}
                            {c.atSec !== undefined && (
                              <button type="button" className="button subtle small mono" onClick={() => onSeek(c.atSec!)}>
                                {c.atSec.toFixed(2)} 秒
                              </button>
                            )}
                            {c.beatCuts && (
                              <ul>
                                {c.beatCuts.map((cut) => (
                                  <li key={cut.track + cut.leftId}>
                                    {cut.track === "media" ? "视频" : "动效"} {cut.fromSec.toFixed(3)} → {cut.atSec.toFixed(3)} 秒 · 节拍 {cut.beatSec.toFixed(3)} 秒
                                  </li>
                                ))}
                              </ul>
                            )}
                            {c.highlights && (
                              <ul>
                                {c.highlights.selected.map((segment) => (
                                  <li key={segment.id}>
                                    源视频 {segment.sourceStart.toFixed(2)}–{segment.sourceEnd.toFixed(2)} 秒 · {segment.reason}
                                    {segment.frames && (
                                      <div>抽样位置 {segment.frames.map((frame) => (frame.sourceMs / 1000).toFixed(2)).join("、")} 秒</div>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          {onUndoSingleOp && c.opIndex >= 0 && c.op !== "snapBeatCuts" && (
                            <button
                              type="button"
                              className="button subtle small"
                              style={{ padding: "2px 6px", fontSize: 10 }}
                              title="仅撤回这一条修改（自动检查后续依赖冲突）"
                              onClick={() => onUndoSingleOp(r.id, c.opIndex)}
                            >
                              单步撤回
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
});

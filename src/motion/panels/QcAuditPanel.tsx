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

export const QcAuditPanel = React.memo(function QcAuditPanel({
  qcReport,
  receipts,
  onSeek,
  onAutoFixQc,
  onRollbackReceipt,
  onMarkIntentionalGap,
  onCreateNamedCheckpoint,
}: {
  qcReport: TimelineQcReport;
  receipts: MepAuditReceipt[];
  onSeek: (sec: number) => void;
  onAutoFixQc: () => void;
  onRollbackReceipt: (receiptId: string) => void;
  onMarkIntentionalGap?: (gapId: string) => void;
  onCreateNamedCheckpoint?: (name: string) => void;
}) {
  const [checkpointName, setCheckpointName] = useState("");
  const [compareReceiptId, setCompareReceiptId] = useState("");
  const hasAutoFixable = qcReport.findings.some((f) => f.autoFixable);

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
        {hasAutoFixable && (
          <button
            type="button"
            className="button primary small full"
            onClick={onAutoFixQc}
          >
            <Wrench size={12} /> 一键安全修复（自动对齐/消黑屏/降削波）
          </button>
        )}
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
          <History size={13} /> MEP 审计历史（精确一步撤回）
        </h3>
        {receipts.length === 0 ? (
          <p className="motion-empty-tip">
            通过「AI 导演」或外部 MEP 协议执行的每一次修改，都会记录完整原因与前后差异并支持单步回滚。
          </p>
        ) : (
          <ul className="qc-receipt-list">
            {receipts.map((r) => (
              <li key={r.id} className="qc-receipt-item">
                <div className="qc-receipt-head">
                  <span className="qc-rev-pill mono">r{r.revision}</span>
                  <span className="qc-role-pill">{r.agentRole}</span>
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
                        <li key={`${c.opIndex}-${c.op}`}>
                          <code>{c.op}</code> {c.description}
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

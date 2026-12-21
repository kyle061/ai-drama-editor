import { useEffect, useRef, useState } from "react";
import { analyzeQuality, buildQualityFixCommands } from "../core/quality";
import { applyCommands } from "../core/edit";
import type { Command, Project, QualityIssue, QualityReport } from "../core/types";

export function PlanQualityPanel({
  project,
  quality,
  onEdit,
  onSelect,
  onSeek,
  onImport,
}: {
  project: Project;
  quality: QualityReport;
  onEdit: (commands: Command[], label: string) => Promise<Project | undefined>;
  onSelect: (clipId: string) => void;
  onSeek: (timeMs: number) => void;
  onImport?: () => void;
}) {
  const [current, setCurrent] = useState(quality);
  const [busy, setBusy] = useState(false);
  const qualityKey = JSON.stringify(
    quality.issues.map((item) => [item.id, item.severity, item.fixable]),
  );
  const previousQualityKey = useRef(qualityKey);
  useEffect(() => {
    if (qualityKey === previousQualityKey.current) return;
    previousQualityKey.current = qualityKey;
    setCurrent(quality);
  }, [quality, qualityKey]);

  async function fix(issueIds: string[], label: string) {
    if (busy) return;
    const result = buildQualityFixCommands(project, issueIds);
    if (result.commands.length === 0) return;
    setBusy(true);
    const optimistic = applyCommands(project, result.commands).project;
    setCurrent(analyzeQuality(optimistic));
    try {
      const saved = await onEdit(result.commands, label);
      setCurrent(saved ? analyzeQuality(saved) : analyzeQuality(optimistic));
    } catch {
      setCurrent(quality);
    } finally {
      setBusy(false);
    }
  }

  const fixable = current.issues.filter((item) => item.fixable);
  return (
    <div className="plan-quality-summary" aria-label="方案质量报告">
      <div className="plan-quality-header">
        <strong>质量与证据</strong>
        {fixable.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void fix(
                fixable.map((item) => item.id),
                "一键修复质量问题",
              )
            }
          >
            一键修复可修复项 ({fixable.length})
          </button>
        )}
      </div>
      <p className={current.canConfirm ? "" : "warning"}>{current.summary}</p>
      <ul>
        {current.issues.map((item) => (
          <QualityIssueRow
            key={item.id}
            item={item}
            busy={busy}
            onFix={() => void fix([item.id], item.fixLabel || "修复质量问题")}
            onLocate={() => {
              if (item.clipId) onSelect(item.clipId);
              if (item.timeRange) onSeek(item.timeRange.inMs);
            }}
            onImport={item.rule === "asset-missing" || item.rule === "asset-unavailable" ? onImport : undefined}
          />
        ))}
      </ul>
    </div>
  );
}

function QualityIssueRow({
  item,
  busy,
  onFix,
  onLocate,
  onImport,
}: {
  item: QualityIssue;
  busy: boolean;
  onFix: () => void;
  onLocate: () => void;
  onImport?: () => void;
}) {
  return (
    <li className={item.severity}>
      <span>{item.title}</span>
      <div className="plan-quality-copy">
        <small>{item.message}</small>
        <small className="plan-quality-suggestion">{item.suggestion}</small>
      </div>
      {(item.clipId || item.timeRange) && (
        <button type="button" onClick={onLocate}>
          定位
        </button>
      )}
      {item.fixable && item.fixLabel && (
        <button type="button" disabled={busy} onClick={onFix}>
          {item.fixLabel}
        </button>
      )}
      {onImport && (
        <button type="button" disabled={busy} onClick={onImport}>
          重新导入
        </button>
      )}
    </li>
  );
}

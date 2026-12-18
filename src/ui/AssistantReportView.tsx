import type { AssistantReport } from "../core/assistant";
import { formatTimecode } from "../core/time";

export function AssistantReportView({
  report,
  compact = false,
}: {
  report: AssistantReport;
  compact?: boolean;
}) {
  return (
    <section
      className={"assistant-report" + (compact ? " compact" : "")}
      aria-label="完整剪辑方案"
    >
      <h3>完整剪辑方案</h3>
      <p className="report-summary">{report.summary}</p>
      <p className="muted small">
        {report.summarySource === "model"
          ? "模型方案 · 范围已校验"
          : "实际编辑结果汇总"}{" "}
        · {report.clips.length} 个片段 · {report.subtitleCount} 条字幕 ·{" "}
        {formatTimecode(report.durationMs)}
      </p>
      <details open={!compact}>
        <summary>全部片段与源范围 · {report.clips.length}</summary>
        <ol>
          {report.clips.map((clip) => (
            <li key={clip.clipId}>
              <strong>{clip.name || clip.assetId}</strong>
              <p className="small">
                源素材 {formatTimecode(clip.sourceInMs)}—
                {formatTimecode(clip.sourceOutMs)}
                <br />
                成片位置 {formatTimecode(clip.timelineInMs)}
              </p>
              {clip.reason && <p>{clip.reason}</p>}
            </li>
          ))}
        </ol>
        {!!report.removedClipIds.length && (
          <p>
            移除 {report.removedClipIds.length} 个时间线片段，原始素材保留。
          </p>
        )}
      </details>
    </section>
  );
}

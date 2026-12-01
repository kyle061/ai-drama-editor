import { useState } from "react";
import { Crosshair, History } from "lucide-react";
import { cueRange } from "../core/subtitles";
import { formatTimecode } from "../core/time";
import type { HistoryEntry, Project } from "../core/types";

function locateEntry(project: Project, entry: HistoryEntry) {
  for (const operation of entry.operations || []) {
    const cue =
      project.cues.find((item) => item.id === operation.targetId) ||
      project.cues.find((item) =>
        operation.after.cues.some((changed) => changed.id === item.id),
      );
    if (cue) {
      const range = cueRange(cue, project.clips);
      if (range) return { id: cue.clipId || "", atMs: range.inMs };
    }
    const clip =
      project.clips.find((item) => item.id === operation.targetId) ||
      project.clips.find((item) =>
        operation.after.clips.some((changed) => changed.id === item.id),
      );
    if (clip) return { id: clip.id, atMs: clip.timelineInMs };
  }
}

export function EditActivity({
  project,
  onLocate,
}: {
  project: Project;
  onLocate: (clipId: string, atMs: number) => void;
}) {
  const [limit, setLimit] = useState(12);
  const entries = project.history.slice(-limit).reverse();
  return (
    <section className="edit-activity" aria-labelledby="edit-activity-heading">
      <header>
        <h2 id="edit-activity-heading">编辑记录</h2>
        {entries.length > 0 && <span>{project.history.length} 批</span>}
      </header>
      {entries.length ? (
        <ol>
          {entries.map((entry) => {
            const anchor = locateEntry(project, entry);
            const roughCut = entry.roughCut;
            const detail = roughCut
              ? `剪除 ${roughCut.candidates.length - roughCut.excludedIds.length} 段 · 保留 ${roughCut.excludedIds.length} 段`
              : entry.operations?.length
                ? `${entry.operations.length} 项操作`
                : entry.impact;
            return (
              <li key={entry.id}>
                <div className="edit-activity-entry">
                  <strong>{entry.label}</strong>
                  <p>{detail}</p>
                  <time dateTime={entry.at}>
                    {new Date(entry.at).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
                {anchor && (
                  <button
                    type="button"
                    className="button edit-activity-locate"
                    aria-label={`定位${entry.label} · ${formatTimecode(anchor.atMs)}`}
                    onClick={() => onLocate(anchor.id, anchor.atMs)}
                  >
                    <Crosshair size={14} aria-hidden="true" />
                    {formatTimecode(anchor.atMs)}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="edit-activity-empty">
          <History size={18} aria-hidden="true" />
          保存的剪辑操作会显示在这里。
        </p>
      )}
      {limit < project.history.length && (
        <button
          type="button"
          className="button edit-activity-more"
          onClick={() => setLimit((current) => current + 12)}
        >
          查看更多记录
        </button>
      )}
    </section>
  );
}

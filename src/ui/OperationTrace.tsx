import { useState } from "react";
import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Move,
  Plus,
  Scissors,
  Trash2,
  Volume2,
} from "lucide-react";
import type { AtomicOperationRecord, Clip } from "../core/types";
import { formatTimecode } from "../core/time";
import "./action-execution.css";
export const operationNames: Record<string, string> = {
  split: "切割片段",
  trim: "裁切源范围",
  move: "移动片段",
  delete: "删除片段",
  addClip: "添加片段",
  setVolume: "调整音量",
  addCue: "映射字幕",
  updateCue: "修改字幕",
  deleteCue: "删除字幕",
  setCrop: "调整画面焦点",
  setVideoLayout: "调整画面层与位置尺寸",
  setAudioFades: "声音淡入淡出",
  "rough-cut": "去掉长停顿",
  "opening-title": "更新片头标题",
};
const operationIcons = {
  split: Scissors,
  trim: Scissors,
  move: Move,
  delete: Trash2,
  addClip: Plus,
  addCue: Captions,
  updateCue: Captions,
  deleteCue: Captions,
  setVolume: Volume2,
};

export function OperationGlyph({ type }: { type: string }) {
  const Icon = operationIcons[type as keyof typeof operationIcons] || Crosshair;
  return <Icon size={15} aria-hidden="true" />;
}
export function operationTarget(
  op: AtomicOperationRecord,
  clips: Clip[] = [],
  saved = false,
) {
  const beforeCue = op.before.cues.find((c) => c.id === op.targetId);
  const afterCue = op.after.cues.find((c) => c.id === op.targetId);
  const cue = saved ? afterCue || beforeCue : beforeCue || afterCue;
  const before = op.before.clips.find((c) => c.id === op.targetId);
  const after = op.after.clips.find((c) => c.id === op.targetId);
  const clip =
    (saved ? after || before : before || after) ||
    clips.find((c) => c.id === (cue ? cue.clipId : op.targetId));
  const params =
    typeof op.parameters === "object" && op.parameters !== null
      ? (op.parameters as Record<string, unknown>)
      : {};
  let at =
    cue?.absoluteInMs ??
    (clip ? clip.timelineInMs + (cue?.offsetInClipMs || 0) : undefined);
  if (op.operationType === "split" && clip) {
    if (typeof params.atMs === "number") at = params.atMs;
    else if (typeof params.atSourceMs === "number")
      at = clip.timelineInMs + params.atSourceMs - clip.sourceInMs;
  }
  return { before, after, cue, clip, at };
}
export function OperationTrace({
  operations,
  saved = false,
  onLocate,
  clips = [],
  live = false,
  offset = 0,
  compact = false,
}: {
  operations: AtomicOperationRecord[];
  saved?: boolean;
  clips?: Clip[];
  onLocate?: (clipId: string, atMs: number) => void;
  live?: boolean;
  offset?: number;
  compact?: boolean;
}) {
  const [cursor, setCursor] = useState(0);
  if (!operations.length) return null;
  const start = live ? 0 : Math.min(cursor, Math.max(0, operations.length - 1));
  const actionList = !saved;
  return (
    <section
      className={actionList ? "edit-action-list" : "mt-3 text-xs"}
      aria-label={
        live ? "未来三步" : saved ? "已保存原子操作" : "待确认原子操作"
      }
    >
      <div className="edit-action-list-heading mb-2 flex items-center justify-between gap-2">
        <span>
          {live ? "接下来" : saved ? "实际保存的操作" : "已校验，等待整体确认"}{" "}
          · {offset + start + 1}–
          {offset + Math.min(start + 3, operations.length)} /{" "}
          {offset + operations.length}
        </span>
        {!live && (
          <div className="flex gap-1">
            <button
              className="button"
              aria-label="前三项操作"
              disabled={start === 0}
              onClick={() => setCursor(Math.max(0, start - 3))}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              className="button"
              aria-label="后三项操作"
              disabled={start + 3 >= operations.length}
              onClick={() => setCursor(start + 3)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
      <ol start={offset + start + 1} className="list-none space-y-2">
        {operations.slice(start, start + 3).map((op, i) => {
          const { before, after, cue, clip, at } = operationTarget(
            op,
            clips,
            saved,
          );
          return (
            <li
              key={op.operationId}
              className={
                actionList
                  ? "edit-action-item"
                  : "border-b border-[var(--line)] pb-2"
              }
              data-current={actionList && start === 0 && i === 0}
            >
              <div
                className={
                  actionList
                    ? "edit-action-row"
                    : "flex items-center justify-between gap-2"
                }
              >
                {actionList && (
                  <span className="edit-action-glyph">
                    <OperationGlyph type={op.operationType} />
                  </span>
                )}
                <strong>
                  {offset + start + i + 1}.{" "}
                  {operationNames[op.operationType] || op.operationType}
                </strong>
                {at !== undefined &&
                  (onLocate ? (
                    <button
                      className={actionList ? "edit-action-time" : "button"}
                      onClick={() =>
                        onLocate(clip?.id || cue?.clipId || "", at)
                      }
                      aria-label={`定位第${offset + start + i + 1}项操作 · ${formatTimecode(at)}`}
                    >
                      {!actionList && <Crosshair size={13} />}
                      {formatTimecode(at).replace(/^00:/, "")}
                    </button>
                  ) : (
                    <span className="edit-action-time">
                      {formatTimecode(at).replace(/^00:/, "")}
                    </span>
                  ))}
                {actionList && at !== undefined && (
                  <span
                    className="edit-action-port"
                    data-action-step={op.operationId}
                    aria-hidden="true"
                  />
                )}
              </div>
              {clip && !compact && (
                <p className="mt-1 break-words leading-5 text-[var(--muted)]">
                  源 {formatTimecode(clip.sourceInMs)}–
                  {formatTimecode(clip.sourceOutMs)}
                  {before &&
                  after &&
                  (before.sourceInMs !== after.sourceInMs ||
                    before.sourceOutMs !== after.sourceOutMs)
                    ? ` → ${formatTimecode(after.sourceInMs)}–${formatTimecode(after.sourceOutMs)}`
                    : ""}{" "}
                  · 时间线 {formatTimecode(clip.timelineInMs)}
                </p>
              )}
              {cue && !compact && (
                <p className="mt-1 break-words leading-5">{cue.text}</p>
              )}
              {!compact && (
                <details className="mt-1 text-[var(--muted)]">
                  <summary className="cursor-pointer">真实操作参数</summary>
                  <pre className="mt-2 overflow-auto whitespace-pre-wrap break-all text-xs">
                    {JSON.stringify(op.parameters, null, 2)}
                  </pre>
                </details>
              )}
            </li>
          );
        })}
      </ol>
      {saved && (
        <p className="mt-2 leading-5 text-[var(--muted)]">
          这是同批操作的执行记录，部分中间结果可能被后续操作调整；当前以时间线为准。
        </p>
      )}
      {!saved && !live && (
        <p className="mt-2 leading-5 text-[var(--muted)]">
          这里只审阅真实暂存记录；工程尚未修改。确认时整批保存，取消或关闭则不提交。
        </p>
      )}
    </section>
  );
}

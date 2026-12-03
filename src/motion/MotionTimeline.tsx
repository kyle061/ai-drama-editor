import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Film,
  Layers,
  MousePointer2,
  Redo2,
  Scan,
  Scissors,
  Trash2,
  Undo2,
  Volume2,
  ZoomIn,
  ZoomOut,
  Captions,
} from "lucide-react";
import type { MotionClip, MotionTimeline } from "./schema";
import "../ui/timeline-action-motion.css";
import "../ui/timeline-workspace.css";

const formatSec = (s: number) => {
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const cs = Math.floor((s % 1) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
};

export function MotionTimelineBar({
  timeline,
  currentTimeSec,
  selectedId,
  conflictIds,
  canUndo,
  canRedo,
  onSeek,
  onSelect,
  onSplitAt,
  onDuplicate,
  onDelete,
  onUndo,
  onRedo,
}: {
  timeline: MotionTimeline;
  currentTimeSec: number;
  selectedId: string;
  conflictIds: Set<string>;
  canUndo: boolean;
  canRedo: boolean;
  onSeek: (sec: number) => void;
  onSelect: (id: string) => void;
  onSplitAt: (clip: MotionClip, atSec: number) => void;
  onDuplicate: (clip: MotionClip) => void;
  onDelete: (clipId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(760);
  const [tool, setTool] = useState<"select" | "blade">("select");
  const [intent, setIntent] = useState<"split" | "duplicate" | "delete" | null>(
    null,
  );
  const [hover, setHover] = useState<{
    x: number;
    sec: number;
    lane: string;
  } | null>(null);
  const [hoveredClipId, setHoveredClipId] = useState("");
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number>();

  const notify = (text: string) => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text });
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(240, entry.contentRect.width));
    });
    if (scrollRef.current) observer.observe(scrollRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        /INPUT|TEXTAREA|SELECT|BUTTON/.test(
          (e.target as HTMLElement)?.tagName || "",
        ) ||
        (e.target as HTMLElement)?.isContentEditable
      )
        return;
      if (e.key.toLowerCase() === "v") setTool("select");
      if (e.key.toLowerCase() === "b") setTool("blade");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const totalSec = Math.max(8, timeline.durationSec + 1);
  const pps = (width / totalSec) * zoom;
  const canvasWidth = Math.max(width, totalSec * pps);

  const selectedClip = timeline.motionTrack.find((c) => c.id === selectedId);
  const canSplit =
    !!selectedClip &&
    currentTimeSec > selectedClip.start + 0.15 &&
    currentTimeSec < selectedClip.end - 0.15;

  const hoverClip =
    hover &&
    hover.lane === "motion" &&
    timeline.motionTrack.find(
      (c) => hover.sec > c.start + 0.15 && hover.sec < c.end - 0.15,
    );
  const razorActive = tool === "blade" && !!hoverClip;

  const rulerStep = pps > 90 ? 1 : pps > 42 ? 2 : 5;

  return (
    <section
      className="timeline pro-timeline timeline-workspace motion-timeline"
      aria-label="多轨道代码式时间轴"
    >
      <div className="timeline-toolbar">
        <div className="timeline-heading">
          <h2>多轨时间轴</h2>
          <div className="timeline-timecode mono">
            <span>{formatSec(currentTimeSec)}</span>
            <span className="timeline-total">
              / {formatSec(timeline.durationSec)}
            </span>
          </div>
        </div>

        <div className="timeline-tools" role="group" aria-label="编辑工具">
          <div className="timeline-tool-group timeline-mode-switch">
            <button
              type="button"
              className={"icon-button " + (tool === "select" ? "active" : "")}
              title="选择工具（V）"
              aria-label="选择工具"
              aria-pressed={tool === "select"}
              onClick={() => setTool("select")}
            >
              <MousePointer2 />
            </button>
            <button
              type="button"
              className={
                "timeline-tool timeline-blade-toggle " +
                (tool === "blade" ? "active" : "")
              }
              title="剃刀模式：悬停预览切口，点击剪开镜头（B）"
              aria-label="剃刀工具"
              aria-pressed={tool === "blade"}
              onClick={() => setTool(tool === "blade" ? "select" : "blade")}
            >
              <Scissors />
              <span>剃刀</span>
            </button>
          </div>

          <div className="timeline-tool-group">
            <button
              type="button"
              className="icon-button"
              title="撤销（⌘/Ctrl Z）"
              aria-label="撤销"
              disabled={!canUndo}
              onClick={onUndo}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              className="icon-button"
              title="重做"
              aria-label="重做"
              disabled={!canRedo}
              onClick={onRedo}
            >
              <Redo2 />
            </button>
          </div>

          <div className="timeline-tool-group">
            <button
              type="button"
              className="timeline-tool"
              disabled={!canSplit}
              onMouseEnter={() => canSplit && setIntent("split")}
              onMouseLeave={() => setIntent(null)}
              onClick={() => {
                if (selectedClip && canSplit) {
                  notify(`已分割 · ${formatSec(currentTimeSec)}`);
                  onSplitAt(selectedClip, currentTimeSec);
                }
              }}
              title="在播放指针处分割（S）"
            >
              <Scissors />
              <span>分割</span>
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={!selectedClip}
              onMouseEnter={() => selectedClip && setIntent("duplicate")}
              onMouseLeave={() => setIntent(null)}
              onClick={() => {
                if (selectedClip) {
                  notify("已复制动效镜头");
                  onDuplicate(selectedClip);
                }
              }}
              title="复制选中镜头"
              aria-label="复制选中镜头"
            >
              <Copy />
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={!selectedClip}
              onMouseEnter={() => selectedClip && setIntent("delete")}
              onMouseLeave={() => setIntent(null)}
              onClick={() => {
                if (selectedClip) {
                  notify("已删除镜头");
                  onDelete(selectedClip.id);
                }
              }}
              title="删除选中镜头"
              aria-label="删除选中镜头"
            >
              <Trash2 />
            </button>
          </div>
        </div>

        <div className="timeline-zoom">
          <button
            type="button"
            className="icon-button"
            disabled={zoom <= 1}
            onClick={() => setZoom(Math.max(1, zoom - 0.5))}
            aria-label="缩小时间轴"
          >
            <ZoomOut />
          </button>
          <input
            type="range"
            aria-label="时间轴缩放"
            min={1}
            max={6}
            step={0.25}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
          <button
            type="button"
            className="icon-button"
            disabled={zoom >= 6}
            onClick={() => setZoom(Math.min(6, zoom + 0.5))}
            aria-label="放大时间轴"
          >
            <ZoomIn />
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={zoom === 1}
            onClick={() => setZoom(1)}
            aria-label="适应窗口"
          >
            <Scan />
          </button>
        </div>
      </div>

      <div className="timeline-layout">
        <div className="track-labels">
          <div className="track-label-ruler">时间标尺</div>
          <div className="pro-track-label video">
            <div className="row">
              <Layers />
              <span>动效镜头</span>
            </div>
          </div>
          <div className="pro-track-label subtitle">
            <div className="row">
              <Captions />
              <span>字幕轨</span>
            </div>
          </div>
          <div className="pro-track-label audio">
            <div className="row">
              <Volume2 />
              <span>音效 / 音频</span>
            </div>
          </div>
        </div>

        <div className="timeline-scroll" ref={scrollRef}>
          <div
            className="timeline-canvas"
            style={{ width: canvasWidth }}
            data-tool={tool}
            onPointerLeave={() => {
              setHover(null);
              setHoveredClipId("");
            }}
          >
            <div
              className="pro-ruler"
              onPointerDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onSeek(Math.max(0, (e.clientX - rect.left) / pps));
              }}
            >
              {Array.from(
                { length: Math.ceil(totalSec / rulerStep) + 1 },
                (_, i) => (
                  <span key={i} style={{ left: i * rulerStep * pps }}>
                    {formatSec(i * rulerStep).split(".")[0]}
                    <i />
                  </span>
                ),
              )}
            </div>

            {/* Motion Track */}
            <div
              className="pro-lane video"
              style={{ backgroundSize: `${rulerStep * pps}px 100%` }}
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, e.clientX - rect.left);
                setHover({ x, sec: x / pps, lane: "motion" });
              }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const sec = Math.max(0, (e.clientX - rect.left) / pps);
                if (tool === "blade" && hoverClip) {
                  notify(`已剪开 · ${formatSec(sec)}`);
                  onSplitAt(hoverClip, sec);
                  return;
                }
                onSeek(sec);
              }}
            >
              {timeline.motionTrack.map((clip) => {
                const left = clip.start * pps;
                const clipWidth = Math.max(24, (clip.end - clip.start) * pps);
                const isSelected = clip.id === selectedId;
                const hasConflict = conflictIds.has(clip.id);
                const showSplitGuide =
                  isSelected &&
                  currentTimeSec > clip.start + 0.15 &&
                  currentTimeSec < clip.end - 0.15;
                const splitLeft = (currentTimeSec - clip.start) * pps;

                return (
                  <div
                    key={clip.id}
                    role="button"
                    tabIndex={0}
                    className={
                      "timeline-clip " +
                      (isSelected ? "selected " : "") +
                      (hasConflict ? "motion-clip-conflict " : "") +
                      (isSelected && intent === "delete"
                        ? "clip-intent-delete "
                        : isSelected && intent === "duplicate"
                          ? "clip-intent-duplicate "
                          : "")
                    }
                    style={{ left, width: clipWidth }}
                    onMouseEnter={() => setHoveredClipId(clip.id)}
                    onMouseLeave={() =>
                      setHoveredClipId((prev) => (prev === clip.id ? "" : prev))
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      if (tool === "blade") {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const sec = clip.start + (e.clientX - rect.left) / pps;
                        if (sec > clip.start + 0.15 && sec < clip.end - 0.15) {
                          notify(`已剪开 · ${formatSec(sec)}`);
                          onSplitAt(clip, sec);
                          return;
                        }
                      }
                      onSelect(clip.id);
                      onSeek(clip.start);
                    }}
                  >
                    <div className="clip-label">
                      <Film />
                      <span>{clip.label || clip.component}</span>
                    </div>
                    <div className="motion-clip-sub mono">
                      <span>{clip.component}</span>
                      {clip.sfx && <b>♪ {clip.sfx.name}</b>}
                    </div>
                    {showSplitGuide && (
                      <div
                        className="clip-split-intent"
                        data-active={intent === "split" ? "true" : undefined}
                        style={{ left: splitLeft }}
                        aria-hidden="true"
                      >
                        <span className="clip-split-pill">
                          <Scissors size={11} />
                          {intent === "split" ? "准备分割 · S" : "可分割"}
                        </span>
                      </div>
                    )}
                    {isSelected && intent === "delete" && (
                      <span className="clip-intent-badge delete">将删除</span>
                    )}
                    {isSelected && intent === "duplicate" && (
                      <span className="clip-intent-badge duplicate">
                        +1 复制
                      </span>
                    )}
                  </div>
                );
              })}

              {timeline.motionTrack
                .filter(
                  (c) =>
                    tool === "select" &&
                    (hoveredClipId === c.id || selectedId === c.id) &&
                    (c.end - c.start) * pps >= 120,
                )
                .map((c) => {
                  const left = c.start * pps;
                  const clipWidth = (c.end - c.start) * pps;
                  const clipCanSplit =
                    currentTimeSec > c.start + 0.15 &&
                    currentTimeSec < c.end - 0.15;
                  return (
                    <div
                      key={"hud-" + c.id}
                      className="clip-floating-hud"
                      style={{ left: left + clipWidth - 8 }}
                      onMouseEnter={() => setHoveredClipId(c.id)}
                      onMouseLeave={() => {
                        setHoveredClipId((p) => (p === c.id ? "" : p));
                        setIntent(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {clipCanSplit && (
                        <button
                          type="button"
                          title="在此分割"
                          onMouseEnter={() => setIntent("split")}
                          onMouseLeave={() => setIntent(null)}
                          onClick={() => {
                            notify(`已分割 · ${formatSec(currentTimeSec)}`);
                            onSplitAt(c, currentTimeSec);
                          }}
                        >
                          <Scissors size={12} />
                        </button>
                      )}
                      <button
                        type="button"
                        title="复制镜头"
                        onMouseEnter={() => setIntent("duplicate")}
                        onMouseLeave={() => setIntent(null)}
                        onClick={() => {
                          notify("已复制镜头");
                          onDuplicate(c);
                        }}
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        className="danger"
                        title="删除镜头"
                        onMouseEnter={() => setIntent("delete")}
                        onMouseLeave={() => setIntent(null)}
                        onClick={() => {
                          notify("已删除镜头");
                          onDelete(c.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}

              {razorActive && hover && (
                <div
                  className="timeline-razor-guide"
                  style={{ left: hover.x }}
                  aria-hidden="true"
                >
                  <span className="timeline-razor-pill">
                    <Scissors size={12} />
                    点击剪开 · {formatSec(hover.sec)}
                  </span>
                </div>
              )}
            </div>

            {/* Subtitle Track */}
            <div
              className="pro-lane subtitle"
              style={{ backgroundSize: `${rulerStep * pps}px 100%` }}
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, e.clientX - rect.left);
                setHover({ x, sec: x / pps, lane: "subtitle" });
              }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onSeek(Math.max(0, (e.clientX - rect.left) / pps));
              }}
            >
              {timeline.subtitleTrack.map((cue) => (
                <button
                  type="button"
                  key={cue.id}
                  className="timeline-cue"
                  title={cue.text}
                  style={{
                    left: cue.start * pps,
                    width: Math.max(16, (cue.end - cue.start) * pps),
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(cue.start);
                  }}
                >
                  <Captions />
                  <span>{cue.text}</span>
                </button>
              ))}
            </div>

            {/* Audio / SFX Track */}
            <div
              className="pro-lane audio"
              style={{ backgroundSize: `${rulerStep * pps}px 100%` }}
              onPointerMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, e.clientX - rect.left);
                setHover({ x, sec: x / pps, lane: "audio" });
              }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onSeek(Math.max(0, (e.clientX - rect.left) / pps));
              }}
            >
              {timeline.audioTracks.map((audio) => (
                <div
                  key={audio.id}
                  className="timeline-clip"
                  style={{
                    left: audio.start * pps,
                    width: Math.max(20, (audio.end - audio.start) * pps),
                  }}
                >
                  <div className="clip-label">
                    <Volume2 />
                    <span>{audio.label || audio.src}</span>
                  </div>
                </div>
              ))}
              {timeline.motionTrack
                .filter((c) => !!c.sfx)
                .map((c) => {
                  const atSec = c.start + (c.sfx?.offsetMs || 0) / 1000;
                  return (
                    <button
                      type="button"
                      key={"sfx-" + c.id}
                      className="motion-sfx-marker"
                      style={{ left: Math.max(0, atSec * pps) }}
                      title={`音效 ${c.sfx?.name} (${atSec.toFixed(2)}s)`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSeek(Math.max(0, atSec));
                      }}
                    >
                      ♪ {c.sfx?.name}
                    </button>
                  );
                })}
            </div>

            {hover && (
              <div
                className={
                  "timeline-skimmer" + (razorActive ? " is-razor" : "")
                }
                style={{ left: hover.x }}
                aria-hidden="true"
              >
                {!razorActive && (
                  <span className="timeline-skimmer-badge mono">
                    {formatSec(hover.sec)}
                  </span>
                )}
              </div>
            )}

            <div
              className="global-playhead"
              style={{ left: currentTimeSec * pps }}
            >
              <span />
            </div>

            {toast && (
              <div key={toast.id} className="timeline-edit-toast" role="status">
                <Check size={13} />
                <span>{toast.text}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="timeline-footer">
        <span className="timeline-counts">
          <span>{timeline.motionTrack.length} 个动效镜头</span>
          <span>{timeline.subtitleTrack.length} 条字幕</span>
          <span>{timeline.fps} fps</span>
        </span>
        <span className="timeline-footer-help">
          <kbd>V</kbd> 选择 <kbd>B</kbd> 剃刀 <kbd>S</kbd> 分割 <kbd>空格</kbd>{" "}
          播放
        </span>
      </div>
    </section>
  );
}

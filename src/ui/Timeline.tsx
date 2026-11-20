import {
  useState,
  useRef,
  useEffect,
  type DragEvent,
  type PointerEvent,
} from "react";
import {
  Film,
  Music2,
  Captions,
  Scissors,
  Trash2,
  Undo2,
  Redo2,
  Copy,
  Plus,
  Magnet,
  MousePointer2,
  ZoomIn,
  ZoomOut,
  Scan,
  LockKeyhole,
  LockKeyholeOpen,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  Project,
  Clip,
  Command,
  AtomicOperationRecord,
} from "../core/types";
import { operationTarget, operationNames } from "./OperationTrace";
import { clipDurationMs, formatTimecode } from "../core/time";
import { cueRange, timelineDurationMs } from "../core/subtitles";
import { layerOf } from "./videoLayout";
import { thumbUrl } from "./api";
const short = (n: number) => formatTimecode(n).replace(/^00:/, "").slice(0, -1);
type Props = {
  operation?: AtomicOperationRecord;
  operationApplied?: boolean;
  temporary?: boolean;
  project: Project;
  playhead: number;
  selected: string;
  disabled: boolean;
  onSeek: (ms: number) => void;
  onSelect: (id: string) => void;
  onEdit: (commands: Command[], label: string) => unknown;
  onAction: (route: string, body?: unknown) => unknown;
  onImport: () => void;
  onCaptions: () => void;
};
export function Timeline(p: Props) {
  const [zoom, setZoom] = useState(1),
    [width, setWidth] = useState(760),
    [snap, setSnap] = useState(true),
    [drop, setDrop] = useState<{
      track: string;
      layer: number;
      time: number;
    } | null>(null),
    [trim, setTrim] = useState<{
      id: string;
      start: number;
      end: number;
    } | null>(null);
  const [scrollY, setScrollY] = useState(0);
  const dragId = useRef("");
  const scroll = useRef<HTMLDivElement>(null),
    muteHistory = useRef(new Map<string, number>()),
    dragRef = useRef<{
      id: string;
      side: "start" | "end";
      x: number;
      source: number;
      out: number;
    } | null>(null);
  const duration = timelineDurationMs(p.project.clips),
    seconds = Math.max(10, duration / 1000 + 2),
    pps = (width / seconds) * zoom,
    canvas = Math.max(width, seconds * pps),
    selected = p.project.clips.find((c) => c.id === p.selected);
  const tick =
    pps >= 100
      ? 0.5
      : pps >= 50
        ? 1
        : pps >= 20
          ? 2
          : pps >= 8
            ? 5
            : pps >= 2
              ? 15
              : 60;
  useEffect(() => {
    if (!scroll.current) return;
    const observer = new ResizeObserver(([e]) =>
      setWidth(Math.max(150, e.contentRect.width)),
    );
    observer.observe(scroll.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!scroll.current || !p.playhead) return;
    const x = (p.playhead / 1000) * pps;
    const el = scroll.current;
    if (x > el.scrollLeft + el.clientWidth - 50 || x < el.scrollLeft)
      el.scrollLeft = Math.max(0, x - el.clientWidth / 3);
  }, [Math.floor(p.playhead / 1000), zoom]);
  const canSplit =
    selected &&
    !selected.locked &&
    p.playhead > selected.timelineInMs + 40 &&
    p.playhead < selected.timelineInMs + clipDurationMs(selected) - 40;
  const split = () => {
    if (selected)
      void p.onEdit(
        [
          {
            type: "split",
            clipId: selected.id,
            atMs: p.playhead,
            rightId: "clip_" + crypto.randomUUID(),
          },
        ],
        "分割片段",
      );
  };
  const maxLayer = Math.max(0, ...p.project.clips.map(layerOf));
  const lanes = [
    ...Array.from({ length: maxLayer + 1 }, (_, i) => ({
      track: "video" as const,
      layer: maxLayer - i,
    })),
    { track: "audio" as const, layer: 0 },
    { track: "subtitle" as const, layer: 0 },
  ];
  const matches = (c: Clip, track: string, layer: number) =>
    c.track === track && (track !== "video" || layerOf(c) === layer);
  function dragTime(e: DragEvent, track: string, layer: number) {
    const raw = Math.max(
      0,
      ((e.clientX - e.currentTarget.getBoundingClientRect().left) / pps) * 1000,
    );
    const dragged = p.project.clips.find(
      (c) =>
        c.id === (dragId.current || e.dataTransfer.getData("text/jingxu-clip")),
    );
    const d = dragged ? clipDurationMs(dragged) : 0;
    const candidates = [
      0,
      ...p.project.clips
        .filter((c) => matches(c, track, layer) && c.id !== dragged?.id)
        .flatMap((c) => {
          const start =
            c.timelineInMs -
            (dragged &&
            track !== "video" &&
            c.timelineInMs >= dragged.timelineInMs + d
              ? d
              : 0);
          return [start, start + clipDurationMs(c)];
        }),
    ];
    return snap
      ? candidates.reduce(
          (best, x) => (Math.abs(x - raw) < Math.abs(best - raw) ? x : best),
          0,
        )
      : Math.round(raw);
  }
  function trimStart(e: PointerEvent, clip: Clip, side: "start" | "end") {
    if (p.disabled || clip.locked) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      id: clip.id,
      side,
      x: e.clientX,
      source: clip.sourceInMs,
      out: clip.sourceOutMs,
    };
    setTrim({ id: clip.id, start: clip.sourceInMs, end: clip.sourceOutMs });
  }
  function trimMove(e: PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const c = p.project.clips.find((c) => c.id === d.id)!;
    const a = p.project.assets.find((a) => a.id === c.assetId);
    const delta = Math.round(((e.clientX - d.x) / pps) * 1000);
    setTrim({
      id: d.id,
      start:
        d.side === "start"
          ? Math.max(0, Math.min(d.out - 80, d.source + delta))
          : d.source,
      end:
        d.side === "end"
          ? Math.max(
              d.source + 80,
              Math.min(
                a?.kind === "image" ? 86400000 : a?.durationMs || d.out,
                d.out + delta,
              ),
            )
          : d.out,
    });
  }
  function trimEnd(e: PointerEvent) {
    if (!dragRef.current || !trim) return;
    const d = dragRef.current;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (trim.start !== d.source || trim.end !== d.out)
      void p.onEdit(
        [
          {
            type: "trim",
            clipId: d.id,
            sourceInMs: trim.start,
            sourceOutMs: trim.end,
          },
        ],
        "拖动裁切片段",
      );
    setTrim(null);
  }
  return (
    <section className="timeline pro-timeline" aria-label="多轨时间线">
      <div className="timeline-toolbar">
        <div className="timeline-tools">
          <button
            className="icon-button active"
            title="选择工具"
            aria-label="选择工具"
          >
            <MousePointer2 />
          </button>
          <span className="tool-separator" />
          <button
            className="icon-button"
            title="撤销（⌘/Ctrl Z）"
            aria-label="撤销"
            disabled={p.disabled || !p.project.undoStack.length}
            onClick={() => p.onAction("undo")}
          >
            <Undo2 />
          </button>
          <button
            className="icon-button"
            title="重做"
            aria-label="重做"
            disabled={p.disabled || !p.project.redoStack.length}
            onClick={() => p.onAction("redo")}
          >
            <Redo2 />
          </button>
          <span className="tool-separator" />
          <button
            className="timeline-tool"
            disabled={p.disabled || !canSplit}
            onClick={split}
            title="分割（S）"
          >
            <Scissors />
            <span>分割</span>
          </button>
          <button
            className="icon-button"
            title="复制片段"
            aria-label="复制片段"
            disabled={p.disabled || !selected || selected.locked}
            onClick={() => {
              if (selected)
                void p.onAction("duplicate", { clipId: selected.id });
            }}
          >
            <Copy />
          </button>
          <button
            className="icon-button"
            title="删除片段（Delete）"
            aria-label="删除片段"
            disabled={
              p.disabled || !selected || selected.locked || selected.mustKeep
            }
            onClick={() => {
              if (selected)
                void p.onEdit(
                  [{ type: "delete", clipId: selected.id, ripple: true }],
                  "删除片段",
                );
            }}
          >
            <Trash2 />
          </button>
          <span className="tool-separator" />
          <button
            className={"icon-button " + (snap ? "active" : "")}
            aria-label="切换时间线吸附"
            aria-pressed={snap}
            title="拖动吸附到片段边界"
            onClick={() => setSnap(!snap)}
          >
            <Magnet />
          </button>
          <span className="timeline-tip">
            {trim
              ? "松开以应用裁切"
              : selected
                ? "拖动可调整顺序，边缘可裁切"
                : "选择片段开始精修"}
          </span>
        </div>
        <div className="timeline-zoom">
          <button
            className="icon-button"
            aria-label="缩小时间线"
            disabled={zoom <= 1}
            onClick={() => setZoom(Math.max(1, zoom - 0.5))}
          >
            <ZoomOut />
          </button>
          <input
            aria-label="时间线缩放"
            type="range"
            min={1}
            max={8}
            step={0.25}
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
          <button
            className="icon-button"
            aria-label="放大时间线"
            disabled={zoom >= 8}
            onClick={() => setZoom(Math.min(8, zoom + 0.5))}
          >
            <ZoomIn />
          </button>
          <button
            className="icon-button"
            aria-label="时间线适应窗口"
            title="适应窗口"
            onClick={() => setZoom(1)}
          >
            <Scan />
          </button>
        </div>
      </div>
      <div className="timeline-layout">
        <div className="track-labels" style={{ overflow: "hidden" }}>
          <div style={{ transform: `translateY(${-scrollY}px)` }}>
            <div className="track-label-ruler">
              <span className="mono">{short(p.playhead)}</span>
            </div>
            {lanes.map(({ track, layer }) => {
              const clips = p.project.clips.filter((c) =>
                  matches(c, track, layer),
                ),
                locked = clips.length > 0 && clips.every((c) => c.locked),
                muted = clips.length > 0 && clips.every((c) => c.volume === 0);
              return (
                <div
                  className={"pro-track-label " + track}
                  key={`${track}-${layer}`}
                >
                  <div className="row">
                    {track === "video" ? (
                      <Film />
                    ) : track === "audio" ? (
                      <Music2 />
                    ) : (
                      <Captions />
                    )}
                    <span>
                      {track === "video"
                        ? `V${layer + 1} ${layer ? "叠加" : "主画面"}`
                        : track === "audio"
                          ? "音频"
                          : "字幕"}
                    </span>
                  </div>
                  {track !== "subtitle" && (
                    <div className="track-switches">
                      <button
                        aria-label={
                          (locked ? "解锁" : "锁定") +
                          (track === "video" ? "视频轨" : "音频轨")
                        }
                        className={locked ? "active" : ""}
                        disabled={p.disabled || !clips.length}
                        onClick={() =>
                          p.onEdit(
                            clips.map((c) => ({
                              type: "setLock",
                              clipId: c.id,
                              locked: !locked,
                            })),
                            "切换轨道锁定",
                          )
                        }
                      >
                        {locked ? <LockKeyhole /> : <LockKeyholeOpen />}
                      </button>
                      <button
                        aria-label={
                          (muted ? "取消静音" : "静音") +
                          (track === "video" ? "视频轨" : "音频轨")
                        }
                        className={muted ? "active" : ""}
                        disabled={p.disabled || !clips.length || locked}
                        onClick={() =>
                          p.onEdit(
                            clips.map((c) => {
                              if (!muted)
                                muteHistory.current.set(c.id, c.volume);
                              return {
                                type: "setVolume",
                                clipId: c.id,
                                volume: muted
                                  ? (muteHistory.current.get(c.id) ?? 1)
                                  : 0,
                              };
                            }),
                            "切换轨道声音",
                          )
                        }
                      >
                        {muted ? <VolumeX /> : <Volume2 />}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div
          className="timeline-scroll"
          ref={scroll}
          onScroll={(e) => setScrollY(e.currentTarget.scrollTop)}
        >
          <div className="timeline-canvas" style={{ width: canvas }}>
            {p.operation && (
              <div
                className={
                  "timeline-operation-marker" +
                  (p.operationApplied ? " applied" : "")
                }
                style={{
                  left:
                    ((operationTarget(
                      p.operation,
                      p.project.clips,
                      p.operationApplied,
                    ).at || 0) /
                      1000) *
                    pps,
                }}
                aria-label="时间线操作标注"
              >
                <span>
                  {p.operationApplied ? "已执行" : "下一步"} ·{" "}
                  {operationNames[p.operation.operationType] ||
                    p.operation.operationType}
                </span>
              </div>
            )}
            <div
              className="pro-ruler"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                p.onSeek(
                  ((e.clientX - e.currentTarget.getBoundingClientRect().left) /
                    pps) *
                    1000,
                );
              }}
              onPointerMove={(e) => {
                if (e.buttons === 1)
                  p.onSeek(
                    ((e.clientX -
                      e.currentTarget.getBoundingClientRect().left) /
                      pps) *
                      1000,
                  );
              }}
            >
              {Array.from(
                { length: Math.min(600, Math.ceil(seconds / tick) + 1) },
                (_, i) => (
                  <span key={i} style={{ left: i * tick * pps }}>
                    {tick < 1
                      ? short(i * tick * 1000).slice(0, -1)
                      : short(i * tick * 1000).split(".")[0]}
                    <i />
                  </span>
                ),
              )}
            </div>
            {lanes.map(({ track, layer }) => (
              <div
                key={`${track}-${layer}`}
                className={"pro-lane " + track}
                style={{ backgroundSize: `${tick * pps}px 100%` }}
                onClick={(e) =>
                  p.onSeek(
                    ((e.clientX -
                      e.currentTarget.getBoundingClientRect().left) /
                      pps) *
                      1000,
                  )
                }
                onDragOver={(e) => {
                  if (track === "subtitle" || p.disabled) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setDrop({ track, layer, time: dragTime(e, track, layer) });
                }}
                onDragLeave={() => setDrop(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData("text/jingxu-clip");
                  const c = p.project.clips.find(
                    (c) => c.id === id && matches(c, track, layer),
                  );
                  if (c && !c.locked)
                    void p.onEdit(
                      [
                        {
                          type: "move",
                          clipId: id,
                          timelineInMs: drop?.time ?? dragTime(e, track, layer),
                          ...(track === "video" ? { ripple: false } : {}),
                        },
                      ],
                      "移动片段",
                    );
                  setDrop(null);
                }}
              >
                {track === "subtitle"
                  ? p.project.cues
                      .filter((c) => c.role === "source")
                      .map((c) => {
                        const r = cueRange(c, p.project.clips);
                        return (
                          r && (
                            <button
                              className="timeline-cue"
                              key={c.id}
                              title={c.text}
                              style={{
                                left: (r.inMs / 1000) * pps,
                                width: Math.max(
                                  8,
                                  ((r.outMs - r.inMs) / 1000) * pps,
                                ),
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                p.onSeek(r.inMs);
                                p.onCaptions();
                              }}
                            >
                              <Captions />
                              {c.text}
                            </button>
                          )
                        );
                      })
                  : p.project.clips
                      .filter((c) => matches(c, track, layer))
                      .map((c) => {
                        const a = p.project.assets.find(
                            (a) => a.id === c.assetId,
                          ),
                          currentTrim = trim?.id === c.id ? trim : null;
                        return (
                          <div
                            role="button"
                            tabIndex={0}
                            aria-label={"片段 " + (a?.name || c.id)}
                            aria-pressed={p.selected === c.id}
                            className={
                              "timeline-clip " +
                              (p.selected === c.id ? "selected " : "") +
                              (c.locked ? "locked" : "")
                            }
                            key={c.id}
                            title={a?.name}
                            draggable={!p.disabled && !c.locked}
                            onDragStart={(e) => {
                              dragId.current = c.id;
                              e.dataTransfer.setData("text/jingxu-clip", c.id);
                              e.dataTransfer.effectAllowed = "move";
                              p.onSelect(c.id);
                            }}
                            onDragEnd={() => {
                              dragId.current = "";
                              setDrop(null);
                            }}
                            style={{
                              left: (c.timelineInMs / 1000) * pps,
                              width: Math.max(
                                6,
                                ((currentTrim
                                  ? currentTrim.end - currentTrim.start
                                  : clipDurationMs(c)) /
                                  1000) *
                                  pps,
                              ),
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              p.onSelect(c.id);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                p.onSelect(c.id);
                                p.onSeek(c.timelineInMs);
                              }
                            }}
                          >
                            {track === "video" && a && (
                              <div
                                className="clip-filmstrip"
                                style={{
                                  backgroundImage: `url("${thumbUrl(p.project.id, a.id)}")`,
                                }}
                              />
                            )}
                            {a?.hasAudio && (
                              <div
                                className="clip-waveform"
                                style={{
                                  backgroundImage: `url("/api/projects/${p.project.id}/waveform?id=${a.id}")`,
                                  backgroundSize: `${(a.durationMs / 1000) * pps}px 100%`,
                                  backgroundPositionX: `${(-c.sourceInMs / 1000) * pps}px`,
                                }}
                              />
                            )}
                            <div className="clip-label">
                              {c.locked ? (
                                <LockKeyhole />
                              ) : track === "video" ? (
                                <Film />
                              ) : (
                                <Music2 />
                              )}
                              <span>{a?.name || "素材缺失"}</span>
                            </div>
                            {!c.locked && (
                              <>
                                <span
                                  className="trim-handle start"
                                  role="slider"
                                  aria-label="拖动片段入点"
                                  aria-valuemin={0}
                                  aria-valuemax={c.sourceOutMs}
                                  aria-valuenow={c.sourceInMs}
                                  aria-valuetext={short(c.sourceInMs)}
                                  tabIndex={-1}
                                  onPointerDown={(e) =>
                                    trimStart(e, c, "start")
                                  }
                                  onPointerMove={trimMove}
                                  onPointerUp={trimEnd}
                                  onPointerCancel={() => {
                                    dragRef.current = null;
                                    setTrim(null);
                                  }}
                                />
                                <span
                                  className="trim-handle end"
                                  role="slider"
                                  aria-label="拖动片段出点"
                                  aria-valuemin={c.sourceInMs}
                                  aria-valuemax={
                                    a?.kind === "image"
                                      ? 86400000
                                      : a?.durationMs || c.sourceOutMs
                                  }
                                  aria-valuenow={c.sourceOutMs}
                                  aria-valuetext={short(c.sourceOutMs)}
                                  tabIndex={-1}
                                  onPointerDown={(e) => trimStart(e, c, "end")}
                                  onPointerMove={trimMove}
                                  onPointerUp={trimEnd}
                                  onPointerCancel={() => {
                                    dragRef.current = null;
                                    setTrim(null);
                                  }}
                                />
                              </>
                            )}
                            {currentTrim && (
                              <span className="trim-time">
                                {short(currentTrim.end - currentTrim.start)}
                              </span>
                            )}
                          </div>
                        );
                      })}
                {!p.project.clips.some((c) => matches(c, track, layer)) && (
                  <div className="lane-placeholder">
                    {track === "video" ? (
                      <>
                        <Plus />
                        {layer
                          ? "从素材卡片添加画中画"
                          : "导入素材，开始你的剪辑"}
                      </>
                    ) : track === "audio" ? (
                      "添加音乐或配音"
                    ) : (
                      "对白字幕会显示在这里"
                    )}
                  </div>
                )}
                {drop?.track === track && drop.layer === layer && (
                  <div
                    className="drop-line"
                    style={{ left: (drop.time / 1000) * pps }}
                  />
                )}
              </div>
            ))}
            <div
              className="global-playhead"
              style={{ left: (p.playhead / 1000) * pps }}
            >
              <span />
            </div>
          </div>
        </div>
      </div>
      <div className="timeline-footer">
        <span className="row">
          <span className="status-dot" />
          {p.temporary ? "暂存结果 · 未保存" : "工程自动保存"}
        </span>
        <span>
          {p.project.clips.length} 个片段 <i />{" "}
          {p.project.cues.filter((c) => c.role === "source").length} 条字幕
        </span>
        <span className="timeline-footer-help">
          空格 播放 <kbd>← →</kbd> 逐帧 <kbd>S</kbd> 分割
        </span>
      </div>
    </section>
  );
}

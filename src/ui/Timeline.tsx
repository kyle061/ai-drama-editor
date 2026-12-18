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
  ArrowLeftToLine,
  ArrowRightToLine,
  AlignHorizontalSpaceAround,
  Star,
  Zap,
} from "lucide-react";
import type { Project, Clip, Command } from "../core/types";
import { clipDurationMs, clipSpeed, formatTimecode } from "../core/time";
import { cueRange, timelineDurationMs } from "../core/subtitles";
import { thumbUrl } from "./api";

const short = (n: number) => formatTimecode(n).replace(/^00:/, "").slice(0, -1);

type Props = {
  project: Project;
  playhead: number;
  selected: string;
  tool: "select" | "razor";
  disabled: boolean;
  onTool: (tool: "select" | "razor") => void;
  onSeek: (ms: number) => void;
  onSelect: (id: string) => void;
  onEdit: (commands: Command[], label: string) => unknown;
  onAction: (route: string, body?: unknown, label?: string) => unknown;
  onImport: () => void;
  onCaptions: () => void;
  onAddCueAtPlayhead: () => void;
};

export function Timeline(p: Props) {
  const [zoom, setZoom] = useState(1),
    [width, setWidth] = useState(760),
    [snap, setSnap] = useState(true),
    [drop, setDrop] = useState<{ track: string; time: number } | null>(null),
    [razorX, setRazorX] = useState<number | null>(null),
    [trim, setTrim] = useState<{
      id: string;
      side: "start" | "end";
      start: number;
      end: number;
      origStart: number;
    } | null>(null);
  const dragId = useRef("");
  const scroll = useRef<HTMLDivElement>(null),
    muteHistory = useRef(new Map<string, number>()),
    dragRef = useRef<{
      id: string;
      side: "start" | "end";
      x: number;
      source: number;
      out: number;
      speed: number;
    } | null>(null);

  const duration = timelineDurationMs(p.project.clips),
    seconds = Math.max(10, duration / 1000 + 2),
    pps = (width / seconds) * zoom,
    canvas = Math.max(width, seconds * pps);

  const selected = p.project.clips.find((c) => c.id === p.selected);
  // Target clip for split / trim-to-playhead: prefer selected if playhead is inside it, else clip under playhead!
  const clipUnderPlayhead =
    selected &&
    !selected.locked &&
    p.playhead > selected.timelineInMs + 40 &&
    p.playhead < selected.timelineInMs + clipDurationMs(selected) - 40
      ? selected
      : p.project.clips.find(
          (c) =>
            c.track === "video" &&
            !c.locked &&
            p.playhead > c.timelineInMs + 40 &&
            p.playhead < c.timelineInMs + clipDurationMs(c) - 40,
        );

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

  const splitAt = (clip: Clip, atMs: number) => {
    const dur = clipDurationMs(clip);
    if (clip.locked || atMs <= clip.timelineInMs + 40 || atMs >= clip.timelineInMs + dur - 40)
      return;
    void p.onEdit(
      [
        {
          type: "split",
          clipId: clip.id,
          atMs: Math.round(atMs),
          rightId: "clip_" + crypto.randomUUID(),
        },
      ],
      "分割片段",
    );
  };

  const trimLeftToPlayhead = () => {
    if (!clipUnderPlayhead) return;
    const spd = clipSpeed(clipUnderPlayhead);
    const nextIn = Math.round(
      clipUnderPlayhead.sourceInMs +
        (p.playhead - clipUnderPlayhead.timelineInMs) * spd,
    );
    if (clipUnderPlayhead.sourceOutMs - nextIn < 80) return;
    void p.onEdit(
      [
        {
          type: "trim",
          clipId: clipUnderPlayhead.id,
          sourceInMs: nextIn,
        },
      ],
      "裁去左侧至播放头",
    );
    p.onSeek(clipUnderPlayhead.timelineInMs);
  };

  const trimRightToPlayhead = () => {
    if (!clipUnderPlayhead) return;
    const spd = clipSpeed(clipUnderPlayhead);
    const nextOut = Math.round(
      clipUnderPlayhead.sourceInMs +
        (p.playhead - clipUnderPlayhead.timelineInMs) * spd,
    );
    if (nextOut - clipUnderPlayhead.sourceInMs < 80) return;
    void p.onEdit(
      [
        {
          type: "trim",
          clipId: clipUnderPlayhead.id,
          sourceOutMs: nextOut,
        },
      ],
      "裁去右侧至播放头",
    );
  };

  const hasVideoGap = (() => {
    const vids = p.project.clips
      .filter((c) => c.track === "video")
      .sort((a, b) => a.timelineInMs - b.timelineInMs);
    if (!vids.length) return false;
    if (vids[0].timelineInMs > 30) return true;
    return vids.some(
      (c, i) =>
        i > 0 &&
        c.timelineInMs >
          vids[i - 1].timelineInMs + clipDurationMs(vids[i - 1]) + 30,
    );
  })();

  function dragTime(e: DragEvent, track: string) {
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
      p.playhead,
      ...p.project.clips
        .filter((c) => c.track === track && c.id !== dragged?.id)
        .flatMap((c) => {
          const start =
            c.timelineInMs -
            (dragged && c.timelineInMs >= dragged.timelineInMs + d ? d : 0);
          return [Math.max(0, start), Math.max(0, start + clipDurationMs(c))];
        }),
    ];
    if (!snap) return Math.round(raw);
    const best = candidates.reduce(
      (b, x) => (Math.abs(x - raw) < Math.abs(b - raw) ? x : b),
      0,
    );
    return Math.abs(best - raw) < Math.max(400, (18 / pps) * 1000)
      ? Math.round(best)
      : Math.round(raw);
  }

  function trimStart(e: PointerEvent, clip: Clip, side: "start" | "end") {
    if (p.disabled || clip.locked) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const speed = clipSpeed(clip);
    dragRef.current = {
      id: clip.id,
      side,
      x: e.clientX,
      source: clip.sourceInMs,
      out: clip.sourceOutMs,
      speed,
    };
    setTrim({
      id: clip.id,
      side,
      start: clip.sourceInMs,
      end: clip.sourceOutMs,
      origStart: clip.sourceInMs,
    });
  }

  function trimMove(e: PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const c = p.project.clips.find((c) => c.id === d.id);
    if (!c) return;
    const a = p.project.assets.find((a) => a.id === c.assetId);
    const deltaSource = Math.round((((e.clientX - d.x) / pps) * 1000) * d.speed);
    setTrim({
      id: d.id,
      side: d.side,
      origStart: d.source,
      start:
        d.side === "start"
          ? Math.max(0, Math.min(d.out - 80, d.source + deltaSource))
          : d.source,
      end:
        d.side === "end"
          ? Math.max(
              d.source + 80,
              Math.min(
                a?.kind === "image" ? 86400000 : a?.durationMs || d.out,
                d.out + deltaSource,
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

  const pauses = (p.project.analysis?.beats ?? []).filter(
    (b) => b.kind === "pause",
  );
  const climaxes = (p.project.analysis?.beats ?? []).filter(
    (b) => b.kind === "conflict",
  );

  return (
    <section
      className={"timeline pro-timeline " + (p.tool === "razor" ? "razor-mode" : "")}
      aria-label="多轨时间线"
    >
      <div className="timeline-toolbar">
        <div className="timeline-tools">
          <button
            className={"icon-button " + (p.tool === "select" ? "active" : "")}
            title="选择工具（V）"
            aria-label="选择工具"
            aria-pressed={p.tool === "select"}
            onClick={() => p.onTool("select")}
          >
            <MousePointer2 />
          </button>
          <button
            className={"icon-button " + (p.tool === "razor" ? "active" : "")}
            title="剃刀切分工具（C）：点击片段任意位置直接切开"
            aria-label="剃刀切分工具"
            aria-pressed={p.tool === "razor"}
            onClick={() => p.onTool(p.tool === "razor" ? "select" : "razor")}
          >
            <Scissors />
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
            title="重做（⌘/Ctrl ⇧ Z）"
            aria-label="重做"
            disabled={p.disabled || !p.project.redoStack.length}
            onClick={() => p.onAction("redo")}
          >
            <Redo2 />
          </button>
          <span className="tool-separator" />
          <button
            className="timeline-tool"
            disabled={p.disabled || !clipUnderPlayhead}
            onClick={() =>
              clipUnderPlayhead && splitAt(clipUnderPlayhead, p.playhead)
            }
            title="在播放头处分割（S）"
          >
            <Scissors />
            <span>分割</span>
          </button>
          <button
            className="icon-button"
            title="裁去左侧至播放头（Q）"
            aria-label="裁去左侧"
            disabled={p.disabled || !clipUnderPlayhead}
            onClick={trimLeftToPlayhead}
          >
            <ArrowLeftToLine />
          </button>
          <button
            className="icon-button"
            title="裁去右侧至播放头（W）"
            aria-label="裁去右侧"
            disabled={p.disabled || !clipUnderPlayhead}
            onClick={trimRightToPlayhead}
          >
            <ArrowRightToLine />
          </button>
          <button
            className="icon-button"
            title="复制选中片段"
            aria-label="复制片段"
            disabled={p.disabled || !selected || selected.locked}
            onClick={() => {
              if (selected)
                void p.onAction("duplicate", { clipId: selected.id }, "复制片段");
            }}
          >
            <Copy />
          </button>
          <button
            className="icon-button"
            title="波纹删除选中片段（Delete）"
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
          {hasVideoGap && (
            <button
              className="timeline-tool"
              title="一键消除视频轨黑屏空隙"
              disabled={p.disabled}
              onClick={() =>
                void p.onEdit(
                  [{ type: "closeGaps", track: "video" }],
                  "清理空隙",
                )
              }
            >
              <AlignHorizontalSpaceAround />
              <span>清隙</span>
            </button>
          )}
          <span className="tool-separator" />
          <button
            className="timeline-tool"
            title="在当前播放头添加一句字幕"
            disabled={p.disabled || !p.project.clips.length}
            onClick={p.onAddCueAtPlayhead}
          >
            <Captions />
            <span>+字幕</span>
          </button>
          <button
            className={"icon-button " + (snap ? "active" : "")}
            aria-label="切换时间线吸附"
            aria-pressed={snap}
            title="拖动吸附到片段边界与播放头"
            onClick={() => setSnap(!snap)}
          >
            <Magnet />
          </button>
          <span className="timeline-tip">
            {trim
              ? "松开以应用裁切"
              : p.tool === "razor"
                ? "剃刀模式：点击片段任意位置直接切开（按 V 返回选择）"
                : selected
                  ? "点击片段定位播放头，拖拽排序或裁切边缘"
                  : "点击轨道或按 C 切换剃刀直接剪辑"}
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
            max={12}
            step={0.25}
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          />
          <button
            className="icon-button"
            aria-label="放大时间线"
            disabled={zoom >= 12}
            onClick={() => setZoom(Math.min(12, zoom + 0.5))}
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
        <div className="track-labels">
          <div className="track-label-ruler">
            <span className="mono">{short(p.playhead)}</span>
          </div>
          {(["video", "audio", "subtitle"] as const).map((track) => {
            const clips = p.project.clips.filter((c) => c.track === track),
              locked = clips.length > 0 && clips.every((c) => c.locked),
              muted = clips.length > 0 && clips.every((c) => c.volume === 0);
            return (
              <div className={"pro-track-label " + track} key={track}>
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
                      ? "视频"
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
                            if (!muted) muteHistory.current.set(c.id, c.volume);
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
        <div
          className="timeline-scroll"
          ref={scroll}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              setZoom((z) =>
                Math.max(1, Math.min(12, z + (e.deltaY < 0 ? 0.5 : -0.5))),
              );
            }
          }}
        >
          <div className="timeline-canvas" style={{ width: canvas }}>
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
            {(["video", "audio", "subtitle"] as const).map((track) => (
              <div
                key={track}
                className={"pro-lane " + track}
                style={{ backgroundSize: `${tick * pps}px 100%` }}
                onPointerMove={(e) => {
                  if (p.tool === "razor" && track !== "subtitle") {
                    setRazorX(
                      e.clientX - e.currentTarget.getBoundingClientRect().left,
                    );
                  } else if (razorX !== null) {
                    setRazorX(null);
                  }
                }}
                onPointerLeave={() => {
                  if (razorX !== null) setRazorX(null);
                }}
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
                  e.dataTransfer.dropEffect = e.dataTransfer.types.includes(
                    "text/jingxu-asset",
                  )
                    ? "copy"
                    : "move";
                  setDrop({ track, time: dragTime(e, track) });
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDrop(null);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const targetTime = drop?.time ?? dragTime(e, track);
                  const assetId = e.dataTransfer.getData("text/jingxu-asset");
                  if (assetId) {
                    void p.onAction(
                      "append",
                      { assetId, timelineInMs: targetTime },
                      "拖入素材到时间线",
                    );
                    setDrop(null);
                    return;
                  }
                  const id =
                    dragId.current ||
                    e.dataTransfer.getData("text/jingxu-clip");
                  const c = p.project.clips.find(
                    (c) => c.id === id && c.track === track,
                  );
                  if (c && !c.locked)
                    void p.onEdit(
                      [
                        {
                          type: "move",
                          clipId: id,
                          timelineInMs: targetTime,
                        },
                      ],
                      "移动片段",
                    );
                  dragId.current = "";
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
                                  12,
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
                      .filter((c) => c.track === track)
                      .map((c) => {
                        const a = p.project.assets.find(
                          (a) => a.id === c.assetId,
                        );
                        const spd = clipSpeed(c);
                        const currentTrim = trim?.id === c.id ? trim : null;
                        const visualInMs = currentTrim
                          ? c.timelineInMs +
                            (currentTrim.start - currentTrim.origStart) / spd
                          : c.timelineInMs;
                        const visualDurMs = currentTrim
                          ? (currentTrim.end - currentTrim.start) / spd
                          : clipDurationMs(c);
                        const clipPauses =
                          track === "video"
                            ? pauses.filter(
                                (b) =>
                                  b.assetId === c.assetId &&
                                  b.sourceOutMs > c.sourceInMs &&
                                  b.sourceInMs < c.sourceOutMs,
                              )
                            : [];
                        const clipClimaxes =
                          track === "video"
                            ? climaxes.filter(
                                (b) =>
                                  b.assetId === c.assetId &&
                                  b.sourceOutMs > c.sourceInMs &&
                                  b.sourceInMs < c.sourceOutMs,
                              )
                            : [];

                        return (
                          <div
                            role="button"
                            tabIndex={0}
                            aria-label={"片段 " + (a?.name || c.id)}
                            aria-pressed={p.selected === c.id}
                            className={
                              "timeline-clip " +
                              (p.selected === c.id ? "selected " : "") +
                              (c.locked ? "locked " : "") +
                              (c.mustKeep ? "must-keep" : "")
                            }
                            key={c.id}
                            title={`${a?.name || c.id} · ${(clipDurationMs(c) / 1000).toFixed(1)}s${spd !== 1 ? ` · ${spd}x` : ""}`}
                            draggable={
                              !p.disabled &&
                              !c.locked &&
                              p.tool === "select" &&
                              !trim
                            }
                            onDragStart={(e) => {
                              if (dragRef.current) {
                                e.preventDefault();
                                return;
                              }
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
                              left: (visualInMs / 1000) * pps,
                              width: Math.max(8, (visualDurMs / 1000) * pps),
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              const laneRect =
                                e.currentTarget.parentElement!.getBoundingClientRect();
                              const clickMs = Math.max(
                                0,
                                ((e.clientX - laneRect.left) / pps) * 1000,
                              );
                              p.onSeek(clickMs);
                              if (p.tool === "razor") {
                                splitAt(c, clickMs);
                              } else {
                                p.onSelect(c.id);
                              }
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
                                  backgroundSize: `${(a.durationMs / 1000 / spd) * pps}px 100%`,
                                  backgroundPositionX: `${(-c.sourceInMs / 1000 / spd) * pps}px`,
                                }}
                              />
                            )}
                            {/* Detected silence & climax visual markers */}
                            {clipPauses.map((b) => {
                              const sIn = Math.max(c.sourceInMs, b.sourceInMs);
                              const sOut = Math.min(
                                c.sourceOutMs,
                                b.sourceOutMs,
                              );
                              const leftPct =
                                ((sIn - c.sourceInMs) /
                                  (c.sourceOutMs - c.sourceInMs)) *
                                100;
                              const widthPct =
                                ((sOut - sIn) /
                                  (c.sourceOutMs - c.sourceInMs)) *
                                100;
                              return (
                                <span
                                  key={b.id}
                                  className="clip-marker silence"
                                  title="检测到的静音停顿"
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${Math.max(1.5, widthPct)}%`,
                                  }}
                                />
                              );
                            })}
                            {clipClimaxes.map((b) => {
                              const sIn = Math.max(c.sourceInMs, b.sourceInMs);
                              const sOut = Math.min(
                                c.sourceOutMs,
                                b.sourceOutMs,
                              );
                              const leftPct =
                                ((sIn - c.sourceInMs) /
                                  (c.sourceOutMs - c.sourceInMs)) *
                                100;
                              const widthPct =
                                ((sOut - sIn) /
                                  (c.sourceOutMs - c.sourceInMs)) *
                                100;
                              return (
                                <span
                                  key={b.id}
                                  className="clip-marker climax"
                                  title="高能情绪峰值"
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${Math.max(2, widthPct)}%`,
                                  }}
                                />
                              );
                            })}
                            {c.transitionIn && (
                              <span
                                className={
                                  "clip-trans in " + c.transitionIn.type
                                }
                                title={
                                  c.transitionIn.type === "flash"
                                    ? "闪白入场"
                                    : "淡入"
                                }
                              />
                            )}
                            {c.transitionOut && (
                              <span
                                className="clip-trans out"
                                title="淡出"
                              />
                            )}
                            <div className="clip-label">
                              {c.locked ? (
                                <LockKeyhole />
                              ) : c.mustKeep ? (
                                <Star />
                              ) : track === "video" ? (
                                <Film />
                              ) : (
                                <Music2 />
                              )}
                              <span>{a?.name || "素材缺失"}</span>
                              {spd !== 1 && (
                                <em className="clip-badge">{spd}x</em>
                              )}
                              {c.transitionIn?.type === "flash" && (
                                <em className="clip-badge flash">
                                  <Zap />
                                </em>
                              )}
                            </div>
                            {!c.locked && p.tool === "select" && (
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
                                {short(visualDurMs)}
                              </span>
                            )}
                          </div>
                        );
                      })}
                {!p.project.clips.some((c) => c.track === track) && (
                  <div className="lane-placeholder">
                    {track === "video" ? (
                      <>
                        <Plus />
                        导入素材或从左侧拖入视频，开始剪辑
                      </>
                    ) : track === "audio" ? (
                      "拖入背景音乐或配音"
                    ) : (
                      "对白字幕会显示在这里，可语音转写或导入 SRT"
                    )}
                  </div>
                )}
                {drop?.track === track && (
                  <div
                    className="drop-line"
                    style={{ left: (drop.time / 1000) * pps }}
                  />
                )}
              </div>
            ))}
            {p.tool === "razor" && razorX !== null && (
              <div className="razor-guide" style={{ left: razorX }} />
            )}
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
          工程自动保存
        </span>
        <span>
          {p.project.clips.length} 个片段 <i />{" "}
          {p.project.cues.filter((c) => c.role === "source").length} 条字幕
          {p.project.analysis
            ? ` · ${p.project.analysis.shots.length} 镜头 / ${p.project.analysis.beats.filter((b) => b.kind === "pause").length} 静音 / ${p.project.analysis.beats.filter((b) => b.kind === "conflict").length} 高能`
            : ""}
        </span>
        <span className="timeline-footer-help">
          <kbd>空格</kbd> 播放 <kbd>C</kbd> 剃刀 <kbd>S</kbd> 分割{" "}
          <kbd>Q/W</kbd> 裁左右
        </span>
      </div>
    </section>
  );
}

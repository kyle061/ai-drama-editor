import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  type CSSProperties,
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
  Cue,
} from "../core/types";
import { operationTarget, operationNames } from "./OperationTrace";
import { clipDurationMs, formatTimecode } from "../core/time";
import { cueRange, timelineDurationMs } from "../core/subtitles";
import {
  timelineClipRange,
  timelineReceiptMotion,
  type TimelineChange,
  type TimelineEndpoint,
} from "./timelineReceiptMotion";
import { layerOf } from "./videoLayout";
import { thumbUrl } from "./api";
import "./timeline-action-motion.css";
import "./timeline-workspace.css";
const short = (n: number) => formatTimecode(n).replace(/^00:/, "").slice(0, -1);
const rulerSteps = [
  0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600,
];
const actionDuration = 760;
const actionReducedDuration = 360;
type Props = {
  operation?: AtomicOperationRecord;
  operationApplied?: boolean;
  upcomingOperations?: AtomicOperationRecord[];
  completedOperation?: AtomicOperationRecord;
  replayVersion?: number;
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

function animateTimelineChange(
  element: HTMLElement,
  item: TimelineChange<Clip | Cue>,
  pxPerMs: number,
  minimumWidth: number,
  reduceMotion: boolean,
  deltaY: number,
) {
  const outline = { outlineColor: "#9ee5c7", outlineWidth: "2px" };
  let from: Keyframe = outline;
  let to: Keyframe = { outlineColor: "transparent", outlineWidth: "2px" };
  if (!reduceMotion && item.before && item.after) {
    const before = item.before;
    const after = item.after;
    const delta = (before.inMs - after.inMs) * pxPerMs;
    const scale =
      Math.max(minimumWidth, (before.outMs - before.inMs) * pxPerMs) /
      Math.max(minimumWidth, (after.outMs - after.inMs) * pxPerMs);
    if (delta || deltaY || scale !== 1) {
      from = {
        ...outline,
        transform: `translate(${delta}px, ${deltaY}px) scaleX(${scale})`,
        transformOrigin: "left center",
      };
      to = { ...to, transform: "none", transformOrigin: "left center" };
    }
  } else if (!reduceMotion && item.kind === "split") {
    from = { ...outline, clipPath: "inset(0 100% 0 0)" };
    to = { ...to, clipPath: "inset(0)" };
  } else if (!reduceMotion && item.kind === "add") {
    from = { ...outline, opacity: 0.25, transform: "translateY(5px)" };
    to = { ...to, opacity: 1, transform: "none" };
  }
  const start = { ...from, outlineStyle: "solid", outlineOffset: "-2px" };
  const finish = { ...to, outlineStyle: "solid", outlineOffset: "-2px" };
  const keyframes = reduceMotion
    ? [start, finish]
    : [
        { ...start, offset: 0 },
        { ...start, offset: 0.11, easing: "cubic-bezier(0.22, 0.78, 0.36, 1)" },
        { ...finish, ...outline, offset: 0.72 },
        { ...finish, offset: 1 },
      ];
  return element.animate(keyframes, {
    duration: reduceMotion ? actionReducedDuration : actionDuration,
  });
}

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
  const [scrollX, setScrollX] = useState(0);
  const [settledReceipt, setSettledReceipt] = useState("");
  const previousLanes = useRef(new Map<string, number>());
  const receiptLanes = useRef<{ id: string; positions: Map<string, number> }>();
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
  const activeOperation = p.operation;
  const target =
    activeOperation &&
    operationTarget(activeOperation, p.project.clips, p.operationApplied);
  const targetAt = target?.at;
  const targetClip = target?.clip;
  const targetCue = target?.cue;
  const targetRange = targetCue
    ? cueRange(targetCue, targetClip ? [targetClip] : p.project.clips)
    : targetClip && timelineClipRange(targetClip);
  const targetTrack = targetCue ? "subtitle" : targetClip?.track;
  const targetLayer = targetCue || !targetClip ? 0 : layerOf(targetClip);
  const upcomingMarkers = (p.upcomingOperations || [])
    .slice(0, 2)
    .flatMap((op) => {
      if (op.operationId === activeOperation?.operationId) return [];
      const { at, clip, cue } = operationTarget(op, p.project.clips);
      if (at === undefined || (!clip && !cue)) return [];
      return [
        {
          id: op.operationId,
          at,
          track: cue ? "subtitle" : clip?.track,
          layer: clip && !cue ? layerOf(clip) : 0,
        },
      ];
    });
  const duration = timelineDurationMs(p.project.clips),
    seconds = Math.max(10, duration / 1000 + 2),
    pps = (width / seconds) * zoom,
    selected = p.project.clips.find((c) => c.id === p.selected);
  const receipt = p.completedOperation;
  const receiptId = receipt?.operationId;
  const animationKey = receiptId ? `${receiptId}:${p.replayVersion ?? 0}` : "";
  const receiptMotion = useMemo(
    () => receipt && timelineReceiptMotion(receipt, p.project),
    [receipt, p.project.id, p.project.clips, p.project.cues],
  );
  const moving = !!animationKey && settledReceipt !== animationKey;
  const leavingClips = moving
    ? (receiptMotion?.clips.flatMap((item) =>
        item.kind === "remove" && item.before ? [item.before] : [],
      ) ?? [])
    : [];
  const leavingCues = moving
    ? (receiptMotion?.cues.flatMap((item) =>
        item.kind === "remove" && item.before ? [item.before] : [],
      ) ?? [])
    : [];
  const maxLayer = Math.max(
    0,
    ...p.project.clips.map(layerOf),
    ...leavingClips.map(({ item }) => layerOf(item)),
    targetTrack === "video" && !p.operationApplied ? targetLayer : 0,
  );
  const canvasEnd = Math.max(
    seconds,
    ((targetRange?.outMs ?? targetAt ?? 0) + 500) / 1000,
    ...leavingClips.map(({ outMs }) => outMs / 1000),
    ...leavingCues.map(({ outMs }) => outMs / 1000),
  );
  const canvas = Math.max(width, canvasEnd * pps);
  const targetKey = activeOperation?.operationId;
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !targetKey || targetAt === undefined) return;
    const x = (targetAt / 1000) * pps;
    if (x > el.scrollLeft + el.clientWidth - 38 || x < el.scrollLeft)
      el.scrollLeft = Math.max(0, x - el.clientWidth / 3);
    setScrollX(el.scrollLeft);
    const marker = el.querySelector<HTMLElement>(
      `[data-action-marker="${CSS.escape(targetKey)}"]`,
    );
    const lane = marker?.closest<HTMLElement>(".pro-lane");
    if (!lane) return;
    if (lane.offsetTop < el.scrollTop) el.scrollTop = lane.offsetTop;
    else if (
      lane.offsetTop + lane.clientHeight >
      el.scrollTop + el.clientHeight
    )
      el.scrollTop = lane.offsetTop + lane.clientHeight - el.clientHeight;
    setScrollY(el.scrollTop);
  }, [targetKey, targetAt, pps, p.replayVersion]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!receiptId || !receiptMotion || !el || !animationKey) return;
    if (receiptLanes.current?.id !== receiptId) {
      receiptLanes.current = {
        id: receiptId,
        positions: previousLanes.current,
      };
    }
    const startLanes = receiptLanes.current.positions;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const finish = window.setTimeout(
      () => setSettledReceipt(animationKey),
      reduced ? actionReducedDuration : actionDuration,
    );
    if (typeof el.animate !== "function")
      return () => window.clearTimeout(finish);
    const animations: Animation[] = [];
    const animateTiles = (
      attribute: "data-clip-id" | "data-cue-id",
      items: TimelineChange<Clip | Cue>[],
      minimumWidth: number,
    ) => {
      const byId = new Map(
        items.filter((item) => item.after).map((item) => [item.id, item]),
      );
      if (!byId.size) return;
      for (const node of el.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
        const item = byId.get(node.getAttribute(attribute) || "");
        if (!item?.after) continue;
        const inMs = Math.min(
          item.before?.inMs ?? item.after.inMs,
          item.after.inMs,
        );
        const outMs = Math.max(
          item.before?.outMs ?? item.after.outMs,
          item.after.outMs,
        );
        const pxPerMs = pps / 1000;
        if (
          inMs * pxPerMs > el.scrollLeft + el.clientWidth ||
          outMs * pxPerMs < el.scrollLeft
        )
          continue;
        const before = item.before?.item;
        const lane = node.closest<HTMLElement>(".pro-lane");
        const previousLaneTop =
          before && "track" in before
            ? startLanes.get(`${before.track}-${layerOf(before)}`)
            : undefined;
        const deltaY =
          lane && previousLaneTop !== undefined
            ? previousLaneTop - lane.offsetTop
            : 0;
        animations.push(
          animateTimelineChange(
            node,
            item,
            pxPerMs,
            minimumWidth,
            reduced,
            deltaY,
          ),
        );
      }
    };
    animateTiles("data-clip-id", receiptMotion.clips, 6);
    animateTiles("data-cue-id", receiptMotion.cues, 8);
    return () => {
      window.clearTimeout(finish);
      animations.forEach((animation) => animation.cancel());
    };
    // An execution receipt or an explicit replay starts a visual change.
  }, [animationKey]);
  useLayoutEffect(() => {
    const lanes = scroll.current?.querySelectorAll<HTMLElement>(
      "[data-timeline-lane]",
    );
    if (!lanes) return;
    previousLanes.current = new Map(
      Array.from(lanes, (lane) => [
        lane.dataset.timelineLane || "",
        lane.offsetTop,
      ]),
    );
  }, [maxLayer, width]);
  const tick =
    rulerSteps.find((step) => step * pps >= 68) ??
    Math.ceil(68 / (pps * 3600)) * 3600;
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
  const rangeStyle = (
    range: { inMs: number; outMs: number },
    minWidth: number,
  ): CSSProperties => ({
    left: (range.inMs / 1000) * pps,
    width: Math.max(minWidth, ((range.outMs - range.inMs) / 1000) * pps),
  });
  const actionOnLane = (track: string, layer: number) =>
    track === targetTrack && (track !== "video" || layer === targetLayer);
  function actionMarker() {
    if (!activeOperation || targetAt === undefined) return null;
    const left = (targetAt / 1000) * pps;
    const labelOnLeft = left - scrollX > width / 2;
    const labelRoom = labelOnLeft ? left - scrollX : width - left + scrollX;
    const title = `${p.operationApplied ? "已执行" : "下一步"} · ${
      operationNames[activeOperation.operationType] ||
      activeOperation.operationType
    }`;
    return (
      <div
        key={
          p.operationApplied
            ? animationKey || activeOperation.operationId
            : activeOperation.operationId
        }
        className={
          "timeline-operation-marker timeline-action-anchor" +
          (p.operationApplied ? " applied" : "")
        }
        data-action-marker={activeOperation.operationId}
        data-label-side={labelOnLeft ? "left" : "right"}
        data-animating={p.operationApplied && moving ? "true" : undefined}
        style={{ left }}
        aria-hidden="true"
      >
        <i className="timeline-action-port" />
        <span
          className="timeline-action-label"
          style={{ maxWidth: Math.max(68, Math.min(192, labelRoom - 10)) }}
        >
          <b>{title}</b>
          <time>{short(targetAt)}</time>
        </span>
      </div>
    );
  }
  function departingClip({ item, ...range }: TimelineEndpoint<Clip>) {
    const asset = p.project.assets.find((entry) => entry.id === item.assetId);
    return (
      <div
        key={animationKey + ":" + item.id}
        aria-hidden="true"
        className="timeline-clip timeline-action-departure"
        style={rangeStyle(range, 6)}
      >
        {item.track === "video" && asset && (
          <div
            className="clip-filmstrip"
            style={{
              backgroundImage: `url("${thumbUrl(p.project.id, asset.id)}")`,
            }}
          />
        )}
        {asset?.hasAudio && (
          <div
            className="clip-waveform"
            style={{
              backgroundImage: `url("/api/projects/${p.project.id}/waveform?id=${asset.id}")`,
              backgroundSize: `${(asset.durationMs / 1000) * pps}px 100%`,
              backgroundPositionX: `${(-item.sourceInMs / 1000) * pps}px`,
            }}
          />
        )}
        <div className="clip-label">
          <span>{asset?.name || "素材缺失"}</span>
        </div>
      </div>
    );
  }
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
    <section
      className="timeline pro-timeline timeline-workspace"
      aria-label="多轨时间线"
    >
      <div className="timeline-toolbar">
        <div className="timeline-heading">
          <h2>时间线</h2>
          <div className="timeline-timecode mono">
            <span title="播放位置">{short(p.playhead)}</span>
            <span className="timeline-total" title="时间线总时长">
              / {short(duration)}
            </span>
          </div>
        </div>
        <div className="timeline-tools" role="group" aria-label="编辑工具">
          <div
            className="timeline-tool-group"
            role="group"
            aria-label="编辑历史"
          >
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
          </div>
          <div
            className="timeline-tool-group"
            role="group"
            aria-label="剪辑片段"
          >
            <button
              className="timeline-tool"
              disabled={p.disabled || !canSplit}
              onClick={split}
              title="分割（S）"
              aria-label="分割片段"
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
          </div>
          <div className="timeline-tool-group">
            <button
              className={"icon-button " + (snap ? "active" : "")}
              aria-label="切换时间线吸附"
              aria-pressed={snap}
              title="拖动吸附到片段边界"
              onClick={() => setSnap(!snap)}
            >
              <Magnet />
            </button>
          </div>
        </div>
        <div className="timeline-zoom" role="group" aria-label="时间线缩放">
          <button
            className="icon-button"
            aria-label="缩小时间线"
            title="缩小时间线"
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
            title="放大时间线"
            disabled={zoom >= 8}
            onClick={() => setZoom(Math.min(8, zoom + 0.5))}
          >
            <ZoomIn />
          </button>
          <button
            className="icon-button"
            aria-label="时间线适应窗口"
            title="适应窗口"
            disabled={zoom === 1}
            onClick={() => setZoom(1)}
          >
            <Scan />
          </button>
        </div>
      </div>
      <div className="timeline-layout">
        <div className="track-labels" style={{ overflow: "hidden" }}>
          <div style={{ transform: `translateY(${-scrollY}px)` }}>
            <div className="track-label-ruler">轨道</div>
            {lanes.map(({ track, layer }) => {
              const clips = p.project.clips.filter((c) =>
                  matches(c, track, layer),
                ),
                locked = clips.length > 0 && clips.every((c) => c.locked),
                muted = clips.length > 0 && clips.every((c) => c.volume === 0);
              return (
                <div
                  className={"pro-track-label " + track}
                  data-layer={layer}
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
                        title={locked ? "解锁轨道" : "锁定轨道"}
                        aria-pressed={locked}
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
                        title={muted ? "取消轨道静音" : "轨道静音"}
                        aria-pressed={muted}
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
          onScroll={(e) => {
            if (activeOperation) setScrollX(e.currentTarget.scrollLeft);
            setScrollY(e.currentTarget.scrollTop);
          }}
        >
          <div
            className="timeline-canvas"
            style={{ width: canvas }}
            data-action-moving={moving || undefined}
          >
            {(!targetTrack ||
              !lanes.some(({ track, layer }) => actionOnLane(track, layer))) &&
              actionMarker()}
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
                { length: Math.min(600, Math.ceil(canvasEnd / tick) + 1) },
                (_, i) => {
                  const time = short(i * tick * 1000);
                  return (
                    <span key={i} style={{ left: i * tick * pps }}>
                      {tick >= 1 ? time.split(".")[0] : time}
                      <i />
                    </span>
                  );
                },
              )}
            </div>
            {lanes.map(({ track, layer }) => (
              <div
                key={`${track}-${layer}`}
                className={"pro-lane " + track}
                data-layer={layer}
                data-timeline-lane={`${track}-${layer}`}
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
                {upcomingMarkers
                  .filter(
                    (marker) =>
                      marker.track === track && marker.layer === layer,
                  )
                  .map(({ at, id }) => (
                    <div
                      key={id}
                      data-action-marker={id}
                      className="timeline-action-upcoming"
                      style={{ left: (at / 1000) * pps }}
                      aria-hidden="true"
                    >
                      <i className="timeline-action-port" />
                    </div>
                  ))}
                {actionOnLane(track, layer) && (
                  <>
                    {targetRange &&
                      activeOperation?.operationType !== "split" && (
                        <div
                          key={activeOperation?.operationId}
                          className={
                            "timeline-action-range" +
                            (p.operationApplied ? " applied" : "")
                          }
                          style={rangeStyle(targetRange, 6)}
                          aria-hidden="true"
                        />
                      )}
                    {actionMarker()}
                  </>
                )}
                {track === "subtitle"
                  ? p.project.cues
                      .filter((c) => c.role === "source")
                      .map((c) => {
                        const r = cueRange(c, p.project.clips);
                        return (
                          r && (
                            <button
                              className="timeline-cue"
                              data-cue-id={c.id}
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
                              <span>{c.text}</span>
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
                            data-clip-id={c.id}
                            aria-label={"片段 " + (a?.name || c.id)}
                            aria-pressed={p.selected === c.id}
                            className={
                              "timeline-clip " +
                              (p.selected === c.id ? "selected " : "") +
                              (c.locked ? "locked" : "")
                            }
                            key={c.id}
                            title={
                              a
                                ? `${a.name} · ${short(clipDurationMs(c))}`
                                : "素材缺失"
                            }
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
                {track === "subtitle"
                  ? leavingCues.map(({ item, ...range }) => (
                      <div
                        key={animationKey + ":" + item.id}
                        aria-hidden="true"
                        className="timeline-cue timeline-action-departure"
                        style={rangeStyle(range, 8)}
                      >
                        <Captions />
                        <span>{item.text}</span>
                      </div>
                    ))
                  : leavingClips
                      .filter(({ item }) => matches(item, track, layer))
                      .map(departingClip)}
                {!(track === "subtitle"
                  ? p.project.cues.some((c) => c.role === "source")
                  : p.project.clips.some((c) => matches(c, track, layer))) && (
                  <div className="lane-placeholder">
                    {track === "video" && layer === 0 ? (
                      <button
                        className="timeline-import"
                        disabled={p.disabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onImport();
                        }}
                      >
                        <Plus aria-hidden="true" />
                        导入素材
                      </button>
                    ) : track === "video" ? (
                      "从素材面板添加画中画"
                    ) : track === "audio" ? (
                      "暂无独立音频"
                    ) : (
                      "暂无字幕"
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
        <span className="timeline-counts">
          <span>{p.project.clips.length} 个片段</span>
          <span>
            {p.project.cues.filter((c) => c.role === "source").length} 条字幕
          </span>
        </span>
        {p.temporary && (
          <span className="timeline-temporary">暂存结果 · 未保存</span>
        )}
        {(trim || selected) && (
          <span className="timeline-tip">
            {trim ? "松开以应用裁切" : "拖动片段调整位置，拖动边缘裁切"}
          </span>
        )}
        <span className="timeline-footer-help">
          <kbd>空格</kbd> 播放 <kbd>← →</kbd> 逐帧 <kbd>S</kbd> 分割
        </span>
      </div>
    </section>
  );
}

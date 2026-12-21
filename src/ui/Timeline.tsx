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
  MousePointer2,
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
  Check,
  Star,
  Zap,
} from "lucide-react";
import type {
  Project,
  Clip,
  Command,
  AtomicOperationRecord,
  Cue,
} from "../core/types";
import { operationTarget, operationNames } from "./OperationTrace";
import { clipDurationMs, clipSpeed, formatTimecode } from "../core/time";
import { cueRange, timelineDurationMs } from "../core/subtitles";
import {
  timelineClipRange,
  timelineReceiptMotion,
  type TimelineChange,
  type TimelineEndpoint,
} from "./timelineReceiptMotion";
import { layerOf } from "./videoLayout";
import { thumbUrl } from "./api";
import { formatPointerTimecode } from "./timelinePointer";
import "./timeline-action-motion.css";
import "./timeline-workspace.css";

export type TransitionChoice = "none" | "fade" | "flash";

export function cycleTransition(
  current: TransitionChoice | null | undefined,
): TransitionChoice {
  if (!current || current === "none") return "fade";
  return current === "fade" ? "flash" : "none";
}

type BeatPoint = { sourceInMs: number; assetId?: string };

type BeatClip = Pick<
  Clip,
  "assetId" | "timelineInMs" | "sourceInMs" | "sourceOutMs" | "speed"
>;

export function beatTimelinePositions(
  beats: readonly (BeatPoint | number)[],
  clips: readonly BeatClip[] = [],
): number[] {
  return Array.from(
    new Set(
      beats.flatMap((beat) => {
        const sourceInMs = typeof beat === "number" ? beat : beat.sourceInMs;
        if (typeof beat === "number" || !beat.assetId || !clips.length)
          return [sourceInMs];
        const matching = clips.filter(
          (clip) =>
            clip.assetId === beat.assetId &&
            beat.sourceInMs >= clip.sourceInMs &&
            beat.sourceInMs < clip.sourceOutMs,
        );
        return matching.map(
          (clip) =>
            clip.timelineInMs +
            Math.max(0, beat.sourceInMs - clip.sourceInMs) / clipSpeed(clip),
        );
      }),
    ),
  )
    .filter((time) => Number.isFinite(time))
    .sort((a, b) => a - b);
}

export function findAdjacentBeat(
  beats: readonly (BeatPoint | number)[],
  playheadMs: number,
  direction: "previous" | "next" | -1 | 1,
  clips: readonly BeatClip[] = [],
): number | undefined {
  const times = beatTimelinePositions(beats, clips);
  if (direction === "previous" || direction === -1) {
    for (let i = times.length - 1; i >= 0; i -= 1)
      if (times[i] < playheadMs - 1) return times[i];
  } else {
    for (const time of times) if (time > playheadMs + 1) return time;
  }
  return undefined;
}

const laneOf = (clip: Clip) =>
  clip.track === "audio" ? (clip.audioLayer ?? 0) : layerOf(clip);
const short = (n: number) => {
  const safe = Number.isFinite(n) && n >= 0 ? n : 0;
  return formatTimecode(safe).replace(/^00:/, "").slice(0, -1);
};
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

function animateTimelineChange(
  element: HTMLElement,
  item: TimelineChange<Clip | Cue>,
  pxPerMs: number,
  minimumWidth: number,
  reduceMotion: boolean,
  deltaY: number,
) {
  const outline = { outlineColor: "#64d2ff", outlineWidth: "2px" };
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
  const tool = p.tool;
  const [zoom, setZoom] = useState(1),
    [width, setWidth] = useState(760),
    [snap, setSnap] = useState(true),
    [intent, setIntent] = useState<"split" | "delete" | "duplicate" | null>(
      null,
    ),
    [hover, setHover] = useState<{
      x: number;
      ms: number;
      track: string;
      layer: number;
    } | null>(null),
    [hoverPointer, setHoverPointer] = useState<{
      x: number;
      ms: number;
      razor: boolean;
    } | null>(null),
    [hoveredClipId, setHoveredClipId] = useState(""),
    [toast, setToast] = useState<{ id: number; text: string } | null>(null),
    [drop, setDrop] = useState<{
      track: string;
      layer: number;
      time: number;
    } | null>(null),
    [splitSpark, setSplitSpark] = useState<{
      x: number;
      track: string;
      layer: number;
    } | null>(null),
    [trim, setTrim] = useState<{
      id: string;
      side: "start" | "end";
      start: number;
      end: number;
      origStart: number;
    } | null>(null);
  const toastTimer = useRef<number>();
  const splitSparkTimer = useRef<number>();
  const notifyEdit = (text: string) => {
    window.clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ id, text });
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };
  useEffect(
    () => () => {
      window.clearTimeout(toastTimer.current);
      window.clearTimeout(splitSparkTimer.current);
    },
    [],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        p.disabled ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        /INPUT|TEXTAREA|SELECT|BUTTON/.test(
          (e.target as HTMLElement)?.tagName || "",
        ) ||
        (e.target as HTMLElement)?.isContentEditable ||
        document.querySelector("dialog[open]")
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "v") p.onTool("select");
      else if (k === "b" || k === "c") p.onTool("razor");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.disabled, p.onTool]);
  const [scrollY, setScrollY] = useState(0);
  const [scrollX, setScrollX] = useState(0);
  const [settledReceipt, setSettledReceipt] = useState("");
  const previousLanes = useRef(new Map<string, number>());
  const receiptLanes = useRef<{ id: string; positions: Map<string, number> }>();
  const dragId = useRef("");
  const scroll = useRef<HTMLDivElement>(null),
    canvasRef = useRef<HTMLDivElement>(null),
    muteHistory = useRef(new Map<string, number>()),
    dragRef = useRef<{
      id: string;
      side: "start" | "end";
      x: number;
      source: number;
      out: number;
      speed: number;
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
  const targetLayer = targetCue || !targetClip ? 0 : laneOf(targetClip);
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
          layer: clip && !cue ? laneOf(clip) : 0,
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
  const hasMusicLane =
    p.project.clips.some((clip) => clip.audioLayer === 1) ||
    leavingClips.some(({ item }) => item.audioLayer === 1) ||
    (targetTrack === "audio" && targetLayer === 1);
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
            ? startLanes.get(`${before.track}-${laneOf(before)}`)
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
  }, [maxLayer, hasMusicLane, width]);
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
    if (selected) {
      showSplitSpark(selected, p.playhead);
      notifyEdit("已在播放位置分割");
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
    }
  };
  const showSplitSpark = (clip: Clip, atMs: number) => {
    const x = Math.max(0, (Math.max(0, atMs) / 1000) * pps);
    setSplitSpark({ x, track: clip.track, layer: laneOf(clip) });
    window.clearTimeout(splitSparkTimer.current);
    splitSparkTimer.current = window.setTimeout(() => setSplitSpark(null), 420);
  };
  const splitAt = (clip: Clip, atMs: number) => {
    if (
      p.disabled ||
      clip.locked ||
      atMs <= clip.timelineInMs + 40 ||
      atMs >= clip.timelineInMs + clipDurationMs(clip) - 40
    )
      return;
    showSplitSpark(clip, atMs);
    notifyEdit(`已剪开 · ${short(atMs)}`);
    p.onSelect(clip.id);
    p.onSeek(atMs);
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
  const lanes = [
    ...Array.from({ length: maxLayer + 1 }, (_, i) => ({
      track: "video" as const,
      layer: maxLayer - i,
    })),
    { track: "audio" as const, layer: 0 },
    ...(hasMusicLane ? [{ track: "audio" as const, layer: 1 }] : []),
    { track: "subtitle" as const, layer: 0 },
  ];
  const matches = (c: Clip, track: string, layer: number) =>
    c.track === track && laneOf(c) === layer;
  const rangeStyle = (
    range: { inMs: number; outMs: number },
    minWidth: number,
  ): CSSProperties => ({
    left: (range.inMs / 1000) * pps,
    width: Math.max(minWidth, ((range.outMs - range.inMs) / 1000) * pps),
  });
  const actionOnLane = (track: string, layer: number) =>
    track === targetTrack && layer === targetLayer;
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
      p.playhead,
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
    if (trim.start !== d.source || trim.end !== d.out) {
      notifyEdit(`已裁切 · ${short(trim.end - trim.start)}`);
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
    }
    setTrim(null);
  }
  const hoverClip =
    hover &&
    p.project.clips.find(
      (c) =>
        matches(c, hover.track, hover.layer) &&
        !c.locked &&
        hover.ms > c.timelineInMs + 40 &&
        hover.ms < c.timelineInMs + clipDurationMs(c) - 40,
    );
  const razorActive = tool === "razor" && !!hoverClip && !p.disabled;
  const updateHoverPointer = (e: PointerEvent<HTMLElement>, razor: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setHoverPointer({
      x: Math.max(0, e.clientX - rect.left),
      ms: Math.max(0, ((e.clientX - rect.left) / pps) * 1000),
      razor,
    });
  };
  const seekFromClientX = (clientX: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) p.onSeek(Math.max(0, ((clientX - rect.left) / pps) * 1000));
  };
  const pointerTimecode =
    formatPointerTimecode(hoverPointer?.ms ?? null);
  const beatPositions = beatTimelinePositions(
    p.project.analysis?.beats || [],
    p.project.clips,
  );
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
          <div className="timeline-beat-nav" role="group" aria-label="节拍导航">
            <button
              type="button"
              className="icon-button"
              aria-label="上一个节拍"
              title={p.project.analysis?.beats?.length ? "上一个节拍" : "尚未分析节拍"}
              disabled={
                !p.project.analysis?.beats?.length ||
                findAdjacentBeat(
                  p.project.analysis.beats,
                  p.playhead,
                  "previous",
                  p.project.clips,
                ) === undefined
              }
              onClick={() => {
                const at = findAdjacentBeat(
                  p.project.analysis?.beats || [],
                  p.playhead,
                  "previous",
                  p.project.clips,
                );
                if (at !== undefined) p.onSeek(at);
              }}
            >
              ◁
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="下一个节拍"
              title={p.project.analysis?.beats?.length ? "下一个节拍" : "尚未分析节拍"}
              disabled={
                !p.project.analysis?.beats?.length ||
                findAdjacentBeat(
                  p.project.analysis.beats,
                  p.playhead,
                  "next",
                  p.project.clips,
                ) === undefined
              }
              onClick={() => {
                const at = findAdjacentBeat(
                  p.project.analysis?.beats || [],
                  p.playhead,
                  "next",
                  p.project.clips,
                );
                if (at !== undefined) p.onSeek(at);
              }}
            >
              ▷
            </button>
          </div>
        </div>
        <div className="timeline-tools" role="group" aria-label="编辑工具">
          <div
            className="timeline-tool-group timeline-mode-switch"
            role="group"
            aria-label="操作模式"
          >
            <button
              className={"icon-button " + (tool === "select" ? "active" : "")}
              title="选择与拖动（V）"
              aria-label="选择工具"
              aria-pressed={tool === "select"}
              onClick={() => p.onTool("select")}
            >
              <MousePointer2 />
            </button>
            <button
              className={
                "timeline-tool timeline-blade-toggle " +
                (tool === "razor" ? "active" : "")
              }
              title="剃刀剪辑模式：悬停预览切口，点击直接剪开（B / C）"
              aria-label="剃刀剪辑工具"
              aria-pressed={tool === "razor"}
              disabled={p.disabled}
              onClick={() => p.onTool(tool === "razor" ? "select" : "razor")}
            >
              <Scissors />
              <span>剃刀</span>
            </button>
          </div>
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
              onMouseEnter={() => canSplit && setIntent("split")}
              onMouseLeave={() => setIntent(null)}
              onFocus={() => canSplit && setIntent("split")}
              onBlur={() => setIntent(null)}
              title="在播放位置分割（S）"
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
              onMouseEnter={() =>
                selected && !selected.locked && setIntent("duplicate")
              }
              onMouseLeave={() => setIntent(null)}
              onFocus={() =>
                selected && !selected.locked && setIntent("duplicate")
              }
              onBlur={() => setIntent(null)}
              onClick={() => {
                if (selected) {
                  notifyEdit("已复制片段");
                  void p.onAction("duplicate", { clipId: selected.id });
                }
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
              onMouseEnter={() =>
                selected &&
                !selected.locked &&
                !selected.mustKeep &&
                setIntent("delete")
              }
              onMouseLeave={() => setIntent(null)}
              onFocus={() =>
                selected &&
                !selected.locked &&
                !selected.mustKeep &&
                setIntent("delete")
              }
              onBlur={() => setIntent(null)}
              onClick={() => {
                if (selected) {
                  notifyEdit("已删除片段");
                  void p.onEdit(
                    [{ type: "delete", clipId: selected.id, ripple: true }],
                    "删除片段",
                  );
                }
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
        <div
          className="timeline-pointer-telemetry mono"
          aria-label={`指针 ${pointerTimecode}，吸附 ${snap ? "开启" : "关闭"}`}
        >
          <span className="timeline-pointer-label">POINTER</span>
          <time>{pointerTimecode}</time>
          <span className="timeline-pointer-snap">
            SNAP {snap ? "ON" : "OFF"}
          </span>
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
            max={12}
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
                          ? (layer === 1 ? "配乐" : "音频")
                          : "字幕"}
                    </span>
                  </div>
                  {track !== "subtitle" && (
                    <div className="track-switches">
                      <button
                        aria-label={
                          (locked ? "解锁" : "锁定") +
                          (track === "video" ? "视频轨" : layer === 1 ? "配乐轨" : "音频轨")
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
                          (track === "video" ? "视频轨" : layer === 1 ? "配乐轨" : "音频轨")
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
            ref={canvasRef}
            style={{ width: canvas }}
            data-tool={tool}
            data-action-moving={moving || undefined}
            onPointerLeave={() => {
              setHover(null);
              setHoverPointer(null);
              setHoveredClipId("");
            }}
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
                updateHoverPointer(e, false);
                if (e.buttons === 1)
                  p.onSeek(
                    ((e.clientX -
                      e.currentTarget.getBoundingClientRect().left) /
                      pps) *
                      1000,
                  );
              }}
              onPointerLeave={() => setHoverPointer(null)}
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
            {beatPositions.map((at) => {
              if (at > canvasEnd * 1000) return null;
              return (
                <span
                  className="timeline-beat-line"
                  key={`beat-${at}`}
                  style={{ left: (at / 1000) * pps }}
                  title="已分析节拍"
                  aria-hidden="true"
                />
              );
            })}
            {lanes.map(({ track, layer }) => (
              <div
                key={`${track}-${layer}`}
                className={"pro-lane " + track}
                data-layer={layer}
                data-timeline-lane={`${track}-${layer}`}
                style={{ backgroundSize: `${tick * pps}px 100%` }}
                onPointerMove={(e) => {
                  if (e.pointerType === "touch" || dragRef.current) return;
                  updateHoverPointer(e, tool === "razor" && track !== "subtitle");
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = Math.max(0, e.clientX - rect.left);
                  const ms = Math.round((x / pps) * 1000);
                  setHover({ x, ms, track, layer });
                }}
                onClick={(e) => {
                  const ms =
                    ((e.clientX -
                      e.currentTarget.getBoundingClientRect().left) /
                      pps) *
                    1000;
                  if (tool === "razor" && !p.disabled) {
                    const targetBladeClip = p.project.clips.find(
                      (c) =>
                        matches(c, track, layer) &&
                        !c.locked &&
                        ms > c.timelineInMs + 40 &&
                        ms < c.timelineInMs + clipDurationMs(c) - 40,
                    );
                    if (targetBladeClip) {
                      splitAt(targetBladeClip, ms);
                      return;
                    }
                  }
                  p.onSeek(ms);
                }}
                onDragOver={(e) => {
                  if (track === "subtitle" || p.disabled) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setDrop({ track, layer, time: dragTime(e, track, layer) });
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDrop(null);
                    setHoverPointer(null);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const targetTime = drop?.time ?? dragTime(e, track, layer);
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
                  dragId.current = "";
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
                          currentTrim = trim?.id === c.id ? trim : null,
                          clipLeft = (c.timelineInMs / 1000) * pps,
                          clipWidth = Math.max(
                            6,
                            ((currentTrim
                              ? currentTrim.end - currentTrim.start
                              : clipDurationMs(c)) /
                              1000) *
                              pps,
                          ),
                          spd = clipSpeed(c),
                          visualDurMs = currentTrim
                            ? currentTrim.end - currentTrim.start
                            : clipDurationMs(c),
                          clipPauses = (p.project.analysis?.beats || []).filter(
                            (beat) =>
                              beat.kind === "pause" &&
                              beat.assetId === c.assetId &&
                              beat.sourceOutMs > c.sourceInMs &&
                              beat.sourceInMs < c.sourceOutMs,
                          ),
                          clipClimaxes = (p.project.analysis?.beats || []).filter(
                            (beat) =>
                              beat.kind === "conflict" &&
                              beat.assetId === c.assetId &&
                              beat.sourceOutMs > c.sourceInMs &&
                              beat.sourceInMs < c.sourceOutMs,
                          ),
                          isSelected = p.selected === c.id,
                          clipCanSplit =
                            !p.disabled &&
                            !c.locked &&
                            p.playhead > c.timelineInMs + 40 &&
                            p.playhead <
                              c.timelineInMs + clipDurationMs(c) - 40,
                          showSplitGuide = isSelected && clipCanSplit,
                          splitLeft =
                            ((p.playhead - c.timelineInMs) / 1000) * pps,
                          clipIntentClass =
                            isSelected && intent === "delete"
                              ? " clip-intent-delete"
                              : isSelected && intent === "duplicate"
                                ? " clip-intent-duplicate"
                                : isSelected && intent === "split"
                                  ? " clip-intent-split"
                                  : "";
                        const transitionDurationMs = clipDurationMs(c);
                        return (
                          <div
                            role="button"
                            tabIndex={0}
                            data-clip-id={c.id}
                            aria-label={"片段 " + (a?.name || c.id)}
                            aria-pressed={isSelected}
                            className={
                              "timeline-clip " +
                              (isSelected ? "selected " : "") +
                              (c.locked ? "locked" : "") +
                              clipIntentClass
                            }
                            key={c.id}
                            title={
                              a
                                ? `${a.name} · ${short(clipDurationMs(c))}`
                                : "素材缺失"
                            }
                            draggable={
                              !p.disabled && !c.locked && tool === "select"
                            }
                            onMouseEnter={() => setHoveredClipId(c.id)}
                            onMouseLeave={() =>
                              setHoveredClipId((prev) =>
                                prev === c.id ? "" : prev,
                              )
                            }
                            onDragStart={(e) => {
                              if (tool === "razor") {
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
                              left: clipLeft,
                              width: clipWidth,
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (tool === "razor" && !p.disabled) {
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                const clickMs =
                                  c.timelineInMs +
                                  ((e.clientX - rect.left) / pps) * 1000;
                                if (
                                  !c.locked &&
                                  clickMs > c.timelineInMs + 40 &&
                                  clickMs <
                                    c.timelineInMs + clipDurationMs(c) - 40
                                ) {
                                  splitAt(c, clickMs);
                                  return;
                                }
                              }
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
                                  backgroundSize: `${(a.durationMs / 1000 / spd) * pps}px 100%`,
                                  backgroundPositionX: `${(-c.sourceInMs / 1000 / spd) * pps}px`,
                                }}
                              />
                            )}
                            <button
                              type="button"
                              className={
                                "transition-diamond " +
                                (c.transitionIn?.type || "none")
                              }
                              style={{ left: 3 }}
                              title={`转场：${
                                c.transitionIn?.type === "fade"
                                  ? "淡入"
                                  : c.transitionIn?.type === "flash"
                                    ? "闪白"
                                    : "无"
                              }，点击切换`}
                              aria-label="切换片段转场"
                              disabled={
                                p.disabled ||
                                c.locked ||
                                transitionDurationMs < 40
                              }
                              onClick={(event) => {
                                event.stopPropagation();
                                const next = cycleTransition(
                                  c.transitionIn?.type || "none",
                                );
                                const preferredDurationMs =
                                  next === "flash" ? 260 : 350;
                                const durationMs = Math.min(
                                  preferredDurationMs,
                                  Math.max(40, Math.floor(transitionDurationMs)),
                                );
                                void p.onEdit(
                                  [
                                    {
                                      type: "setTransition",
                                      clipId: c.id,
                                      transition:
                                        next === "none"
                                          ? null
                                          : {
                                              type: next,
                                              durationMs,
                                            },
                                    },
                                  ],
                                  "切换片段转场",
                                );
                              }}
                            >
                              ◆
                            </button>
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
                            {showSplitGuide && (
                              <div
                                className="clip-split-intent"
                                data-active={
                                  intent === "split" ? "true" : undefined
                                }
                                style={{ left: splitLeft }}
                                aria-hidden="true"
                              >
                                <span className="clip-split-pill">
                                  <Scissors size={11} />
                                  {intent === "split"
                                    ? "准备在此分割 · S"
                                    : "可分割"}
                                </span>
                              </div>
                            )}
                            {isSelected && intent === "delete" && (
                              <span
                                className="clip-intent-badge delete"
                                aria-hidden="true"
                              >
                                将波纹删除
                              </span>
                            )}
                            {isSelected && intent === "duplicate" && (
                              <span
                                className="clip-intent-badge duplicate"
                                aria-hidden="true"
                              >
                                +1 将复制
                              </span>
                            )}
                            {!c.locked && tool === "select" && (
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
                {p.project.clips
                  .filter(
                    (c) =>
                      matches(c, track, layer) &&
                      !c.locked &&
                      !p.disabled &&
                      tool === "select" &&
                      !trim &&
                      (hoveredClipId === c.id || p.selected === c.id) &&
                      clipDurationMs(c) * (pps / 1000) >= 120,
                  )
                  .map((c) => {
                    const clipLeft = (c.timelineInMs / 1000) * pps;
                    const clipWidth = (clipDurationMs(c) / 1000) * pps;
                    const clipCanSplit =
                      p.playhead > c.timelineInMs + 40 &&
                      p.playhead < c.timelineInMs + clipDurationMs(c) - 40;
                    return (
                      <div
                        key={"hud-" + c.id}
                        className="clip-floating-hud"
                        style={{
                          left: clipLeft + clipWidth - 8,
                        }}
                        onMouseEnter={() => setHoveredClipId(c.id)}
                        onMouseLeave={() => {
                          setHoveredClipId((prev) =>
                            prev === c.id ? "" : prev,
                          );
                          setIntent(null);
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {clipCanSplit && (
                          <button
                            type="button"
                            title="在播放位置分割（S）"
                            aria-label="快捷分割此片段"
                            onMouseEnter={() => setIntent("split")}
                            onMouseLeave={() => setIntent(null)}
                            onClick={() => splitAt(c, p.playhead)}
                          >
                            <Scissors size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          title="复制此片段"
                          aria-label="快捷复制此片段"
                          onMouseEnter={() => setIntent("duplicate")}
                          onMouseLeave={() => setIntent(null)}
                          onClick={() => {
                            notifyEdit("已复制片段");
                            void p.onAction("duplicate", { clipId: c.id });
                          }}
                        >
                          <Copy size={12} />
                        </button>
                        {!c.mustKeep && (
                          <button
                            type="button"
                            className="danger"
                            title="波纹删除此片段"
                            aria-label="快捷删除此片段"
                            onMouseEnter={() => setIntent("delete")}
                            onMouseLeave={() => setIntent(null)}
                            onClick={() => {
                              notifyEdit("已删除片段");
                              void p.onEdit(
                                [
                                  {
                                    type: "delete",
                                    clipId: c.id,
                                    ripple: true,
                                  },
                                ],
                                "删除片段",
                              );
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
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
                {track === "video" &&
                  !p.project.clips.some((c) => matches(c, track, layer)) && (
                    <div className="lane-placeholder">
                      {layer === 0 ? (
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
                      ) : (
                        "从素材添加画中画"
                      )}
                    </div>
                  )}
                {drop?.track === track && drop.layer === layer && (
                  <div
                    className="drop-line"
                    style={{ left: (drop.time / 1000) * pps }}
                  />
                )}
                {razorActive &&
                  hover?.track === track &&
                  hover.layer === layer && (
                    <div
                      className="timeline-razor-guide"
                      style={{ left: hover.x }}
                      aria-hidden="true"
                    >
                      <span className="timeline-razor-pill">
                        <Scissors size={12} />
                        点击剪开 · {short(hover.ms)}
                      </span>
                    </div>
                  )}
                {splitSpark?.track === track && splitSpark.layer === layer && (
                  <div
                    className="timeline-split-spark"
                    style={{ left: splitSpark.x }}
                    aria-hidden="true"
                  >
                    <i />
                    <b />
                  </div>
                )}
              </div>
            ))}
            {hover && !trim && !hoverPointer && (
              <div
                className={
                  "timeline-skimmer" + (razorActive ? " is-razor" : "")
                }
                style={{ left: hover.x }}
                aria-hidden="true"
              >
                {!razorActive && (
                  <span className="timeline-skimmer-badge mono">
                    {short(hover.ms)}
                  </span>
                )}
              </div>
            )}
            {hoverPointer && !trim && (
              <div
                className={"hover-tech-line" + (hoverPointer.razor ? " razor" : "")}
                style={{ left: hoverPointer.x }}
                aria-hidden="true"
              >
                <span className="hover-time-pill">
                  {hoverPointer.razor ? "✂ " : ""}
                  {short(hoverPointer.ms)}
                </span>
                <span className="hover-reticle-ring" />
              </div>
            )}
            <div
              className="global-playhead"
              style={{ left: (p.playhead / 1000) * pps }}
            >
              <div
                className="playhead-cap"
                role="slider"
                aria-label="播放头"
                aria-valuemin={0}
                aria-valuemax={duration}
                aria-valuenow={p.playhead}
                aria-valuetext={short(p.playhead)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekFromClientX(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (e.buttons === 1) seekFromClientX(e.clientX);
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    e.currentTarget.releasePointerCapture(e.pointerId);
                }}
                onPointerCancel={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    e.currentTarget.releasePointerCapture(e.pointerId);
                }}
              >
                <span className="playhead-diamond">◆</span>
                <span className="playhead-readout">{short(p.playhead)}</span>
              </div>
              <div className="playhead-laser" />
              <div className="playhead-node" />
            </div>
            {toast && (
              <div
                key={toast.id}
                className="timeline-edit-toast"
                role="status"
                aria-live="polite"
              >
                <Check size={13} aria-hidden="true" />
                <span>{toast.text}</span>
              </div>
            )}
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
          <span className="timeline-temporary">暂存 · 未保存</span>
        )}
        {(trim || selected || tool === "razor") && (
          <span className="timeline-tip">
            {trim
              ? "松开以应用裁切"
              : tool === "razor"
                ? "剃刀模式：在片段上移动悬停预览切口，点击直接剪开（按 V 返回选择）"
                : "拖动片段调整位置，拖动边缘裁切，悬停工具按钮预览剪辑位置"}
          </span>
        )}
        <span className="timeline-footer-help">
          <kbd>V</kbd> 选择 <kbd>B</kbd>/<kbd>C</kbd> 剃刀 <kbd>S</kbd> 分割 <kbd>空格</kbd>{" "}
          播放
        </span>
      </div>
    </section>
  );
}

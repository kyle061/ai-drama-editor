import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  Check,
  Copy,
  Film,
  Layers,
  Link2,
  Lock,
  Magnet,
  MousePointer2,
  Redo2,
  Scan,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  ZoomIn,
  ZoomOut,
  Captions,
} from "lucide-react";
import {
  MIN_CLIP_DURATION_SEC,
  type CanvasOverlay,
  type LockedTracks,
  type MediaClip,
  type MotionClip,
  type MotionTimeline,
} from "./schema";
import { TimelineAudioClip, type EditClipGain } from "./TimelineAudioClip";
import { packTimelineLanes } from "./timelineLanes";
import type { CanvasOverlayEdit } from "./canvasOverlayActions";
import { computeMagneticSnap } from "../shared/motionMagnetic";
import type { FollowTrack, MepFollowStep } from "./mepFollow";
import { MEDIA_LIBRARY_DRAG } from "./panels/MediaLibraryPanel";
import { timelineGaps, type TimelineGapTrack } from "./timelineActions";
import "../ui/timeline-action-motion.css";
import "../ui/timeline-workspace.css";

const formatSec = (s: number) => {
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const cs = Math.floor((s % 1) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
};

type EditableTrack = "motion" | "media" | "overlay";
type LibraryTrack = keyof typeof MEDIA_LIBRARY_DRAG;
type OverlayRange = Pick<CanvasOverlay, "id" | "start" | "end">;

function canSplitAt(clip: { start: number; end: number }, atSec: number) {
  const cut = Number(atSec.toFixed(3));
  return (
    cut > clip.start + MIN_CLIP_DURATION_SEC &&
    cut < clip.end - MIN_CLIP_DURATION_SEC
  );
}

export const MotionTimelineBar = React.memo(function MotionTimelineBar({
  timeline,
  currentTimeSec,
  selectedId,
  conflictIds,
  canUndo,
  canRedo,
  editFollow,
  onSeek,
  onSelect,
  onSplitAt,
  onMoveClip,
  onTrimClip,
  onDuplicate,
  onDelete,
  onMoveMedia,
  onTrimMedia,
  onSplitMediaAt,
  onDeleteMedia,
  onDropLibraryAsset,
  showOverlayLane = false,
  onEditOverlay,
  onEditOverlayText,
  onEditClipGain,
  onPackClips,
  onCloseGap,
  onSnapToBeats,
  scanningBeats,
  beatsSec,
  onOpenAiEdit,
  onToggleTrackLock,
  onUndo,
  onRedo,
}: {
  timeline: MotionTimeline;
  currentTimeSec: number;
  selectedId: string;
  conflictIds: Set<string>;
  canUndo: boolean;
  canRedo: boolean;
  editFollow?: {
    step: MepFollowStep;
    index: number;
    count: number;
    active: boolean;
    source?: string;
    onStop: () => void;
    onReplay: () => void;
  };
  onSeek: (sec: number) => void;
  onSelect: (id: string) => void;
  onSplitAt: (clip: MotionClip, atSec: number) => void;
  onMoveClip: (
    clipId: string,
    newStart: number,
    magnetic: boolean,
    linkSubtitles?: boolean,
  ) => void;
  onTrimClip: (
    clipId: string,
    start: number,
    end: number,
    magnetic: boolean,
    linkSubtitles?: boolean,
  ) => void;
  onDuplicate: (clip: MotionClip) => void;
  onDelete: (clipId: string, magnetic: boolean) => void;
  onMoveMedia?: (
    mediaId: string,
    newStart: number,
    magnetic: boolean,
    linkSubtitles?: boolean,
  ) => void;
  onTrimMedia?: (
    mediaId: string,
    start: number,
    end: number,
    magnetic: boolean,
    linkSubtitles?: boolean,
  ) => void;
  onSplitMediaAt?: (media: MediaClip, atSec: number) => void;
  onDeleteMedia?: (mediaId: string, magnetic: boolean) => void;
  onDropLibraryAsset: (id: string, start: number, track: LibraryTrack) => void;
  showOverlayLane?: boolean;
  onEditOverlay: (overlay: OverlayRange, edit: CanvasOverlayEdit) => void;
  onEditOverlayText: (id: string) => void;
  onEditClipGain: EditClipGain;
  onPackClips?: () => void;
  onCloseGap?: (gapStart: number, gapEnd: number, track: TimelineGapTrack) => void;
  onSnapToBeats?: () => void;
  scanningBeats?: boolean;
  beatsSec?: number[];
  onOpenAiEdit?: () => void;
  onToggleTrackLock?: (track: keyof LockedTracks) => void;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(760);
  const [snap, setSnap] = useState(true);
  const [linkSubtitles, setLinkSubtitles] = useState(true);
  const [tool, setTool] = useState<"select" | "blade">("select");
  const [selectedGap, setSelectedGap] = useState<{ start: number; end: number; track: MotionTimeline["mediaTrack"] } | null>(null);
  const [intent, setIntent] = useState<"split" | "duplicate" | "delete" | null>(
    null,
  );
  const [hover, setHover] = useState<{
    x: number;
    sec: number;
    lane: string;
  } | null>(null);
  const [hoveredClipId, setHoveredClipId] = useState("");
  const [dropState, setDropState] = useState<{
    track: EditableTrack;
    sec: number;
    laneIndex?: number;
  } | null>(null);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [libraryDrop, setLibraryDrop] = useState<{ track: LibraryTrack; sec: number; laneIndex?: number } | null>(null);
  const [trim, setTrim] = useState<{
    id: string;
    track: EditableTrack;
    start: number;
    end: number;
  } | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const dragIdRef = useRef("");
  const dragTrackRef = useRef<EditableTrack>("motion");
  const dragOffsetSecRef = useRef(0);
  const dragDurRef = useRef(3);
  const draggedOverlay = useRef<CanvasOverlay>();
  const trimRef = useRef<{
    id: string;
    track: EditableTrack;
    side: "start" | "end";
    x: number;
    origStart: number;
    origEnd: number;
    curStart: number;
    curEnd: number;
  } | null>(null);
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

  const totalSec = Math.max(8, timeline.durationSec + 1);
  const pps = (width / totalSec) * zoom;
  const canvasWidth = Math.max(width, totalSec * pps);
  const followed = editFollow?.active ? editFollow.step : undefined;

  const libraryDropTime = (event: DragEvent<HTMLDivElement>, track: LibraryTrack) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const raw = Math.max(0, (event.clientX - rect.left) / pps);
    const linked = track === "audio" ? timeline.audioTracks : track === "overlay" ? timeline.canvasOverlays ?? [] : [];
    const clips = [...timeline.mediaTrack, ...linked];
    const anchors = [0, currentTimeSec, ...clips.flatMap(({ start, end }) => [start, end])];
    const nearest = anchors.reduce((best, sec) => Math.abs(sec - raw) < Math.abs(best - raw) ? sec : best);
    const aligned = snap && Math.abs(nearest - raw) * pps <= 12 ? nearest : Math.round(raw * timeline.fps) / timeline.fps;
    return Number(aligned.toFixed(3));
  };

  const acceptLibraryDrag = (event: DragEvent<HTMLDivElement>, track: LibraryTrack, laneIndex?: number) => {
    if (!event.dataTransfer.types.includes(MEDIA_LIBRARY_DRAG[track])) return false;
    event.preventDefault();
    const canDrop = !timeline.lockedTracks?.[track] && tool === "select";
    event.dataTransfer.dropEffect = canDrop ? "copy" : "none";
    if (canDrop) {
      const sec = libraryDropTime(event, track);
      setLibraryDrop((prev) => prev?.track === track && prev.sec === sec && prev.laneIndex === laneIndex
        ? prev : { track, sec, laneIndex });
    } else {
      setLibraryDrop(null);
    }
    return true;
  };

  const dropLibraryAsset = (event: DragEvent<HTMLDivElement>, track: LibraryTrack) => {
    const id = event.dataTransfer.getData(MEDIA_LIBRARY_DRAG[track]);
    if (!id) return false;
    event.preventDefault();
    setLibraryDrop(null);
    if (!timeline.lockedTracks?.[track] && tool === "select") {
      onDropLibraryAsset(id, libraryDropTime(event, track), track);
    }
    return true;
  };

  const leaveLibraryTrack = (event: DragEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setLibraryDrop(null);
    }
  };

  const libraryDropMarker = (track: LibraryTrack, laneIndex?: number) =>
    libraryDrop?.track === track && libraryDrop.laneIndex === laneIndex ? (
    <div className="drop-line" style={{ left: libraryDrop.sec * pps }} aria-hidden="true" />
  ) : null;

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || followed?.atSec === undefined) return;
    const x = followed.atSec * pps;
    if (x < scroller.scrollLeft + 28 || x > scroller.scrollLeft + scroller.clientWidth - 28) {
      scroller.scrollLeft = Math.max(0, x - scroller.clientWidth * 0.36);
    }
    const layout = layoutRef.current;
    const selector = followed.targetId
      ? `[data-ai-target="clip-${CSS.escape(followed.targetId)}"]`
      : '[data-ai-target="mep-follow-time"]';
    const lane = scroller.querySelector(selector)?.closest(".pro-lane")?.getBoundingClientRect();
    if (!layout || !lane) return;
    const viewport = layout.getBoundingClientRect();
    if (lane.top < viewport.top) layout.scrollTop += lane.top - viewport.top;
    else if (lane.bottom > viewport.bottom) layout.scrollTop += lane.bottom - viewport.bottom;
  }, [followed, pps]);

  const followMarker = (track: FollowTrack) => followed?.track === track && !followed.targetId && followed.atSec !== undefined ? (
    <i className="mep-follow-position" data-ai-target="mep-follow-time" aria-hidden="true"
      style={{ left: followed.atSec * pps, backgroundColor: followed.color }} />
  ) : null;

  const selectedClip = timeline.motionTrack.find((c) => c.id === selectedId);
  const activeGap = !selectedId && selectedGap?.track === timeline.mediaTrack ? selectedGap : null;
  const selectedMedia = selectedClip
    ? undefined
    : timeline.mediaTrack.find((c) => c.id === selectedId);
  const editableClip = timeline.lockedTracks?.motion ? undefined : selectedClip;
  const editableMedia = timeline.lockedTracks?.media ? undefined : selectedMedia;
  const overlays = timeline.canvasOverlays;
  const overlayLocked = timeline.lockedTracks?.overlay === true;
  const editableOverlay = overlayLocked ? undefined : overlays?.find((overlay) => overlay.id === selectedId);
  const packedOverlays = useMemo(() => packTimelineLanes(overlays ?? []), [overlays]);
  const audioLanes = useMemo(() => packTimelineLanes(timeline.audioTracks), [timeline.audioTracks]);
  const audioHeight = `calc(${Math.max(1, audioLanes.length)} * var(--audio-lane))`;
  const overlayLanes = packedOverlays.length ? packedOverlays : overlayLocked || showOverlayLane ? [[]] : [];
  const canSplit =
    Boolean(editableClip && canSplitAt(editableClip, currentTimeSec)) ||
    Boolean(
      editableMedia && onSplitMediaAt && canSplitAt(editableMedia, currentTimeSec),
    ) || Boolean(editableOverlay && canSplitAt(editableOverlay, currentTimeSec));
  const canDelete = Boolean(editableClip || (editableMedia && onDeleteMedia) || editableOverlay ||
    (activeGap && onCloseGap && !timeline.lockedTracks?.media));
  const canDuplicate = Boolean(editableClip || editableOverlay);

  const splitSelection = useCallback(() => {
    if (editableClip && canSplitAt(editableClip, currentTimeSec)) {
      onSplitAt(editableClip, currentTimeSec);
    } else if (editableMedia && canSplitAt(editableMedia, currentTimeSec)) {
      onSplitMediaAt?.(editableMedia, currentTimeSec);
    } else if (editableOverlay && canSplitAt(editableOverlay, currentTimeSec)) {
      onEditOverlay(editableOverlay, { type: "split", time: currentTimeSec, newId: "ov_" + crypto.randomUUID() });
    }
  }, [currentTimeSec, editableClip, editableMedia, editableOverlay, onEditOverlay, onSplitAt, onSplitMediaAt]);

  const deleteSelection = useCallback(() => {
    if (activeGap && !timeline.lockedTracks?.media) onCloseGap?.(activeGap.start, activeGap.end, "media");
    else if (editableClip) onDelete(editableClip.id, false);
    else if (editableMedia) onDeleteMedia?.(editableMedia.id, false);
    else if (editableOverlay) onEditOverlay(editableOverlay, { type: "delete" });
  }, [activeGap, editableClip, editableMedia, editableOverlay, onCloseGap, onDelete, onDeleteMedia, onEditOverlay, timeline.lockedTracks?.media]);

  const selectionActions = useRef({
    canDelete,
    canSplit,
    deleteSelection,
    splitSelection,
  });
  selectionActions.current = { canDelete, canSplit, deleteSelection, splitSelection };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        event.shiftKey ||
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest("input, textarea, select, [role='textbox']"))) ||
        document.querySelector("dialog[open]")
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      const modifier = event.metaKey || event.ctrlKey;
      const actions = selectionActions.current;
      if (actions.canSplit && (modifier ? key === "b" : key === "s")) {
        event.preventDefault();
        actions.splitSelection();
      } else if (
        actions.canDelete &&
        !modifier &&
        (key === "delete" || key === "backspace")
      ) {
        event.preventDefault();
        actions.deleteSelection();
      } else if (
        !modifier &&
        !(target instanceof HTMLElement && target.closest("button"))
      ) {
        if (key === "v") setTool("select");
        if (key === "b") setTool("blade");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hoverClip =
    hover &&
    hover.lane === "motion" &&
    !timeline.lockedTracks?.motion &&
    timeline.motionTrack.find((c) => canSplitAt(c, hover.sec));
  const hoverMedia =
    hover &&
    hover.lane === "media" &&
    !timeline.lockedTracks?.media &&
    timeline.mediaTrack.find((m) => canSplitAt(m, hover.sec));
  const hoverOverlay = hover?.lane.startsWith("overlay:") && !overlayLocked &&
    overlayLanes[Number(hover.lane.slice(8))]?.some((overlay) => canSplitAt(overlay, hover.sec));
  const razorActive = tool === "blade" && (!!hoverClip || !!hoverMedia || !!hoverOverlay);

  const rulerStep = pps > 90 ? 1 : pps > 42 ? 2 : 5;
  const rulerTicks = useMemo(
    () =>
      Array.from({ length: Math.ceil(totalSec / rulerStep) + 1 }, (_, i) => ({
        index: i,
        left: i * rulerStep * pps,
        label: formatSec(i * rulerStep).split(".")[0],
      })),
    [totalSec, rulerStep, pps],
  );

  const motionGaps = useMemo(() => timelineGaps(timeline.motionTrack, 0.2), [timeline.motionTrack]);
  const mediaGaps = useMemo(() => timelineGaps(timeline.mediaTrack, MIN_CLIP_DURATION_SEC), [timeline.mediaTrack]);

  const snapTime = (rawSec: number, excludeId?: string, includeOverlays = false) => {
    const clamped = Math.max(0, rawSec);
    if (!snap) return Number(clamped.toFixed(3));
    const points = [
      0,
      currentTimeSec,
      ...(includeOverlays ? [
        timeline.durationSec,
        ...(overlays ?? []).filter((overlay) => overlay.id !== excludeId).flatMap(({ start, end }) => [start, end]),
      ] : []),
      ...timeline.motionTrack
        .filter((c) => c.id !== excludeId)
        .flatMap((c) => [c.start, c.end]),
      ...timeline.mediaTrack
        .filter((m) => m.id !== excludeId)
        .flatMap((m) => [m.start, m.end]),
    ];
    let best = clamped;
    let bestDist = 0.25;
    for (const pt of points) {
      const dist = Math.abs(pt - clamped);
      if (dist < bestDist) {
        best = pt;
        bestDist = dist;
      }
    }
    return Number(best.toFixed(3));
  };

  const handleDragOverMotion = (e: DragEvent) => {
    if (tool !== "select" || dragTrackRef.current !== "motion") return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const raw = Math.max(
      0,
      (e.clientX - rect.left) / pps - dragOffsetSecRef.current,
    );
    if (!snap) {
      const nextSec = Number(raw.toFixed(3));
      setDropState((prev) =>
        prev?.track === "motion" && prev.sec === nextSec
          ? prev
          : { track: "motion", sec: nextSec },
      );
      setSnapGuideSec((prev) => (prev === null ? prev : null));
      return;
    }
    const others = timeline.motionTrack.filter(
      (c) => c.id !== dragIdRef.current,
    );
    const thresholdSec = Math.max(0.35, 16 / Math.max(pps, 20));
    const snapped = computeMagneticSnap(
      raw,
      dragDurRef.current,
      others,
      currentTimeSec,
      thresholdSec,
    );
    setDropState((prev) =>
      prev?.track === "motion" && prev.sec === snapped.snappedStart
        ? prev
        : { track: "motion", sec: snapped.snappedStart },
    );
    setSnapGuideSec((prev) =>
      prev === snapped.guideSec ? prev : snapped.guideSec,
    );
  };

  const handleDropMotion = (e: DragEvent) => {
    if (dragTrackRef.current !== "motion") return;
    e.preventDefault();
    if (timeline.lockedTracks?.motion) {
      notify("动效轨道已锁定，请先解锁");
    } else {
      const id = dragIdRef.current || e.dataTransfer.getData("text/motion-clip");
      if (id && dropState?.track === "motion") {
        notify(snap ? "已磁吸并无缝衔接" : `已移动至 ${formatSec(dropState.sec)}`);
        onMoveClip(id, dropState.sec, snap, linkSubtitles);
      }
    }
    dragIdRef.current = "";
    dragOffsetSecRef.current = 0;
    setDropState(null);
    setSnapGuideSec(null);
  };

  const overlayDropStart = (event: DragEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const raw = (event.clientX - rect.left) / pps - dragOffsetSecRef.current;
    return snapTime(raw, draggedOverlay.current?.id, true);
  };

  const clearOverlayDrag = () => {
    draggedOverlay.current = undefined;
    setDropState(null);
  };

  const startTrim = (
    e: PointerEvent,
    clip: { id: string; start: number; end: number },
    side: "start" | "end",
    track: EditableTrack = "motion",
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (
      (track === "motion" && timeline.lockedTracks?.motion) ||
      (track === "media" && timeline.lockedTracks?.media) ||
      (track === "overlay" && overlayLocked)
    ) {
      notify("所选轨道已锁定，无法裁切");
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    trimRef.current = {
      id: clip.id,
      track,
      side,
      x: e.clientX,
      origStart: clip.start,
      origEnd: clip.end,
      curStart: clip.start,
      curEnd: clip.end,
    };
    setTrim({ id: clip.id, track, start: clip.start, end: clip.end });
  };

  const moveTrim = (e: PointerEvent) => {
    const d = trimRef.current;
    if (!d) return;
    const delta = (e.clientX - d.x) / pps;
    if (d.side === "start") {
      const nextStart = Math.max(
        0,
        Math.min(
          d.origEnd - MIN_CLIP_DURATION_SEC,
          snapTime(d.origStart + delta, d.id, d.track === "overlay"),
        ),
      );
      d.curStart = nextStart;
      d.curEnd = d.origEnd;
      setTrim({ id: d.id, track: d.track, start: nextStart, end: d.origEnd });
    } else {
      const nextEnd = Math.max(
        d.origStart + MIN_CLIP_DURATION_SEC,
        snapTime(d.origEnd + delta, d.id, d.track === "overlay"),
      );
      d.curStart = d.origStart;
      d.curEnd = nextEnd;
      setTrim({ id: d.id, track: d.track, start: d.origStart, end: nextEnd });
    }
  };

  const endTrim = (e: PointerEvent) => {
    const d = trimRef.current;
    if (!d) return;
    trimRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (d.curStart !== d.origStart || d.curEnd !== d.origEnd) {
      if (d.track === "overlay") {
        onEditOverlay({ id: d.id, start: d.origStart, end: d.origEnd }, { type: "trim", start: d.curStart, end: d.curEnd });
      } else {
        notify(`已裁切 · ${formatSec(d.curEnd - d.curStart)}`);
        if (d.track === "media") onTrimMedia?.(d.id, d.curStart, d.curEnd, snap, linkSubtitles);
        else onTrimClip(d.id, d.curStart, d.curEnd, snap, linkSubtitles);
      }
    }
    setTrim(null);
  };

  const cancelTrim = () => {
    trimRef.current = null;
    setTrim(null);
  };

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
              data-ai-target="timeline-blade"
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
              onClick={splitSelection}
              title="在播放头处分割所选片段（⌘/Ctrl+B 或 S）"
              aria-keyshortcuts="Meta+B Control+B S"
            >
              <Scissors />
              <span>分割</span>
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={!canDuplicate}
              onMouseEnter={() => canDuplicate && setIntent("duplicate")}
              onMouseLeave={() => setIntent(null)}
              onClick={() => {
                if (editableClip) {
                  notify("已复制动效镜头");
                  onDuplicate(editableClip);
                } else if (editableOverlay) {
                  onEditOverlay(editableOverlay, { type: "duplicate", newId: "ov_" + crypto.randomUUID() });
                }
              }}
              title="复制选中片段"
              aria-label="复制选中片段"
            >
              <Copy />
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={!canDelete}
              onMouseEnter={() => canDelete && setIntent("delete")}
              onMouseLeave={() => setIntent(null)}
              onClick={deleteSelection}
              title={activeGap ? "补齐选中空隙（Delete）" : "删除选中片段并保留空隙（Delete）"}
              aria-label={activeGap ? "补齐选中空隙" : "删除选中片段"}
              aria-keyshortcuts="Delete Backspace"
            >
              <Trash2 />
            </button>
          </div>
          <div className="timeline-tool-group">
            <button
              type="button"
              data-ai-target="timeline-magnet"
              className={"timeline-tool " + (snap ? "active" : "")}
              aria-label="切换磁吸衔接"
              aria-pressed={snap}
              title="开启后：拖动和裁切会自动磁力吸附并首尾无缝衔接"
              onClick={() => {
                setSnap((s) => {
                  const next = !s;
                  notify(next ? "已开启磁吸无缝衔接" : "已切换为自由定位");
                  return next;
                });
              }}
            >
              <Magnet />
              <span>{snap ? "磁吸开" : "自由"}</span>
            </button>
            <button
              type="button"
              className={"timeline-tool " + (linkSubtitles ? "active" : "")}
              aria-pressed={linkSubtitles}
              title="开启后：移动或裁切片段时，绑定的字幕会自动跟随同步移动"
              onClick={() => {
                setLinkSubtitles((v) => {
                  const next = !v;
                  notify(next ? "已开启片段-字幕联动" : "已关闭字幕联动（独立移动）");
                  return next;
                });
              }}
            >
              <Captions size={13} />
              <span>{linkSubtitles ? "联动字幕" : "独立字幕"}</span>
            </button>
            {onSnapToBeats && (
              <button
                type="button"
                className="timeline-tool"
                title="按选中配乐的节拍对齐切点，未选时使用第一条可听配乐"
                onClick={onSnapToBeats}
                disabled={scanningBeats}
                aria-busy={scanningBeats}
              >
                <Volume2 size={13} />
                <span>{scanningBeats ? "检测节拍中" : "节拍卡点"}</span>
              </button>
            )}
            {onPackClips && (
              <button
                type="button"
                data-ai-target="timeline-pack"
                className="timeline-tool"
                title="一键消除所有缝隙，将短片首尾无缝衔接"
                onClick={() => {
                  notify("已一键无缝衔接全部短片");
                  onPackClips();
                }}
              >
                <Link2 />
                <span>无缝衔接</span>
              </button>
            )}
            {onOpenAiEdit && (
              <button
                type="button"
                className="timeline-tool motion-ai-pill-btn"
                title="打开 AI 智能剪辑工作台"
                onClick={onOpenAiEdit}
              >
                <Sparkles />
                <span>AI 剪辑</span>
              </button>
            )}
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

      {editFollow && (
        <div className="mep-follow-bar" data-active={editFollow.active}
          style={{ "--mep-follow-color": editFollow.step.color } as CSSProperties}>
          <div className="mep-follow-copy" role="status">
            {editFollow.source && <span className="mep-follow-description" title={editFollow.source}>{editFollow.source}</span>}
            <span className="mep-follow-kind">{editFollow.step.label}</span>
            <span className="mono">{editFollow.index + 1}/{editFollow.count}</span>
            {editFollow.step.atSec !== undefined && <span className="mono">{formatSec(editFollow.step.atSec)}</span>}
            <span className="mep-follow-description" title={editFollow.step.description}>{editFollow.step.description}</span>
          </div>
          <button type="button" className="button subtle small" onClick={editFollow.active ? editFollow.onStop : editFollow.onReplay}>
            {editFollow.active ? "停止跟随" : "回放已保存的改动"}
          </button>
        </div>
      )}
      <div className="timeline-layout" ref={layoutRef}>
        <div className="track-labels">
          <div className="track-label-ruler">时间标尺</div>
          {overlayLanes.map((_, index) => (
            <div
              key={index}
              className={`pro-track-label motion-overlay-track ${overlayLocked ? "locked" : ""}`}
            >
              {index === 0 && (
                <div className="row between w-full">
                  <span>画布图层</span>
                  {onToggleTrackLock && (
                    <button
                      type="button"
                      className={`track-lock-btn ${overlayLocked ? "locked" : ""}`}
                      title={overlayLocked ? "解锁画布图层轨" : "锁定画布图层轨"}
                      aria-label={overlayLocked ? "解锁画布图层轨" : "锁定画布图层轨"}
                      onClick={() => onToggleTrackLock("overlay")}
                    >
                      {overlayLocked ? <Lock size={12} /> : <Unlock size={12} />}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          <div className={`pro-track-label video ${timeline.lockedTracks?.motion ? "locked" : ""}`}>
            <div className="row between" style={{ width: "100%" }}>
              <div className="row">
                <Layers />
                <span>动效镜头</span>
              </div>
              {onToggleTrackLock && (
                <button
                  type="button"
                  className={`track-lock-btn ${timeline.lockedTracks?.motion ? "locked" : ""}`}
                  title={timeline.lockedTracks?.motion ? "解锁动效轨道" : "锁定动效轨道"}
                  onClick={() => onToggleTrackLock("motion")}
                >
                  {timeline.lockedTracks?.motion ? <Lock size={11} /> : <Unlock size={11} />}
                </button>
              )}
            </div>
          </div>
          <div className={`pro-track-label video ${timeline.lockedTracks?.media ? "locked" : ""}`}>
            <div className="row between" style={{ width: "100%" }}>
              <div className="row">
                <Film />
                <span>视频素材轨</span>
              </div>
              {onToggleTrackLock && (
                <button
                  type="button"
                  className={`track-lock-btn ${timeline.lockedTracks?.media ? "locked" : ""}`}
                  title={timeline.lockedTracks?.media ? "解锁视频素材轨" : "锁定视频素材轨"}
                  onClick={() => onToggleTrackLock("media")}
                >
                  {timeline.lockedTracks?.media ? <Lock size={11} /> : <Unlock size={11} />}
                </button>
              )}
            </div>
          </div>
          <div className={`pro-track-label subtitle ${timeline.lockedTracks?.subtitle ? "locked" : ""}`}>
            <div className="row between" style={{ width: "100%" }}>
              <div className="row">
                <Captions />
                <span>字幕轨</span>
              </div>
              {onToggleTrackLock && (
                <button
                  type="button"
                  className={`track-lock-btn ${timeline.lockedTracks?.subtitle ? "locked" : ""}`}
                  title={timeline.lockedTracks?.subtitle ? "解锁字幕轨" : "锁定字幕轨"}
                  onClick={() => onToggleTrackLock("subtitle")}
                >
                  {timeline.lockedTracks?.subtitle ? <Lock size={11} /> : <Unlock size={11} />}
                </button>
              )}
            </div>
          </div>
          <div className={`pro-track-label audio ${timeline.lockedTracks?.audio ? "locked" : ""}`} style={{ height: audioHeight }}>
            <div className="row between" style={{ width: "100%" }}>
              <div className="row">
                <Volume2 />
                <span>音效 / 音频</span>
              </div>
              {onToggleTrackLock && (
                <button
                  type="button"
                  className={`track-lock-btn ${timeline.lockedTracks?.audio ? "locked" : ""}`}
                  title={timeline.lockedTracks?.audio ? "解锁音频轨" : "锁定音频轨"}
                  onClick={() => onToggleTrackLock("audio")}
                >
                  {timeline.lockedTracks?.audio ? <Lock size={11} /> : <Unlock size={11} />}
                </button>
              )}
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
              {rulerTicks.map((tick) => (
                <span key={tick.index} style={{ left: tick.left }}>
                  {tick.label}
                  <i />
                </span>
              ))}
              {(beatsSec || []).map((b, i) => (
                <span
                  key={`beat-${i}`}
                  title={`音乐节拍 ${b.toFixed(2)}s`}
                  style={{
                    left: b * pps,
                    position: "absolute",
                    bottom: 0,
                    width: 2,
                    height: 8,
                    background: "#ffd60a",
                    borderRadius: 1,
                    pointerEvents: "none",
                  }}
                />
              ))}
            </div>

            {overlayLanes.map((lane, index) => (
              <div
                key={index}
                className="pro-lane motion-overlay-track"
                aria-label="画布图层时间线"
                style={{ backgroundSize: `${rulerStep * pps}px 100%` }}
                onPointerMove={(event) => {
                  const x = Math.max(0, event.clientX - event.currentTarget.getBoundingClientRect().left);
                  setHover({ x, sec: x / pps, lane: "overlay:" + index });
                }}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  onSeek(Math.max(0, (event.clientX - rect.left) / pps));
                }}
                onDragOver={(event) => {
                  if (acceptLibraryDrag(event, "overlay", index)) return;
                  if (!draggedOverlay.current || overlayLocked || tool !== "select") return;
                  event.preventDefault();
                  const sec = overlayDropStart(event);
                  setDropState((previous) => previous?.track === "overlay" && previous.sec === sec && previous.laneIndex === index
                    ? previous : { track: "overlay", sec, laneIndex: index });
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                  leaveLibraryTrack(event);
                  setDropState((previous) => previous?.track === "overlay" ? null : previous);
                }}
                onDrop={(event) => {
                  if (dropLibraryAsset(event, "overlay")) return;
                  if (!draggedOverlay.current) return;
                  event.preventDefault();
                  if (!overlayLocked) onEditOverlay(draggedOverlay.current, { type: "move", start: overlayDropStart(event) });
                  clearOverlayDrag();
                }}
              >
                {lane.map((overlay) => {
                  const picked = overlay.id === selectedId;
                  const activeTrim = trim?.track === "overlay" && trim.id === overlay.id ? trim : undefined;
                  const start = activeTrim?.start ?? overlay.start;
                  const end = activeTrim?.end ?? overlay.end;
                  const name = overlay.label || overlay.text || "画布图层";
                  const locate = () => {
                    onSelect(overlay.id);
                    onSeek(overlay.start);
                  };
                  return (
                    <div
                      key={overlay.id}
                      data-overlay-clip-id={overlay.id}
                      data-ai-target={`clip-${overlay.id}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`图层 ${name}`}
                      aria-pressed={picked}
                      title={`${name} · ${formatSec(start)}–${formatSec(end)}`}
                      className={`timeline-clip ${picked ? "selected" : ""}`}
                      style={{ left: start * pps, width: Math.max(18, (end - start) * pps) }}
                      draggable={tool === "select" && !overlayLocked}
                      onDragStart={(event) => {
                        if (overlayLocked || tool !== "select" || trimRef.current) {
                          event.preventDefault();
                          return;
                        }
                        draggedOverlay.current = overlay;
                        dragTrackRef.current = "overlay";
                        dragOffsetSecRef.current = Math.max(0,
                          (event.clientX - event.currentTarget.getBoundingClientRect().left) / pps);
                        event.dataTransfer.setData("text/motion-overlay", overlay.id);
                        event.dataTransfer.effectAllowed = "move";
                        onSelect(overlay.id);
                      }}
                      onDragEnd={clearOverlayDrag}
                      onDoubleClick={(event) => {
                        if (tool !== "select" || overlayLocked || (event.target as HTMLElement).closest("[data-overlay-trim]")) return;
                        event.stopPropagation();
                        locate();
                        onEditOverlayText(overlay.id);
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (tool === "blade" && !overlayLocked) {
                          const time = overlay.start +
                            (event.clientX - event.currentTarget.getBoundingClientRect().left) / pps;
                          if (!canSplitAt(overlay, time)) return;
                          onEditOverlay(overlay, { type: "split", time, newId: "ov_" + crypto.randomUUID() });
                          onSeek(time);
                        } else locate();
                      }}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        locate();
                      }}
                    >
                      <div className="clip-label">
                        <Layers />
                        <span>{name}</span>
                      </div>
                      {tool === "select" && !overlayLocked && picked && (["start", "end"] as const).map((side) => (
                        <span
                          key={side}
                          className={`trim-handle ${side}`}
                          title={side === "start" ? "拖动图层入点" : "拖动图层出点"}
                          data-overlay-trim={side}
                          onPointerDown={(event) => startTrim(event, overlay, side, "overlay")}
                          onPointerMove={moveTrim}
                          onPointerUp={endTrim}
                          onPointerCancel={cancelTrim}
                          onClick={(event) => event.stopPropagation()}
                        />
                      ))}
                    </div>
                  );
                })}
                {libraryDropMarker("overlay", index)}
                {dropState?.track === "overlay" && dropState.laneIndex === index && draggedOverlay.current && (
                  <div
                    className="motion-drop-ghost"
                    aria-hidden="true"
                    style={{
                      left: dropState.sec * pps,
                      width: Math.max(18, (draggedOverlay.current.end - draggedOverlay.current.start) * pps),
                    }}
                  />
                )}
              </div>
            ))}

            {/* Motion Track */}
            <div
              className="pro-lane video"
              data-ai-target="timeline-lane"
              style={{ backgroundSize: `${rulerStep * pps}px 100%` }}
              onDragOver={handleDragOverMotion}
              onDragLeave={() => {
                setDropState((prev) => (prev?.track === "motion" ? null : prev));
                setSnapGuideSec(null);
              }}
              onDrop={handleDropMotion}
              onPointerMove={(e) => {
                if (trimRef.current) return;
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
              {motionGaps.map((gap) => (
                <button
                  key={`gap-${gap.start}-${gap.end}`}
                  type="button"
                  className="timeline-gap-block"
                  style={{
                    left: gap.start * pps,
                    width: Math.max(24, (gap.end - gap.start) * pps),
                  }}
                  title={`点击波纹消除 ${(gap.end - gap.start).toFixed(2)}s 空隙并同步前移后续字幕与片段`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (timeline.lockedTracks?.motion) {
                      notify("动效轨道已锁定，无法消除空隙");
                      return;
                    }
                    onCloseGap?.(gap.start, gap.end, "motion");
                  }}
                >
                  <span>× {(gap.end - gap.start).toFixed(1)}s</span>
                </button>
              ))}

              {followMarker("motion")}
              {timeline.motionTrack.map((clip) => {
                const activeTrim = trim?.id === clip.id ? trim : null;
                const renderStart = activeTrim ? activeTrim.start : clip.start;
                const renderEnd = activeTrim ? activeTrim.end : clip.end;
                const left = renderStart * pps;
                const clipWidth = Math.max(24, (renderEnd - renderStart) * pps);
                const isSelected = clip.id === selectedId;
                const hasConflict = conflictIds.has(clip.id);
                const showSplitGuide =
                  isSelected &&
                  !activeTrim &&
                  !timeline.lockedTracks?.motion &&
                  canSplitAt(clip, currentTimeSec);
                const splitLeft = (currentTimeSec - clip.start) * pps;

                return (
                  <div
                    key={clip.id}
                    data-ai-target={`clip-${clip.id}`}
                    role="button"
                    tabIndex={0}
                    draggable={tool === "select"}
                    onDragStart={(e) => {
                      if (tool !== "select") {
                        e.preventDefault();
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      dragIdRef.current = clip.id;
                      dragTrackRef.current = "motion";
                      dragOffsetSecRef.current = Math.max(
                        0,
                        (e.clientX - rect.left) / pps,
                      );
                      dragDurRef.current = Math.max(
                        MIN_CLIP_DURATION_SEC,
                        clip.end - clip.start,
                      );
                      e.dataTransfer.setData("text/motion-clip", clip.id);
                      e.dataTransfer.effectAllowed = "move";
                      onSelect(clip.id);
                    }}
                    onDragEnd={() => {
                      dragIdRef.current = "";
                      dragOffsetSecRef.current = 0;
                      setDropState(null);
                      setSnapGuideSec(null);
                    }}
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
                      if (tool === "blade" && !timeline.lockedTracks?.motion) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const sec = clip.start + (e.clientX - rect.left) / pps;
                        if (canSplitAt(clip, sec)) {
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
                    {tool === "select" && (
                      <>
                        <span
                          className="trim-handle start"
                          role="slider"
                          aria-label="拖动镜头开始时间"
                          aria-valuemin={0}
                          aria-valuemax={clip.end}
                          aria-valuenow={renderStart}
                          tabIndex={-1}
                          onPointerDown={(e) => startTrim(e, clip, "start")}
                          onPointerMove={moveTrim}
                          onPointerUp={endTrim}
                          onPointerCancel={() => {
                            trimRef.current = null;
                            setTrim(null);
                          }}
                        />
                        <span
                          className="trim-handle end"
                          role="slider"
                          aria-label="拖动镜头结束时间"
                          aria-valuemin={clip.start}
                          aria-valuemax={timeline.durationSec + 60}
                          aria-valuenow={renderEnd}
                          tabIndex={-1}
                          onPointerDown={(e) => startTrim(e, clip, "end")}
                          onPointerMove={moveTrim}
                          onPointerUp={endTrim}
                          onPointerCancel={() => {
                            trimRef.current = null;
                            setTrim(null);
                          }}
                        />
                      </>
                    )}
                    {activeTrim && (
                      <span className="trim-time">
                        {formatSec(activeTrim.end - activeTrim.start)}
                      </span>
                    )}
                  </div>
                );
              })}

              {dropState?.track === "motion" && (
                <>
                  <div
                    className="motion-drop-ghost"
                    style={{
                      left: dropState.sec * pps,
                      width: Math.max(24, dragDurRef.current * pps),
                    }}
                    aria-hidden="true"
                  />
                  <div
                    className={
                      "drop-line " +
                      (snapGuideSec !== null ? "magnetic-locked" : "")
                    }
                    style={{
                      left:
                        (snapGuideSec !== null ? snapGuideSec : dropState.sec) *
                        pps,
                    }}
                  >
                    {snapGuideSec !== null && (
                      <span className="motion-snap-pill">磁吸衔接</span>
                    )}
                  </div>
                </>
              )}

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
                  const clipCanSplit = canSplitAt(c, currentTimeSec);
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
                      {clipCanSplit && !timeline.lockedTracks?.motion && (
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
                        disabled={timeline.lockedTracks?.motion}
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
                        title="删除镜头并保留空隙"
                        disabled={timeline.lockedTracks?.motion}
                        onMouseEnter={() => setIntent("delete")}
                        onMouseLeave={() => setIntent(null)}
                        onClick={() => {
                          onDelete(c.id, false);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}

              {tool === "blade" && !!hoverClip && hover && (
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

            {/* Real Video / Media Track (Drag, Trim, Blade Split, Magnetic Snap) */}
            <div
              className="pro-lane video motion-media-lane"
              data-ai-target="timeline-media-lane"
              style={{ backgroundSize: `${rulerStep * pps}px 100%` }}
              onDragOver={(e) => {
                if (acceptLibraryDrag(e, "media")) return;
                if (tool !== "select" || dragTrackRef.current !== "media") return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                const raw = Math.max(
                  0,
                  (e.clientX - rect.left) / pps - dragOffsetSecRef.current,
                );
                if (!snap) {
                  const nextSec = Number(raw.toFixed(3));
                  setDropState((prev) =>
                    prev?.track === "media" && prev.sec === nextSec
                      ? prev
                      : { track: "media", sec: nextSec },
                  );
                  setSnapGuideSec((prev) => (prev === null ? prev : null));
                  return;
                }
                const others = timeline.mediaTrack.filter(
                  (m) => m.id !== dragIdRef.current,
                );
                const thresholdSec = Math.max(0.35, 16 / Math.max(pps, 20));
                const snapped = computeMagneticSnap(
                  raw,
                  dragDurRef.current,
                  others,
                  currentTimeSec,
                  thresholdSec,
                );
                setDropState((prev) =>
                  prev?.track === "media" && prev.sec === snapped.snappedStart
                    ? prev
                    : { track: "media", sec: snapped.snappedStart },
                );
                setSnapGuideSec((prev) =>
                  prev === snapped.guideSec ? prev : snapped.guideSec,
                );
              }}
              onDragLeave={(e) => {
                leaveLibraryTrack(e);
                setDropState((prev) => (prev?.track === "media" ? null : prev));
                setSnapGuideSec(null);
              }}
              onDrop={(e) => {
                if (dropLibraryAsset(e, "media")) return;
                if (dragTrackRef.current !== "media") return;
                e.preventDefault();
                const id = dragIdRef.current || e.dataTransfer.getData("text/media-clip");
                if (id && dropState?.track === "media") {
                  notify(
                    snap
                      ? "视频片段已磁吸衔接"
                      : `视频移动至 ${formatSec(dropState.sec)}`,
                  );
                  onMoveMedia?.(id, dropState.sec, snap, linkSubtitles);
                }
                dragIdRef.current = "";
                dragTrackRef.current = "motion";
                setDropState(null);
                setSnapGuideSec(null);
              }}
              onPointerMove={(e) => {
                if (trimRef.current) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, e.clientX - rect.left);
                setHover({ x, sec: x / pps, lane: "media" });
              }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const sec = Math.max(0, (e.clientX - rect.left) / pps);
                setSelectedGap(null);
                if (tool === "blade" && hoverMedia && onSplitMediaAt) {
                  notify(`已剪开视频 · ${formatSec(sec)}`);
                  onSplitMediaAt(hoverMedia, sec);
                  return;
                }
                onSeek(sec);
              }}
            >
              {followMarker("media")}
              {libraryDropMarker("media")}
              {mediaGaps.map((gap) => {
                const duration = gap.end - gap.start;
                const label = `画面空隙 ${Number(duration.toFixed(2))} 秒`;
                return (
                  <button
                    key={`${gap.start}-${gap.end}`}
                    type="button"
                    className="timeline-gap-block media-gap-block"
                    aria-label={label}
                    aria-pressed={activeGap?.start === gap.start}
                    aria-keyshortcuts="Delete Backspace"
                    title={`${label}，选中后按 Delete 补齐`}
                    style={{ left: gap.start * pps, width: Math.max(2, duration * pps) }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect("");
                      setSelectedGap({ ...gap, track: timeline.mediaTrack });
                      onSeek(gap.start);
                    }}
                  >
                    {duration * pps >= 40 ? `${Number(duration.toFixed(2))}s` : null}
                  </button>
                );
              })}
              {timeline.mediaTrack.length === 0 ? (
                <span className="motion-empty-media-hint">
                  从素材库拖入视频或图片
                </span>
              ) : (
                timeline.mediaTrack.map((media) => {
                  const activeTrim =
                    trim?.track === "media" && trim.id === media.id ? trim : null;
                  const renderStart = activeTrim ? activeTrim.start : media.start;
                  const renderEnd = activeTrim ? activeTrim.end : media.end;
                  const left = renderStart * pps;
                  const clipWidth = Math.max(28, (renderEnd - renderStart) * pps);
                  const isSelected = media.id === selectedId;
                  return (
                    <div
                      key={media.id}
                      data-ai-target={`clip-${media.id}`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      draggable={tool === "select" && !timeline.lockedTracks?.media}
                      onDragStart={(e) => {
                        if (tool !== "select" || timeline.lockedTracks?.media) {
                          e.preventDefault();
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        dragIdRef.current = media.id;
                        dragTrackRef.current = "media";
                        dragOffsetSecRef.current = Math.max(
                          0,
                          (e.clientX - rect.left) / pps,
                        );
                        dragDurRef.current = Math.max(
                          MIN_CLIP_DURATION_SEC,
                          media.end - media.start,
                        );
                        e.dataTransfer.setData("text/media-clip", media.id);
                        e.dataTransfer.effectAllowed = "move";
                        onSelect(media.id);
                      }}
                      onDragEnd={() => {
                        dragIdRef.current = "";
                        dragTrackRef.current = "motion";
                        setDropState(null);
                        setSnapGuideSec(null);
                      }}
                      className={
                        "timeline-clip motion-media-clip" +
                        (isSelected ? " selected" : "") +
                        (isSelected && intent === "delete" ? " clip-intent-delete" : "")
                      }
                      style={{ left, width: clipWidth }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (
                          tool === "blade" &&
                          onSplitMediaAt &&
                          !timeline.lockedTracks?.media
                        ) {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const sec = media.start + (e.clientX - rect.left) / pps;
                          if (canSplitAt(media, sec)) {
                            onSplitMediaAt(media, sec);
                            return;
                          }
                        }
                        onSelect(media.id);
                        onSeek(media.start);
                      }}
                      onKeyDown={(e) => {
                        if (
                          e.target !== e.currentTarget ||
                          (e.key !== "Enter" && e.key !== " ")
                        ) {
                          return;
                        }
                        e.preventDefault();
                        e.stopPropagation();
                        onSelect(media.id);
                        onSeek(media.start);
                      }}
                    >
                      <div className="clip-label">
                        <Film />
                        <span>{media.label || media.src}</span>
                      </div>
                      <div className="motion-clip-sub mono">
                        <span>{formatSec(renderEnd - renderStart)}</span>
                        {onDeleteMedia && (
                          <button
                            type="button"
                            className="motion-media-del"
                            title="删除素材片段并保留空隙"
                            disabled={timeline.lockedTracks?.media}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteMedia(media.id, false);
                            }}
                          >
                            ×
                          </button>
                        )}
                      </div>
                      {tool === "select" && (
                        <>
                          <span
                            className="trim-handle start"
                            onPointerDown={(e) => startTrim(e, media, "start", "media")}
                            onPointerMove={moveTrim}
                            onPointerUp={endTrim}
                            onPointerCancel={() => {
                              trimRef.current = null;
                              setTrim(null);
                            }}
                          />
                          <span
                            className="trim-handle end"
                            onPointerDown={(e) => startTrim(e, media, "end", "media")}
                            onPointerMove={moveTrim}
                            onPointerUp={endTrim}
                            onPointerCancel={() => {
                              trimRef.current = null;
                              setTrim(null);
                            }}
                          />
                        </>
                      )}
                    </div>
                  );
                })
              )}

              {dropState?.track === "media" && (
                <>
                  <div
                    className="motion-drop-ghost"
                    style={{
                      left: dropState.sec * pps,
                      width: Math.max(28, dragDurRef.current * pps),
                    }}
                    aria-hidden="true"
                  />
                  <div
                    className={
                      "drop-line " +
                      (snapGuideSec !== null ? "magnetic-locked" : "")
                    }
                    style={{
                      left:
                        (snapGuideSec !== null ? snapGuideSec : dropState.sec) *
                        pps,
                    }}
                  >
                    {snapGuideSec !== null && (
                      <span className="motion-snap-pill">磁吸衔接</span>
                    )}
                  </div>
                </>
              )}

              {tool === "blade" && !!hoverMedia && hover && (
                <div
                  className="timeline-razor-guide"
                  style={{ left: hover.x }}
                  aria-hidden="true"
                >
                  <span className="timeline-razor-pill">
                    <Scissors size={12} />
                    点击剪开视频 · {formatSec(hover.sec)}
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
              {followMarker("subtitle")}
              {timeline.subtitleTrack.map((cue) => (
                <button
                  type="button"
                  key={cue.id}
                  data-ai-target={`clip-${cue.id}`}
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
              data-ai-target="timeline-audio-lane"
              style={{ height: audioHeight, backgroundSize: `${rulerStep * pps}px 100%` }}
              onDragOver={(event) => acceptLibraryDrag(event, "audio")}
              onDragLeave={leaveLibraryTrack}
              onDrop={(event) => dropLibraryAsset(event, "audio")}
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
              {followMarker("audio")}
              {libraryDropMarker("audio")}
              {audioLanes.flatMap((lane, row) => lane.map((clip) => (
                <TimelineAudioClip key={clip.id} clip={clip} row={row} pps={pps} playhead={currentTimeSec}
                  locked={timeline.lockedTracks?.audio === true} selected={clip.id === selectedId}
                  onSelect={() => onSelect(clip.id)} onEdit={onEditClipGain} />
              )))}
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
          {overlays && overlays.length > 0 && <span>{overlays.length} 个画布图层</span>}
          <span>{timeline.subtitleTrack.length} 条字幕</span>
          <span>{timeline.fps} fps</span>
        </span>
        <span className="timeline-footer-help">
          <kbd>V</kbd> 选择 <kbd>B</kbd> 剃刀 <kbd>S</kbd> 分割{" "}
          <kbd>Delete</kbd> 删除 <kbd>空格</kbd> 播放
        </span>
      </div>
    </section>
  );
});

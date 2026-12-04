import { sliceCanvasOverlay } from "../shared/canvasOverlayClock.js";
import { MIN_CLIP_DURATION_SEC, type CanvasOverlay, type MotionTimeline } from "./schema.js";

type PickedOverlay = Pick<CanvasOverlay, "id" | "start" | "end">;

export type CanvasOverlayEdit =
  | { type: "move"; start: number }
  | { type: "trim"; start: number; end: number }
  | { type: "split"; time: number; newId: string }
  | { type: "duplicate"; newId: string }
  | { type: "delete" };

export function applyCanvasOverlayEdit(timeline: MotionTimeline, picked: PickedOverlay, edit: CanvasOverlayEdit) {
  if (timeline.lockedTracks?.overlay) return null;
  const overlays = timeline.canvasOverlays ?? [];
  const clip = overlays.find((item) => item.id === picked.id);
  if (!clip || clip.start !== picked.start || clip.end !== picked.end) return null;

  const snapFrame = (time: number) => Math.round(Math.max(0, time) * timeline.fps) / timeline.fps;
  let replacement: CanvasOverlay[];
  let selectedId = clip.id;
  switch (edit.type) {
    case "move": {
      const start = snapFrame(edit.start);
      if (!Number.isFinite(start) || Math.abs(start - clip.start) < 0.000001) return null;
      replacement = [{ ...clip, start, end: start + (clip.end - clip.start) }];
      break;
    }
    case "trim": {
      // Keep the unedited edge at its original time in preexisting projects.
      const start = edit.start === clip.start ? clip.start : snapFrame(edit.start);
      const end = edit.end === clip.end ? clip.end : snapFrame(edit.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) ||
          end - start < MIN_CLIP_DURATION_SEC - 0.000001 || (start === clip.start && end === clip.end)) return null;
      replacement = [sliceCanvasOverlay(clip, start, start, end)];
      break;
    }
    case "split": {
      const cut = snapFrame(edit.time);
      if (!Number.isFinite(cut) || cut - clip.start < MIN_CLIP_DURATION_SEC - 0.000001 ||
          clip.end - cut < MIN_CLIP_DURATION_SEC - 0.000001 || overlays.some(({ id }) => id === edit.newId)) return null;
      replacement = [
        sliceCanvasOverlay(clip, clip.start, clip.start, cut),
        { ...sliceCanvasOverlay(clip, cut, cut, clip.end), id: edit.newId },
      ];
      selectedId = edit.newId;
      break;
    }
    case "duplicate": {
      if (overlays.some(({ id }) => id === edit.newId)) return null;
      const start = clip.end;
      replacement = [clip, {
        ...clip,
        id: edit.newId,
        label: ((clip.label || clip.text || "画布图层") + " 副本").slice(0, 60),
        start,
        end: start + (clip.end - clip.start),
      }];
      selectedId = edit.newId;
      break;
    }
    case "delete":
      replacement = [];
      selectedId = "";
      break;
  }

  return {
    timeline: {
      ...timeline,
      canvasOverlays: overlays.flatMap((item) => item.id === clip.id ? replacement : [item]),
      durationSec: Math.max(timeline.durationSec, ...replacement.map((item) => item.end)),
    },
    selectedId,
  };
}

export function canvasOverlayLanes(overlays: readonly CanvasOverlay[]) {
  const lanes: CanvasOverlay[][] = [];
  for (const overlay of [...overlays].sort((a, b) => a.start - b.start)) {
    const lane = lanes.find((items) => (items.at(-1)?.end ?? 0) <= overlay.start + 0.000001);
    if (lane) lane.push(overlay);
    else lanes.push([overlay]);
  }
  return lanes;
}

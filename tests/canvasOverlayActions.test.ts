import { expect, test } from "vitest";
import { applyCanvasOverlayEdit } from "../src/motion/canvasOverlayActions";
import { packTimelineLanes } from "../src/motion/timelineLanes";
import { TimelineSchema, validateTimeline } from "../src/motion/schema";
import { closeGapInTimeline, computeTimelineDurationSec } from "../src/motion/timelineActions";
import { canvasOverlayClock, canvasOverlayFrame } from "../src/shared/canvasOverlayClock";
import { computeMeasuredPauseCut } from "../src/shared/motionRoughCut";
import { previewMepBatch } from "../src/shared/mepProtocol";

function fixture() {
  return TimelineSchema.parse({
    title: "画布图层", fps: 24, durationSec: 5,
    mediaTrack: [{ id: "source", type: "video", src: "/source.mp4", start: 0, end: 5 }],
    audioTracks: [{ id: "voice", src: "/source.mp4", role: "voice", linkedMediaId: "source",
      start: 0, end: 5 }],
    canvasOverlays: [
      { id: "code", type: "customCode", start: 0, end: 4, code: "return { x: t * 10 };" },
      { id: "image", type: "image", start: 1, end: 2.5, imageSrc: "/logo.png" },
    ],
  });
}

test("crop and split expose the original animation clock at the corresponding frame", () => {
  const timeline = fixture();
  const original = timeline.canvasOverlays![0];
  const cropped = applyCanvasOverlayEdit(timeline, original, { type: "trim", start: .79, end: 3.26 })!;
  const clip = cropped.timeline.canvasOverlays![0];
  expect(clip.start).toBe(19 / 24);
  expect(clip.end).toBe(78 / 24);
  expect(canvasOverlayClock(clip, 2)).toEqual(canvasOverlayClock(original, 2));

  const split = applyCanvasOverlayEdit(cropped.timeline, clip, { type: "split", time: 2, newId: "tail" })!;
  const [left, right, image] = split.timeline.canvasOverlays!;
  expect(split.selectedId).toBe("tail");
  expect(left.end).toBe(right.start);
  expect(image.id).toBe("image");
  expect(canvasOverlayClock(right, 2)).toEqual({ time: 2, duration: 4 });
  expect(canvasOverlayClock(left, 47 / 24)).toEqual(canvasOverlayClock(original, 47 / 24));
  expect(split.timeline.mediaTrack).toBe(timeline.mediaTrack);
  expect(split.timeline.audioTracks).toBe(timeline.audioTracks);
});

test("slide, breathe and fade share the same animation across a split", () => {
  const timeline = fixture();
  const overlay = timeline.canvasOverlays![1];
  overlay.animationPhases = { entrance: "slide-up", exit: "fade", loop: "breathe" };
  const original = canvasOverlayFrame(overlay, 1.2);
  expect(original.y).toBeGreaterThan(overlay.y);
  expect(original.opacity).toBeLessThan(1);
  expect(original.scale).toBeGreaterThan(overlay.scale);
  const result = applyCanvasOverlayEdit(timeline, overlay, { type: "split", time: 1.75, newId: "tail" })!;
  const tail = result.timeline.canvasOverlays!.find(({ id }) => id === "tail")!;
  expect(canvasOverlayFrame(tail, 1.75)).toEqual(canvasOverlayFrame(overlay, 1.75));
  expect(canvasOverlayFrame(tail, 2.4).opacity).toBeCloseTo(.1 / .45);
});

test("moves layered clips independently and guards stale ranges and track locks", () => {
  const timeline = fixture();
  const [clip, image] = timeline.canvasOverlays!;
  const lanes = packTimelineLanes([clip, image]);
  expect(lanes.map((lane) => lane.map(({ id }) => id))).toEqual([["code"], ["image"]]);
  const move = applyCanvasOverlayEdit(timeline, clip, { type: "move", start: 1.23 })!;
  const moved = move.timeline.canvasOverlays![0];
  expect(moved.start).toBe(1.25);
  expect(move.timeline.durationSec).toBe(5.25);
  expect(canvasOverlayClock(moved, 2.25)).toEqual(canvasOverlayClock(clip, 1));
  expect(computeTimelineDurationSec(move.timeline)).toBe(5.25);
  expect(applyCanvasOverlayEdit(move.timeline, clip, { type: "delete" })).toBeNull();
  const copy = applyCanvasOverlayEdit(move.timeline, moved, { type: "duplicate", newId: "copy" })!;
  const cloned = copy.timeline.canvasOverlays!.find(({ id }) => id === "copy")!;
  expect(cloned.start).toBe(5.25);
  expect(applyCanvasOverlayEdit(copy.timeline, cloned, { type: "delete" })?.timeline.durationSec).toBe(9.25);
  const locked = { ...timeline, lockedTracks: { motion: false, media: false, subtitle: false, audio: false, overlay: true } };
  expect(applyCanvasOverlayEdit(locked, clip, { type: "move", start: 1 })).toBeNull();
  expect(closeGapInTimeline(locked, .5, 1).ok).toBe(false);
  expect(validateTimeline(TimelineSchema.parse(move.timeline)).valid).toBe(true);
});

test("measured cuts preserve the later overlay's original phase and reject locked edits", () => {
  const timeline = fixture();
  const cuts = [{ clipId: "source", start: 2, end: 3 }];
  const result = computeMeasuredPauseCut(timeline, cuts);
  const parts = result.nextTimeline.canvasOverlays!.filter(({ id }) => id.startsWith("code"));
  expect(parts.map(({ start, end }) => [start, end])).toEqual([[0, 2], [2, 3]]);
  expect(canvasOverlayClock(parts[1], 2.5)).toEqual({ time: 3.5, duration: 4 });
  const locked = { ...timeline, lockedTracks: { motion: false, media: false, subtitle: false, audio: false, overlay: true } };
  const hash = "1".repeat(64);
  const preview = previewMepBatch(locked, 1, {
    protocolVersion: "mep/1.0", baseRevision: 1, agentRole: "editor", reason: "去停顿",
    ops: [{ op: "cutMeasuredPauses", cuts, sourceHashes: { source: hash }, signature: hash, expiresAt: Date.now() + 1000 }],
  });
  expect(preview.ok).toBe(false);
  expect(preview.error).toContain("画布图层轨已锁定");
});

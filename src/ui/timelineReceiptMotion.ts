import { cueRange } from "../core/subtitles";
import { clipDurationMs } from "../core/time";
import type { AtomicOperationRecord, Clip, Cue, Project } from "../core/types";
import { layerOf } from "./videoLayout";

type Range = { inMs: number; outMs: number };
export type TimelineEndpoint<T> = Range & { item: T };
export type TimelineChange<T> = {
  id: string;
  kind: "add" | "split" | "remove" | "move" | "resize" | "update";
  before?: TimelineEndpoint<T>;
  after?: TimelineEndpoint<T>;
};

export const timelineClipRange = (clip: Clip): Range => ({
  inMs: clip.timelineInMs,
  outMs: clip.timelineInMs + clipDurationMs(clip),
});

function indexById<T extends { id: string }>(items: T[]) {
  return new Map(items.map((item) => [item.id, item]));
}

function endpoint<T>(item: T | undefined, rangeOf: (item: T) => Range | null) {
  const range = item === undefined ? null : rangeOf(item);
  return item === undefined || !range ? undefined : { item, ...range };
}

function change<T>(
  id: string,
  before: TimelineEndpoint<T> | undefined,
  after: TimelineEndpoint<T> | undefined,
  addedBySplit: boolean,
  changedLane = false,
): TimelineChange<T> | undefined {
  if (!before && !after) return undefined;
  if (!after) return { id, kind: "remove", before };
  if (!before) return { id, kind: addedBySplit ? "split" : "add", after };
  const resized = before.outMs - before.inMs !== after.outMs - after.inMs;
  const moved = before.inMs !== after.inMs || changedLane;
  return {
    id,
    kind: resized ? "resize" : moved ? "move" : "update",
    before,
    after,
  };
}

export function timelineReceiptMotion(
  receipt: AtomicOperationRecord,
  project: Pick<Project, "id" | "clips" | "cues">,
): { clips: TimelineChange<Clip>[]; cues: TimelineChange<Cue>[] } {
  const clips: TimelineChange<Clip>[] = [];
  const cues: TimelineChange<Cue>[] = [];
  if (receipt.projectId !== project.id) return { clips, cues };

  const currentClips = indexById(project.clips);
  const beforeClips = indexById(receipt.before.clips);
  const afterClips = indexById(receipt.after.clips);
  const split = receipt.operationType === "split";
  for (const id of new Set([...beforeClips.keys(), ...afterClips.keys()])) {
    const before = beforeClips.get(id);
    const after = afterClips.get(id);
    const current = currentClips.get(id);
    if (
      after && current
        ? after.timelineInMs !== current.timelineInMs ||
          after.sourceInMs !== current.sourceInMs ||
          after.sourceOutMs !== current.sourceOutMs ||
          after.track !== current.track ||
          after.assetId !== current.assetId ||
          layerOf(after) !== layerOf(current)
        : after !== current
    )
      continue;
    const item = change(
      id,
      endpoint(before, timelineClipRange),
      endpoint(after, timelineClipRange),
      split,
      !!before &&
        !!after &&
        (before.track !== after.track || layerOf(before) !== layerOf(after)),
    );
    if (item) clips.push(item);
  }

  const currentCues = indexById(project.cues);
  const beforeCues = indexById(receipt.before.cues);
  const afterCues = indexById(receipt.after.cues);
  const movingClips = new Map(
    clips.flatMap((item) =>
      item.before && item.after && item.before.inMs !== item.after.inMs
        ? [[item.id, item.before.item] as const]
        : [],
    ),
  );
  const cueOnTimeline = (cue: Cue, clip?: Clip) =>
    cue.role === "source" ? cueRange(cue, clip ? [clip] : []) : null;

  for (const id of new Set([...beforeCues.keys(), ...afterCues.keys()])) {
    const before = beforeCues.get(id);
    const after = afterCues.get(id);
    const current = currentCues.get(id);
    if (
      after && current
        ? after.clipId !== current.clipId ||
          after.absoluteInMs !== current.absoluteInMs ||
          after.offsetInClipMs !== current.offsetInClipMs ||
          after.durationMs !== current.durationMs ||
          after.text !== current.text ||
          after.role !== current.role
        : after !== current
    )
      continue;
    const item = change(
      id,
      endpoint(before, (cue) =>
        cueOnTimeline(
          cue,
          beforeClips.get(cue.clipId || "") ||
            currentClips.get(cue.clipId || ""),
        ),
      ),
      endpoint(after, (cue) =>
        cueOnTimeline(cue, currentClips.get(cue.clipId || "")),
      ),
      split,
    );
    if (item) cues.push(item);
  }
  if (movingClips.size) {
    for (const cue of project.cues) {
      const clipId = cue.clipId;
      if (!clipId || beforeCues.has(cue.id) || afterCues.has(cue.id)) continue;
      const beforeClip = movingClips.get(clipId);
      if (!beforeClip) continue;
      const item = change(
        cue.id,
        endpoint(cue, (value) => cueOnTimeline(value, beforeClip)),
        endpoint(cue, (value) =>
          cueOnTimeline(value, currentClips.get(clipId)),
        ),
        false,
      );
      if (item) cues.push(item);
    }
  }
  return { clips, cues };
}

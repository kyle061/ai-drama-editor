import { Ajv } from "ajv";
import { schema } from "./schema.js";
import type { Edl } from "./types.js";
export * from "./types.js";
export { schema } from "./schema.js";
export const TICKS_PER_SECOND = 35_280_000;
export const TICKS_PER_MS = TICKS_PER_SECOND / 1000;
const validator = new Ajv({ allErrors: true, strict: false }).compile<Edl>(
  schema,
);
export class EdlValidationError extends Error {
  constructor(public issues: string[]) {
    super("EDL validation failed: " + issues.join("; "));
  }
}
export function validateEdl(input: unknown): Edl {
  if (!validator(input))
    throw new EdlValidationError(
      (validator.errors || []).map(
        (e) => `${e.instancePath || "/"} ${e.message}`,
      ),
    );
  const edl: Edl = input;
  const issues: string[] = [];
  const ids = new Set<string>();
  const unique = (id: string) => {
    if (ids.has(id)) issues.push(`duplicate id: ${id}`);
    ids.add(id);
  };
  unique(edl.project.id);
  const assets = new Map(edl.assets.map((a) => [a.id, a]));
  for (const a of edl.assets) {
    unique(a.id);
    if (a.uri !== `asset://${a.id}`) issues.push(`asset uri mismatch: ${a.id}`);
  }
  const clips = new Map(
    edl.tracks.flatMap((t) => t.clips).map((c) => [c.id, c]),
  );
  const safeSum = (a: number, b: number) => Number.isSafeInteger(a + b);
  for (const track of edl.tracks) {
    unique(track.id);
    const ordered = [...track.clips].sort(
      (a, b) => a.timelineStart - b.timelineStart,
    );
    let end = 0;
    for (const c of ordered) {
      unique(c.id);
      const asset = assets.get(c.assetId);
      if (!asset) issues.push(`missing asset: ${c.assetId}`);
      else {
        if (
          c.sourceStart + c.sourceDuration > asset.durationTicks &&
          asset.type !== "image"
        )
          issues.push(`source range: ${c.id}`);
        if (
          (track.type === "audio" &&
            asset.type !== "audio" &&
            !asset.hasAudio) ||
          (track.type === "video" && !["video", "image"].includes(asset.type))
        )
          issues.push(`track asset type: ${c.id}`);
      }
      if (
        c.box &&
        (track.type !== "video" ||
          c.box.x + c.box.w > edl.project.resolution.width ||
          c.box.y + c.box.h > edl.project.resolution.height)
      )
        issues.push(`box range: ${c.id}`);
      const expectedTimeline = Math.max(
        1,
        Math.round((c.sourceDuration / TICKS_PER_MS) / c.speed) * TICKS_PER_MS,
      );
      if (Math.abs(c.timelineDuration - expectedTimeline) > TICKS_PER_MS)
        issues.push(`speed mapping: ${c.id}`);
      if (
        !safeSum(c.sourceStart, c.sourceDuration) ||
        !safeSum(c.timelineStart, c.timelineDuration)
      )
        issues.push(`unsafe time range: ${c.id}`);
      if (c.timelineStart < end) issues.push(`overlap: ${track.id}`);
      end = c.timelineStart + c.timelineDuration;
      if (
        c.importedAudioAssetId &&
        !assets.get(c.importedAudioAssetId)?.hasAudio
      )
        issues.push(`missing imported audio: ${c.id}`);
      if (c.audioStatus === "imported" && !c.importedAudioAssetId)
        issues.push(`missing audio binding: ${c.id}`);
      if (c.transitionIn && c.transitionIn.durationTicks > c.timelineDuration)
        issues.push(`transition range: ${c.id}`);
      if (c.transitionOut && c.transitionOut.durationTicks > c.timelineDuration)
        issues.push(`transition out range: ${c.id}`);
      if (
        (c.audioFadeInTicks ?? 0) + (c.audioFadeOutTicks ?? 0) >
        c.timelineDuration
      )
        issues.push(`audio fade range: ${c.id}`);
    }
  }
  for (const cue of edl.subtitles) {
    unique(cue.id);
    if (cue.clipId) {
      const clip = clips.get(cue.clipId);
      if (
        !clip ||
        cue.absoluteStart !== undefined ||
        cue.offsetTicks + cue.durationTicks > clip.timelineDuration
      )
        issues.push(`subtitle binding: ${cue.id}`);
    } else if (
      cue.absoluteStart === undefined ||
      !safeSum(cue.absoluteStart, cue.durationTicks)
    )
      issues.push(`subtitle range: ${cue.id}`);
  }
  if (issues.length) throw new EdlValidationError(issues);
  return structuredClone(edl);
}
export const serializeEdl = (input: unknown) =>
  JSON.stringify(validateEdl(input), null, 2);
export const deserializeEdl = (text: string) => validateEdl(JSON.parse(text));
export function msToTicks(ms: number) {
  const ticks = Math.round(ms * TICKS_PER_MS);
  if (!Number.isFinite(ms) || ms < 0 || !Number.isSafeInteger(ticks))
    throw new EdlValidationError(["invalid milliseconds"]);
  return ticks;
}
export const ticksToMs = (ticks: number) => ticks / TICKS_PER_MS;
export function frameToTicks(
  frame: number,
  numerator: number,
  denominator: number,
) {
  if (
    ![frame, numerator, denominator].every(Number.isSafeInteger) ||
    frame < 0 ||
    numerator <= 0 ||
    denominator <= 0
  )
    throw new EdlValidationError(["invalid frame rate"]);
  const value =
    (BigInt(frame) * BigInt(TICKS_PER_SECOND) * BigInt(denominator) +
      BigInt(Math.floor(numerator / 2))) /
    BigInt(numerator);
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new EdlValidationError(["unsafe frame time"]);
  return Number(value);
}

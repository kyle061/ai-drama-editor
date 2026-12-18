import type { MepAuditReceipt, MepChangeEntry, MepOperation } from "../shared/mepProtocol.js";
import type { MotionTimeline } from "./schema.js";

const FOLLOW_TRACKS = {
  motion: { label: "动效", color: "#5ac8fa" },
  media: { label: "画面", color: "#ffcc55" },
  subtitle: { label: "字幕", color: "#bf8cff" },
  audio: { label: "音频", color: "#5ce3aa" },
  canvas: { label: "画布", color: "#70baff" },
};

export type FollowTrack = keyof typeof FOLLOW_TRACKS;

export interface MepFollowStep {
  track: FollowTrack;
  label: string;
  color: string;
  description: string;
  targetId?: string;
  atSec?: number;
  previewSec?: number;
}

function findTrack(timeline: MotionTimeline, id?: string) {
  if (!id) return undefined;
  const tracks = {
    motion: timeline.motionTrack,
    media: timeline.mediaTrack,
    subtitle: timeline.subtitleTrack,
    audio: timeline.audioTracks,
    canvas: timeline.canvasOverlays ?? [],
  };
  for (const track of ["motion", "media", "subtitle", "audio", "canvas"] as const) {
    const item = tracks[track].find((entry) => entry.id === id);
    if (item) return { track, item };
  }
  return undefined;
}

function operationTrack(change: MepChangeEntry, op?: MepOperation): FollowTrack {
  switch (change.op) {
    case "addSubtitle":
    case "patchSubtitle":
    case "removeSubtitle":
      return "subtitle";
    case "setBgm":
    case "setAudioVolume":
    case "setAudioDucking":
    case "setMixGain":
    case "addOpeningMusic":
      return "audio";
    case "keepSemanticHighlights":
    case "cutMeasuredPauses":
      return "media";
    case "snapBeatCuts":
      return change.beatCuts?.[0]?.track ?? "media";
    case "moveClip":
    case "trimClip":
    case "splitClip":
    case "removeClip":
      return op && "track" in op ? op.track : "media";
    case "addClip":
    case "patchClip":
      return "motion";
    default:
      return "canvas";
  }
}

/** Display saved objects and times, including the original position of removed items. */
export function mepFollowSteps(
  receipt: Pick<MepAuditReceipt, "changes" | "beforeTimeline">,
  saved: MotionTimeline,
  ops: MepOperation[],
): MepFollowStep[] {
  return receipt.changes.map((change) => {
    const op = ops[change.opIndex];
    const removed = change.op === "removeClip" || change.op === "removeSubtitle";
    const id = change.op === "splitClip" ? change.createdClipId : change.targetId;
    const after = removed ? undefined : findTrack(saved, id);
    const before = findTrack(receipt.beforeTimeline, change.targetId);
    const track = after?.track ?? before?.track ?? operationTrack(change, op);
    const trimEdge = change.op === "trimClip" ? change.atSec : undefined;
    const targetId = trimEdge !== undefined && after &&
      (trimEdge < after.item.start || trimEdge > after.item.end) ? undefined : after?.item.id;
    const position = trimEdge ?? after?.item.start ?? change.atSec ?? before?.item.start
      ?? (track === "audio" ? saved.audioTracks.find((audio) => audio.role === "bgm")?.start : undefined);
    const atSec = track === "canvas" && !after ? undefined : Math.min(saved.durationSec, Math.max(0, position ?? 0));
    const trimmedTail = trimEdge !== undefined && op?.op === "trimClip" && before?.item.start === op.start &&
      op.end < before.item.end;
    const previewSec = trimmedTail && atSec !== undefined ? Math.max(0, atSec - 1 / saved.fps)
      : after?.track === "motion" || after?.track === "canvas" ? after.item.start + Math.min(0.45, (after.item.end - after.item.start) * 0.3)
        : atSec;
    return {
      ...FOLLOW_TRACKS[track], track, description: change.description,
      targetId,
      atSec, previewSec,
    };
  });
}

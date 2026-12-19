import { z } from "zod";
import {
  validateEdl,
  msToTicks,
  ticksToMs,
  TICKS_PER_SECOND,
  type Edl,
  type EdlFrameRate,
} from "@auto-studio/edl";
import type { Project, Clip, Cue, Aspect } from "./types.js";
import { clipDurationMs, clipSpeed, frameSize } from "./time.js";
import { AppError } from "./errors.js";
export const cueStyleInput = z.object({
  fontFamily: z.string(),
  fontSize: z.number().positive(),
  color: z.string(),
  background: z.string(),
  position: z.enum(["bottom", "top", "center"]),
  maxLines: z.number().int().positive(),
  animation: z.enum(["fade-in", "tech-line", "tech-flow"]).optional(),
  techFlow: z
    .object({
      nodes: z.array(z.string()).min(1).max(5),
      firstStep: z.number().int().min(1).max(20),
      accentColor: z.string().regex(/^#[a-fA-F0-9]{6}$/),
      strokeWidth: z.number().min(1.5).max(6),
      speed: z.number().min(.5).max(2.5),
    })
    .strict()
    .optional(),
});
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
export function rationalFrameRate(fps: number): EdlFrameRate {
  for (const n of [24000, 30000, 60000])
    if (Math.abs(fps - n / 1001) < 0.0001)
      return { numerator: n, denominator: 1001 };
  const numerator = Math.round(fps * 1000),
    denominator = 1000,
    d = gcd(numerator, denominator);
  return { numerator: numerator / d, denominator: denominator / d };
}
export function toProtocolEdl(
  p: Pick<
    Project,
    | "id"
    | "name"
    | "mutationGeneration"
    | "aspect"
    | "fps"
    | "assets"
    | "clips"
    | "cues"
  >,
): Edl {
  if (
    p.clips.some(
      (c) =>
        !Number.isInteger(c.videoLayer ?? 0) ||
        (c.videoLayer ?? 0) < 0 ||
        (c.videoLayer ?? 0) > 3 ||
        (c.track !== "video" && ((c.videoLayer ?? 0) !== 0 || c.box)) ||
        (c.audioLayer !== undefined &&
          (c.audioLayer !== 0 && c.audioLayer !== 1 ||
            c.track !== "audio" && c.audioLayer !== 0)),
    )
  )
    throw new AppError(
      "edl_capability",
      "画面层需为0～3，音频层需为0～1，片段只可设置所属类型的层级",
    );
  const resolution = frameSize(p.aspect, "1080");
  return validateEdl({
    schemaVersion: "2.0.0",
    project: {
      id: p.id,
      name: p.name,
      revision: p.mutationGeneration,
      frameRate: rationalFrameRate(p.fps),
      resolution,
      timebase: { ticksPerSecond: TICKS_PER_SECOND },
    },
    assets: p.assets.map((a) => ({
      id: a.id,
      type: a.kind,
      uri: `asset://${a.id}`,
      name: a.name,
      durationTicks: msToTicks(a.durationMs),
      hasAudio: a.hasAudio,
      status: a.status,
    })),
    tracks: [
      ...Array.from(
        { length: Math.max(0, ...p.clips.map((c) => c.videoLayer ?? 0)) + 1 },
        (_, layer) => ({ type: "video" as const, layer }),
      ),
      { type: "audio" as const, layer: 0 },
      ...(p.clips.some((c) => c.audioLayer === 1)
        ? [{ type: "audio" as const, layer: 1 }]
        : []),
    ].map(({ type, layer }, order) => ({
      id: `track-${type}${layer ? `-${layer}` : ""}`,
      type,
      name: `${type === "video" ? "V" : "A"}${layer + 1}`,
      order,
      muted: false,
      locked: false,
      clips: p.clips
        .filter(
          (c) =>
            c.track === type &&
            ((type === "video" ? c.videoLayer : c.audioLayer) ?? 0) === layer,
        )
        .map((c) => ({
          id: c.id,
          assetId: c.assetId,
          timelineStart: msToTicks(c.timelineInMs),
          timelineDuration: msToTicks(clipDurationMs(c)),
          sourceStart: msToTicks(c.sourceInMs),
          sourceDuration: msToTicks(c.sourceOutMs) - msToTicks(c.sourceInMs),
          speed: clipSpeed(c),
          volume: c.volume,
          ...(c.box ? { box: c.box } : {}),
          ...(c.audioFadeInMs !== undefined && c.audioFadeInMs !== 0
            ? { audioFadeInTicks: msToTicks(c.audioFadeInMs) }
            : {}),
          ...(c.audioFadeOutMs !== undefined && c.audioFadeOutMs !== 0
            ? { audioFadeOutTicks: msToTicks(c.audioFadeOutMs) }
            : {}),
          cropX: c.cropX,
          cropY: c.cropY,
          locked: c.locked,
          mustKeep: c.mustKeep,
          audioStatus: c.audioStatus,
          ...(c.shotId ? { shotId: c.shotId } : {}),
          ...(c.importedAudioAssetId
            ? { importedAudioAssetId: c.importedAudioAssetId }
            : {}),
          ...(c.transitionIn
            ? {
                transitionIn: {
                  type: c.transitionIn.type,
                  durationTicks: msToTicks(c.transitionIn.durationMs),
                },
              }
            : {}),
          ...(c.transitionOut
            ? {
                transitionOut: {
                  type: "fade" as const,
                  durationTicks: msToTicks(c.transitionOut.durationMs),
                },
              }
            : {}),
          ...(c.filter ? { filter: c.filter } : {}),
        })),
    })),
    subtitles: p.cues.map((c) => ({
      id: c.id,
      groupId: c.groupId,
      ...(c.clipId ? { clipId: c.clipId } : {}),
      offsetTicks: msToTicks(c.offsetInClipMs),
      ...(c.absoluteInMs !== undefined
        ? { absoluteStart: msToTicks(c.absoluteInMs) }
        : {}),
      durationTicks: msToTicks(c.durationMs),
      language: c.language,
      role: c.role,
      text: c.text,
      manualProof: c.manualProof,
      stale: c.stale,
      uncertain: c.uncertain,
      origin: c.origin,
      quality: c.quality,
      ...(c.style ? { style: c.style } : {}),
    })),
    render: { format: "mp4", videoCodec: "h264", audioCodec: "aac" },
  });
}
/** Explicit migration from the previously exported @1 view, with no file-path guessing. */
export function migrateEdl(input: unknown): Edl {
  if (typeof input === "object" && input !== null && "schemaVersion" in input)
    return validateEdl(input);
  const n = z.number().finite().nonnegative();
  const legacy = z
    .object({
      schema: z.literal("ai-auto-studio/edl@1"),
      projectId: z.string().min(1),
      revision: n.int(),
      aspect: z.enum(["9:16", "16:9", "1:1"]),
      fps: z.number().positive(),
      durationMs: n,
      assets: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          kind: z.enum(["video", "audio", "image", "subtitle"]),
          durationMs: n.positive(),
          status: z.enum(["ready", "missing", "unsupported", "damaged"]),
        }),
      ),
      clips: z.array(
        z.object({
          id: z.string(),
          assetId: z.string(),
          track: z.enum(["video", "audio"]),
          audioLayer: z.number().int().min(0).max(1).optional(),
          timelineInMs: n,
          sourceInMs: n,
          sourceOutMs: n,
          volume: z.number().min(0).max(2),
          audioFadeInMs: n.optional(),
          audioFadeOutMs: n.optional(),
          cropX: z.number().min(0).max(1),
          cropY: z.number().min(0).max(1),
          locked: z.boolean(),
          mustKeep: z.boolean(),
          audioStatus: z.enum(["native", "imported", "none"]),
          importedAudioAssetId: z.string().optional(),
          shotId: z.string().optional(),
          transitionIn: z
            .object({ type: z.enum(["fade", "flash"]), durationMs: n.positive() })
            .nullable()
            .optional(),
          transitionOut: z
            .object({ type: z.literal("fade"), durationMs: n.positive() })
            .nullable()
            .optional(),
          speed: z.number().min(0.25).max(4).optional(),
          filter: z
            .object({
              preset: z.enum(["none", "cinema", "suspense", "warm", "cool", "bw"]),
              brightness: z.number().min(-1).max(1).optional(),
              contrast: z.number().min(0).max(3).optional(),
              saturation: z.number().min(0).max(3).optional(),
            })
            .nullable()
            .optional(),
        }),
      ),
      cues: z.array(
        z.object({
          id: z.string(),
          groupId: z.string(),
          clipId: z.string().optional(),
          offsetInClipMs: n,
          absoluteInMs: n.optional(),
          durationMs: n.positive(),
          language: z.string(),
          role: z.enum(["source", "translation"]),
          text: z.string(),
          manualProof: z.boolean(),
          stale: z.boolean(),
          uncertain: z.boolean(),
          origin: z.enum(["auto", "manual", "import"]),
          quality: z.enum(["translated", "pending", "source"]),
          style: cueStyleInput.optional(),
        }),
      ),
    })
    .parse(input);
  return toProtocolEdl({
    id: legacy.projectId,
    name: legacy.projectId,
    mutationGeneration: legacy.revision,
    aspect: legacy.aspect,
    fps: legacy.fps,
    assets: legacy.assets.map((a) => ({
      ...a,
      path: "",
      origin: "import",
      analysisStatus: "none",
      hasAudio:
        a.kind === "audio" ||
        legacy.clips.some(
          (c) => c.assetId === a.id && c.audioStatus === "native",
        ),
    })),
    clips: legacy.clips,
    cues: legacy.cues,
  });
}
export function restoreEdlContent(p: Project, input: unknown): void {
  const edl = migrateEdl(input);
  if (edl.project.id !== p.id)
    throw new AppError("edl_project", "EDL 不属于当前工程，请在原工程中恢复");
  const aspect = (["9:16", "16:9", "1:1"] as Aspect[]).find((a) => {
    const s = frameSize(a, "1080");
    return (
      s.width === edl.project.resolution.width &&
      s.height === edl.project.resolution.height
    );
  });
  if (!aspect)
    throw new AppError("edl_capability", "当前编辑器暂不支持此输出尺寸");
  if (
    edl.tracks.filter((t) => t.type === "audio" && t.id !== "track-audio-1").length > 1 ||
    new Set(edl.tracks.filter((t) => t.type === "video").map((t) => t.order))
      .size !== edl.tracks.filter((t) => t.type === "video").length ||
    edl.tracks.some(
      (t) =>
        t.locked ||
        t.muted ||
        (t.type === "video" &&
          (t.order > 3 || (t.order > 0 && t.id !== `track-video-${t.order}`))),
    )
  )
    throw new AppError(
      "edl_capability",
      "当前编辑器暂不支持恢复额外轨道或轨道级状态",
    );
  for (const a of edl.assets) {
    const existing = p.assets.find((x) => x.id === a.id);
    if (
      !existing ||
      existing.kind !== a.type ||
      msToTicks(existing.durationMs) !== a.durationTicks
    )
      throw new AppError(
        "edl_asset",
        "素材引用与当前工程不一致，请先定位素材：" + a.name,
      );
  }
  // Existing files, generated-asset identity and external tasks remain authoritative.
  const oldClips = new Map(p.clips.map((c) => [c.id, c]));
  const clips: Clip[] = edl.tracks.flatMap((t) =>
    t.clips.map((c) => ({
      id: c.id,
      assetId: c.assetId,
      track: t.type,
      ...(t.type === "video" && t.order ? { videoLayer: t.order } : {}),
      ...(t.type === "audio" && t.id === "track-audio-1" ? { audioLayer: 1 } : {}),
      ...(c.box ? { box: c.box } : {}),
      timelineInMs: ticksToMs(c.timelineStart),
      sourceInMs: ticksToMs(c.sourceStart),
      sourceOutMs: ticksToMs(c.sourceStart + c.sourceDuration),
      volume: c.volume,
      ...(c.audioFadeInTicks !== undefined
        ? { audioFadeInMs: ticksToMs(c.audioFadeInTicks) }
        : {}),
      ...(c.audioFadeOutTicks !== undefined
        ? { audioFadeOutMs: ticksToMs(c.audioFadeOutTicks) }
        : {}),
      cropX: c.cropX,
      cropY: c.cropY,
      locked: c.locked,
      mustKeep: c.mustKeep,
      audioStatus: c.audioStatus,
      importedAudioAssetId: c.importedAudioAssetId,
      speed: c.speed,
      transitionIn: c.transitionIn
        ? { type: c.transitionIn.type, durationMs: ticksToMs(c.transitionIn.durationTicks) }
        : undefined,
      transitionOut: c.transitionOut
        ? { type: "fade", durationMs: ticksToMs(c.transitionOut.durationTicks) }
        : undefined,
      filter: c.filter,
      shotId: c.shotId ?? oldClips.get(c.id)?.shotId,
    })),
  );
  const cues: Cue[] = edl.subtitles.map((c) => ({
    id: c.id,
    groupId: c.groupId,
    clipId: c.clipId,
    offsetInClipMs: ticksToMs(c.offsetTicks),
    absoluteInMs:
      c.absoluteStart === undefined ? undefined : ticksToMs(c.absoluteStart),
    durationMs: ticksToMs(c.durationTicks),
    language: c.language,
    role: c.role,
    text: c.text,
    manualProof: c.manualProof,
    stale: c.stale,
    uncertain: c.uncertain,
    origin: c.origin,
    quality: c.quality,
    style: c.style,
  }));
  p.clips = clips;
  p.cues = cues;
  p.name = edl.project.name;
  p.aspect = aspect;
  p.fps = edl.project.frameRate.numerator / edl.project.frameRate.denominator;
}

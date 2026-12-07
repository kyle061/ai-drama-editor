import { AspectFitModeSchema, type AspectFitMode, type MotionTimeline } from "./schema.js";

const ASPECT_DIMENSIONS = {
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
} as const;
const RESOLUTION_SHORT_SIDE = { "720p": 720, "1080p": 1080, "4k": 2160 };

export type ExportAspect = "original" | keyof typeof ASPECT_DIMENSIONS;
export type ExportResolution = "original" | keyof typeof RESOLUTION_SHORT_SIDE;
export type ExportFit = AspectFitMode;
export type ExportFormat = "mp4" | "wav" | "gif";

export interface MotionExportOptions {
  resolution?: ExportResolution;
  fps?: number;
  aspect?: ExportAspect;
  fit?: ExportFit;
  format?: ExportFormat;
  lufsTarget?: number;
  includeAudio?: boolean;
  burnInSubtitles?: boolean;
}

const even = (size: number) => Math.max(2, Math.round(size / 2) * 2);

export function prepareMotionExport(saved: MotionTimeline, options: MotionExportOptions) {
  const aspect = options.aspect;
  const [baseWidth, baseHeight] = aspect && aspect !== "original" && Object.hasOwn(ASPECT_DIMENSIONS, aspect)
    ? ASPECT_DIMENSIONS[aspect]
    : [saved.width, saved.height];
  const baseShortSide = Math.min(baseWidth, baseHeight);
  const fromPreset = options.resolution && options.resolution !== "original" &&
    Object.hasOwn(RESOLUTION_SHORT_SIDE, options.resolution) ? RESOLUTION_SHORT_SIDE[options.resolution] : undefined;
  const requestedShortSide = fromPreset ?? (options.resolution === "original" ? Math.min(saved.width, saved.height) : baseShortSide);
  const scale = Math.min(requestedShortSide / baseShortSide, 3840 / Math.max(baseWidth, baseHeight));
  const width = even(baseWidth * scale);
  const height = even(baseHeight * scale);
  const fps = typeof options.fps === "number" && Number.isInteger(options.fps) && options.fps >= 15 && options.fps <= 120
    ? options.fps : saved.fps;
  const fit = AspectFitModeSchema.safeParse(options.fit).data;
  const format = options.format === "wav" || options.format === "gif" ? options.format : "mp4";
  return {
    // Canvas coordinates remain in the chosen aspect's design units.
    timeline: {
      ...saved, width: baseWidth, height: baseHeight, fps, aspectFitMode: fit ?? saved.aspectFitMode ?? "cover",
      mediaTrack: fit ? saved.mediaTrack.map((clip) => clip.aspectFitMode
        ? { ...clip, aspectFitMode: undefined } : clip) : saved.mediaTrack,
      burnInSubtitles: format !== "wav" && (options.burnInSubtitles ?? saved.burnInSubtitles ?? true),
    },
    width,
    height,
    format,
    includeAudio: format === "wav" || (format !== "gif" && options.includeAudio !== false),
  };
}

export function containedAreaFraction(sourceWidth: number, sourceHeight: number, width: number, height: number) {
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  return (sourceWidth * sourceHeight * scale * scale) / (width * height);
}

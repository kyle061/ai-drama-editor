import type { z } from "zod";
import type { OpeningMusicPlanSchema } from "../shared/mepProtocol.js";
import type { MotionTimeline } from "./schema.js";
import type { VersionTarget } from "./versions.js";
import type { MotionAssetRecord } from "../server/motionWorkspace.js";
import type { BatchQueueAction, BatchQueueJob } from "./exportQueue.js";
import type { MotionExportOptions } from "./exportSettings.js";

export type { ExportAspect, ExportFit, ExportResolution } from "./exportSettings.js";

type RenderFrameWork = { reused: number; captured: number };

export type ProjectExportResult =
  | { ok: true; outputPath: string; findings: number; playbackUrl?: string }
  | { ok: false; error: string; target?: VersionTarget };

interface RenderResult {
  ok: boolean;
  canceled?: boolean;
  outputPath: string;
  playbackUrl?: string;
  frames: number;
  durationSec: number;
  frameWork?: RenderFrameWork;
  quality?: RenderQualityReport;
  qualityError?: string;
}

export interface RenderProgressPayload {
  frame: number;
  totalFrames: number;
  percent: number;
  stage: string;
  checking?: boolean;
  indeterminate?: boolean;
  frameWork?: RenderFrameWork;
}

export interface RenderQualityReport {
  decodable: boolean;
  width: number;
  height: number;
  durationMs: number;
  hasAudio: boolean;
  audio?: { integratedLufs: number | null; truePeakDbtp: number | null };
  findings: Array<{
    code: string;
    message: string;
    startMs?: number;
    endMs?: number;
    gainDb?: number;
    openingMusic?: z.infer<typeof OpeningMusicPlanSchema>;
  }>;
  findingsTruncated: boolean;
  captionReview?: { requested: number; captured: number; scanned: number };
  scope: string;
}

export interface RenderQualitySpec {
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  targetLufs?: number;
  mixReview?: boolean;
  omitAudio?: boolean;
  captionCheck?: {
    requested: number;
    samples: Array<{ frame: number; cueId: string; box: [number, number, number, number]; textBoxes: number[][] | null }>;
  };
}

export interface ProjectInspection {
  target: VersionTarget;
  quality: RenderQualityReport;
  unresolvedDucking: number;
}

export interface WorkbenchRecordingStatus {
  state: "idle" | "recording" | "paused" | "waiting" | "saving" | "retry";
  seconds: number;
  error?: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  platform: string;
  recordingStatus: () => Promise<WorkbenchRecordingStatus>;
  startRecording: (idleOnly: boolean) => Promise<WorkbenchRecordingStatus>;
  pauseRecording: (paused: boolean) => Promise<WorkbenchRecordingStatus>;
  stopRecording: () => Promise<{ asset: MotionAssetRecord; seconds: number }>;
  discardRecording: () => Promise<WorkbenchRecordingStatus>;
  onRecordingStatus: (callback: (status: WorkbenchRecordingStatus) => void) => () => void;

  getMediaFilePath?: (file: File) => string;
  openMediaFolder?: () => Promise<string | null>;
  openMediaFile: () => Promise<{
    canceled: boolean;
    filePath?: string;
    name?: string;
  }>;
  openSubtitleFile: () => Promise<{
    canceled: boolean;
    filePath?: string;
    name?: string;
    content?: string;
  }>;
  chooseExportDestination: (defaultName: string) => Promise<{
    canceled: boolean;
    filePath?: string;
  }>;
  renderMp4: (options: MotionExportOptions & {
    outputPath: string;
    target?: VersionTarget;
    inspect?: boolean;
  }) => Promise<RenderResult>;
  changeBatchExportQueue: (input: BatchQueueAction) => Promise<BatchQueueJob[]>;
  renderProjectMp4: (target: VersionTarget, options: Omit<MotionExportOptions, "format"> & {
    queueId?: string;
  }) => Promise<RenderResult>;
  inspectProjectMp4: (target: VersionTarget, options: Omit<MotionExportOptions, "format">) => Promise<RenderResult & { unresolvedDucking?: number }>;
  cancelRender?: () => Promise<{ canceled: boolean }>;
  revealInFolder: (filePath: string) => Promise<void>;
  onRenderProgress: (cb: (p: RenderProgressPayload) => void) => () => void;
  onMenuAction: (cb: (action: string) => void) => () => void;
}

declare global {
  interface Window {
    autoStudioDesktop?: DesktopBridge;
    __setMotionTime?: (sec: number) => void;
    __prepareMotionFrame?: (sec: number, cacheable: boolean) => Promise<boolean>;
    __setMotionSnapshot?: (timeline: MotionTimeline, reuseFrames: boolean) => Promise<void>;
    __describeMotionFrames?: (start: number, count: number) => Array<string | null>;
    __readCaptionTextBoxes?: (image: string, width: number, height: number) => Promise<number[][]>;
    __motionReady?: boolean;
  }
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return window.autoStudioDesktop || null;
}

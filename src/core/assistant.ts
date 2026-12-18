import type { MediaAsset, Project, AtomicOperationRecord, CueStyle } from "./types.js";

export interface AssistantInput {
  autoCut: boolean;
  subtitles: boolean;
  goal: string;
  durationMs: number;
  language: string;
}
export interface AssistantTranscript {
  assetId: string;
  segments: {
    startMs: number;
    endMs: number;
    text: string;
    language: string;
  }[];
}
export interface AssistantContext {
  assets: MediaAsset[];
  system: string;
  input: string;
}
export interface AssistantReport {
  summary: string;
  summarySource: "model" | "validated-result";
  durationMs: number;
  subtitleCount: number;
  clips: {
    clipId: string;
    assetId: string;
    name: string;
    sourceInMs: number;
    sourceOutMs: number;
    timelineInMs: number;
    reason?: string;
  }[];
  removedClipIds: string[];
}
export interface AssistantProgress {
  stage: "checking" | "transcribing" | "planning" | "validating" | "ready";
  detail: string;
  provider?: string;
  model?: string;
}
export interface AssistantRun {
  signal?: AbortSignal;
  onProgress?: (value: AssistantProgress) => void;
}
export interface RoughCutOptions {
  thresholdDb: number;
  minSilenceMs: number;
  paddingMs: number;
}
export interface RoughCutCandidate {
  id: string;
  clipId: string;
  assetId: string;
  detectedSourceInMs: number;
  detectedSourceOutMs: number;
  sourceInMs: number;
  sourceOutMs: number;
  timelineInMs: number;
  timelineOutMs: number;
}
export interface RoughCutReview {
  options: RoughCutOptions;
  candidates: RoughCutCandidate[];
  excludedIds: string[];
}
export interface RoughCutResult {
  project: Project;
  operations: AtomicOperationRecord[];
  report: AssistantReport;
  candidates: RoughCutCandidate[];
  sourceHashes?: Record<string, string>;
}
export interface OpeningTitleOptions {
  text: string;
  durationMs: number;
  animation?: CueStyle["animation"];
  cueId?: string;
}
export type SceneSplitResult = Pick<Project, "clips" | "cues"> & {
  operations: AtomicOperationRecord[];
  sourceHashes: Record<string, string>;
};

export interface AssistantExecutor {
  sceneSplit?(
    project: Project,
    clipId: string,
    signal?: AbortSignal,
  ): Promise<SceneSplitResult>;
  verifySceneSplit?(
    project: Project,
    sourceHashes: Record<string, string>,
  ): Promise<{ verified: true }>;
  openingTitle?(
    project: Project,
    options: OpeningTitleOptions,
  ): Promise<{
    project: Project;
    operations: AtomicOperationRecord[];
    report: AssistantReport;
  }>;
  roughCut?(
    project: Project,
    options: RoughCutOptions,
    signal?: AbortSignal,
  ): Promise<RoughCutResult>;
  selectRoughCut?(
    project: Project,
    review: RoughCutReview,
    sourceHashes: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<RoughCutResult>;
  verifyRoughCut?(
    project: Project,
    sourceHashes: Record<string, string>,
  ): Promise<{ verified: true }>;
  saved?(
    project: Project,
    taskId: string,
  ): Promise<{
    project: Project;
    operations: AtomicOperationRecord[];
    report: AssistantReport;
  }>;
  context(
    project: Project,
    input: AssistantInput,
    transcripts: AssistantTranscript[],
  ): Promise<AssistantContext>;
  prepare(
    project: Project,
    input: AssistantInput,
    transcripts: AssistantTranscript[],
    reply: string,
  ): Promise<{
    project: Project;
    operations: AtomicOperationRecord[];
    report: AssistantReport;
  }>;
}

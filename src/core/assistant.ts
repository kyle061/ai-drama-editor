import type { MediaAsset, Project, AtomicOperationRecord } from "./types.js";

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
export interface AssistantExecutor {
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
  ): Promise<{ project: Project; operations: AtomicOperationRecord[] }>;
}

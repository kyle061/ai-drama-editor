import type { AtomicOperationRecord, Clip, Cue, Project } from "./types.js";
import type { OperationPreview } from "./edl.js";

export interface PendingOperation {
  preview: OperationPreview;
  committing: boolean;
  execution?: OperationExecution;
  conflict?: string;
  executionError?: string;
}

export type ExecutionControl =
  "advance" | "pause" | "resume" | "cancel" | "takeover";
export interface OperationExecution {
  id: string;
  projectId: string;
  version: number;
  state: "running" | "paused" | "ready" | "cancelled" | "failed";
  cursor: number;
  total: number;
  timeline: { clips: Clip[]; cues: Cue[] };
  last?: AtomicOperationRecord;
  error?: string;
}
export interface ExecutionTransport {
  check(
    project: Project,
    expected: Project,
    operations: AtomicOperationRecord[],
  ): Promise<{ available: boolean }>;
  start(
    id: string,
    project: Project,
    expected: Project,
    operations: AtomicOperationRecord[],
    expiresAt: string,
  ): Promise<OperationExecution>;
  view(id: string, projectId: string): Promise<OperationExecution>;
  control(
    id: string,
    projectId: string,
    version: number,
    action: ExecutionControl,
  ): Promise<OperationExecution>;
  result(
    id: string,
    projectId: string,
  ): Promise<{ project: Project; operations: AtomicOperationRecord[] }>;
  discard(id: string, projectId: string): Promise<unknown>;
}

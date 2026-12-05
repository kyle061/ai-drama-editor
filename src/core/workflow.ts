import type { AtomicOperationRecord, Project } from "./types.js";

export type WorkflowState =
  | "pending"
  | "queued"
  | "running"
  | "waiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "paused";
export interface PublishCopy {
  title: string;
  description: string;
  hashtags: string[];
  coverText: string;
}
export interface AssemblyShot {
  segmentId: string;
  description: string;
  narration: string;
  durationMs: number;
}
export interface AssemblyOptions {
  projectSha256: string;
  projectRevision: number;
  taskRevision: number;
  planningTaskId: string;
  voiceAssetId: string;
  durationMs: number;
  shots: AssemblyShot[];
}
export interface AssemblySelection {
  segmentId: string;
  assetId: string;
  durationMs: number;
}
export interface AssemblyInput {
  taskId: string;
  nodeId: string;
  revision: number;
  projectSha256: string;
  shots?: AssemblySelection[];
  useImageOrder?: boolean;
}
export interface ArticleParagraphOptions {
  projectSha256: string;
  operationId: string;
  paragraphs: {
    segmentId: string;
    text: string;
    startMs: number;
    endMs: number;
  }[];
}

export interface ArticleExportSource {
  taskId: string;
  operationId: string;
}

export function articleSource(
  operations: AtomicOperationRecord[] | undefined,
  taskId: string,
  operationId: string,
): ArticleExportSource | undefined {
  const operation = operations?.[0];
  if (operation?.operationType !== "registerAsset") return;
  const parameters = operation.parameters;
  if (
    !parameters ||
    typeof parameters !== "object" ||
    !("productionSource" in parameters)
  )
    return;
  const source = parameters.productionSource;
  if (
    source &&
    typeof source === "object" &&
    "taskId" in source &&
    source.taskId === taskId &&
    "timing" in source &&
    source.timing === "proportional-plan"
  ) {
    return { taskId, operationId };
  }
}

export function appliedArticleSource(project: Project, taskId: string) {
  const history = project.history.at(-1);
  return history && articleSource(history.operations, taskId, history.id);
}

export interface DeliveryRecord {
  id: string;
  taskId: string;
  projectId: string;
  projectSha256: string;
  operatorId: string;
  createdAt: string;
  coverAtMs: number;
  files: { name: string; size: number; sha256: string }[];
  size: number;
  sha256: string;
}
export interface PublicationEvent {
  requestId: string;
  revision: number;
  platform: string;
  status: "prepared" | "published" | "failed" | "withdrawn";
  url: string;
  note: string;
  recordedAt: string;
  operatorId: string;
}
export interface PublicationRecord {
  formatVersion: 1;
  taskId: string;
  projectId: string;
  bundleId: string;
  bundleSha256: string;
  revision: number;
  events: PublicationEvent[];
}
export interface WorkflowNode {
  id: string;
  label: string;
  kind:
    | "project_summary"
    | "validate_edl"
    | "check_assets"
    | "inspect_export"
    | "detect_scenes"
    | "approval"
    | "report"
    | "article_assembly"
    | "article_export"
    | "tool";
  toolId?: string;
  needs: string[];
  timeoutMs: number;
}
export interface WorkflowDefinition {
  id: string;
  version: number;
  name: string;
  description: string;
  nodes: WorkflowNode[];
}
export interface WorkflowStep {
  nodeId: string;
  state: WorkflowState;
  input: Record<string, unknown>;
  output?: unknown;
  attempts: {
    number: number;
    startedAt: string;
    finishedAt?: string;
    error?: string;
    receipt?: unknown;
  }[];
  error?: string;
  requiresRetry?: boolean;
}
export interface ProductionTask {
  formatVersion: 1;
  id: string;
  operatorId: string;
  requestId: string;
  projectId: string;
  workflow: WorkflowDefinition;
  input: {
    projectId: string;
    projectSha256: string;
    projectRevision: number;
    inspectExport?: boolean;
    editor?: {
      transcription?: {
        providerId: string;
        providerModel: string;
        overrides?: Record<
          string,
          { providerId: string; providerModel: string }
        >;
      };
      conversation?: boolean;
      inspectFrames?: boolean;
      parentTaskId?: string;
      providerId: string;
      providerModel: string;
      sourceHashes?: Record<string, string>;
      input: import("./assistant.js").AssistantInput;
    };
    detectScenes?: boolean;
    agent?: {
      id: string;
      mode: "assistant" | "copilot" | "auto";
      goal: string;
      article: string;
      providerId: string;
      targetSeconds: number;
      voice?: string;
      speed?: number;
      articleProduction?: {
        voiceProviderId: string;
        asrProviderId: string;
        language: string;
        autoDeliver?: boolean;
        matchImages?: boolean;
        techTitle?: boolean;
        techFlow?: boolean;
        sourceNarration?: boolean;
        backgroundMusic?: boolean;
        paragraph?: {
          parentTaskId: string;
          operationId: string;
          segmentId: string;
          startMs: number;
          endMs: number;
        };
        overrides?: Record<string, string>;
      };
      scriptSource?: {
        taskId: string;
        revision: number;
        nodeId: string;
        receiptSha256: string;
        textSha256: string;
      };
      voiceSource?: {
        taskId: string;
        revision: number;
        nodeId: string;
        receiptSha256: string;
        audioSha256: string;
        assetId: string;
        language: string;
      };
    };
  };
  state: WorkflowState;
  revision: number;
  createdAt: string;
  updatedAt: string;
  steps: WorkflowStep[];
  logs: { sequence: number; at: string; nodeId?: string; message: string }[];
  approvals: {
    nodeId: string;
    decision: string;
    at: string;
    operatorId: string;
  }[];
  retryCount: number;
  error?: string;
}
export interface ProductionOverview {
  templates: WorkflowDefinition[];
  tasks: ProductionTask[];
  currentArticle?: ArticleExportSource & { projectRevision: number };
}

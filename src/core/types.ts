export type Aspect = "9:16" | "16:9" | "1:1";
export type ProjectMode = "edit" | "generate";
export type SaveState = "saved" | "dirty" | "save_failed";
export type AudioStatus = "native" | "imported" | "none";

export type GenerationState =
  | "submitting"
  | "queued"
  | "generating"
  | "fetching"
  | "probing"
  | "completed"
  | "failed"
  | "cancelled"
  | "unverified";

export type StepStatus =
  | "pending"
  | "waiting"
  | "running"
  | "done"
  | "failed"
  | "skipped"
  | "blocked"
  | "invalidated";

export interface MediaAsset {
  id: string;
  kind: "video" | "audio" | "image" | "subtitle";
  path: string;
  origin: "import" | "generated" | "candidate";
  name: string;
  durationMs: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
  status: "ready" | "missing" | "unsupported" | "damaged";
  statusReason?: string;
  language?: string;
  analysisStatus: "none" | "partial" | "done";
  fingerprint?: { size: number; mtimeMs: number };
  bitrate?: number;
  sampleRate?: number;
  mediaCreatedAt?: string;
  contentSha256?: string;
  shotId?: string;
  heldReason?: string;
}

export type ClipFilterPreset =
  | "none"
  | "cinema"
  | "suspense"
  | "warm"
  | "cool"
  | "bw";

/** A measured reference-video style that can be applied to a local edit plan. */
export interface StyleTemplate {
  id: string;
  name: string;
  sourceName: string;
  durationMs: number;
  cutPointsMs: number[];
  avgCutDurationMs: number;
  pace: "fast" | "medium" | "slow";
  bpm: number | null;
  beatPointsMs: number[];
  recommendedFilter: ClipFilterPreset;
  recommendedTransition: "none" | "fade" | "flash";
  createdAt: string;
}

export interface ClipFilter {
  preset: ClipFilterPreset;
  brightness?: number;
  contrast?: number;
  saturation?: number;
}

export type EditStrategy =
  | "auto"
  | "tight"
  | "trailer"
  | "highlight"
  | "dialogue";

export interface VideoBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Clip {
  id: string;
  assetId: string;
  track: "video" | "audio";
  /** 0 is the main picture; 1..3 are composited above it. */
  videoLayer?: number;
  audioLayer?: number;
  box?: VideoBox;
  timelineInMs: number;
  sourceInMs: number;
  sourceOutMs: number;
  speed?: number;
  locked: boolean;
  mustKeep: boolean;
  volume: number;
  audioFadeInMs?: number;
  audioFadeOutMs?: number;
  transitionIn?: { type: "fade" | "flash"; durationMs: number } | null;
  transitionOut?: { type: "fade"; durationMs: number } | null;
  filter?: ClipFilter | null;
  cropX: number;
  cropY: number;
  shotId?: string;
  audioStatus: AudioStatus;
  importedAudioAssetId?: string;
}

export interface CueStyle {
  fontFamily: string;
  fontSize: number;
  color: string;
  background: string;
  position: "bottom" | "top" | "center";
  maxLines: number;
  animation?: "fade-in" | "tech-line" | "tech-flow";
  techFlow?: import("@auto-studio/edl").EdlTechFlow;
}

export interface Cue {
  id: string;
  groupId: string;
  language: string;
  role: "source" | "translation";
  text: string;
  clipId?: string;
  offsetInClipMs: number;
  durationMs: number;
  absoluteInMs?: number;
  manualProof: boolean;
  stale: boolean;
  uncertain: boolean;
  origin: "auto" | "manual" | "import";
  quality: "translated" | "pending" | "source";
  style?: CueStyle;
}

export type Command =
  | { type: "addClip"; clip: Clip; ripple?: boolean; overrideLock?: boolean }
  | {
      type: "split";
      clipId: string;
      atMs?: number;
      atSourceMs?: number;
      rightId: string;
      overrideLock?: boolean;
    }
  | {
      type: "trim";
      clipId: string;
      sourceInMs?: number;
      sourceOutMs?: number;
      ripple?: boolean;
      overrideLock?: boolean;
    }
  | {
      type: "move";
      clipId: string;
      timelineInMs: number;
      ripple?: boolean;
      overrideLock?: boolean;
    }
  | {
      type: "delete";
      clipId: string;
      ripple?: boolean;
      overrideLock?: boolean;
      releaseMustKeep?: boolean;
    }
  | {
      type: "setVolume";
      clipId: string;
      volume: number;
      overrideLock?: boolean;
    }
  | {
      type: "setAudioFades";
      clipId: string;
      fadeInMs: number;
      fadeOutMs: number;
      overrideLock?: boolean;
    }
  | {
      type: "setTransition";
      clipId: string;
      transition: { type: "fade" | "flash"; durationMs: number } | null;
      overrideLock?: boolean;
    }
  | {
      type: "setTransitionOut";
      clipId: string;
      transition: { type: "fade"; durationMs: number } | null;
      overrideLock?: boolean;
    }
  | {
      type: "setSpeed";
      clipId: string;
      speed: number;
      overrideLock?: boolean;
    }
  | {
      type: "setFilter";
      clipId: string;
      filter: ClipFilter | null;
      overrideLock?: boolean;
    }
  | {
      type: "closeGaps";
      track: "video" | "audio";
      overrideLock?: boolean;
    }
  | {
      type: "replaceTrackClips";
      track: "video" | "audio";
      clips: Clip[];
      overrideLock?: boolean;
    }
  | {
      type: "setVideoLayout";
      clipId: string;
      videoLayer?: number;
      box?: VideoBox | null;
      overrideLock?: boolean;
    }
  | { type: "setLock"; clipId: string; locked?: boolean; mustKeep?: boolean }
  | {
      type: "setCrop";
      clipId: string;
      cropX: number;
      cropY: number;
      overrideLock?: boolean;
    }
  | {
      type: "attachImportedAudio";
      clipId: string;
      assetId: string;
      overrideLock?: boolean;
    }
  | { type: "clearAudio"; clipId: string; overrideLock?: boolean }
  | { type: "addCue"; cue: Cue; overrideLock?: boolean }
  | {
      type: "updateCue";
      cueId: string;
      text?: string;
      offsetInClipMs?: number;
      absoluteInMs?: number;
      durationMs?: number;
      manualProof?: boolean;
      style?: CueStyle;
      overrideLock?: boolean;
    }
  | { type: "deleteCue"; cueId: string; overrideLock?: boolean };

export interface Impact {
  notes: string[];
  removedCueIds: string[];
  manualCueIds: string[];
  createdIds: string[];
}
export interface AtomicOperationRecord {
  operationId: string;
  operationType: string;
  projectId: string;
  baseRevision: number;
  targetId: string;
  parameters: unknown;
  before: { clips: Clip[]; cues: Cue[] };
  after: { clips: Clip[]; cues: Cue[] };
}

export interface Utterance {
  id: string;
  assetId: string;
  sourceInMs: number;
  sourceOutMs: number;
  text: string;
  language: string;
  confidence: number;
  uncertain: boolean;
  mixed: boolean;
}

export interface Beat {
  id: string;
  kind: "pause" | "conflict" | "suspense" | "dialogue";
  assetId: string;
  sourceInMs: number;
  sourceOutMs: number;
  text?: string;
  confidence: number;
  energy?: number;
}

export interface AnalysisShot {
  id: string;
  assetId: string;
  sourceInMs: number;
  sourceOutMs: number;
  label: string;
  energy?: number;
  keyframePath?: string;
}

export interface Analysis {
  updatedAt: string;
  method: string;
  limitation: string;
  language: string;
  uncertain: boolean;
  utterances: Utterance[];
  shots: AnalysisShot[];
  beats: Beat[];
}

export interface ScriptDoc {
  title: string;
  body: string;
  style: string;
  targetDurationMs: number;
  aspect: Aspect;
  source: "user" | "local-draft" | "provider";
}

export interface Character {
  id: string;
  name: string;
  appearance: string;
  costume: string;
  notes: string;
  referenceImages: string[];
  revision: number;
}

export interface SceneProfile {
  id: string;
  name: string;
  description: string;
  referenceImages: string[];
  revision: number;
}

export interface ShotVersion {
  id: string;
  taskId?: string;
  providerId: string;
  model: string;
  prompt: string;
  characterRevision: Record<string, number>;
  sceneRevision?: number;
  referenceApplied: boolean;
  status: GenerationState | "candidate" | "accepted";
  filePath?: string;
  cost: number | null;
  costBasis: string;
  audioStatus: AudioStatus;
  createdAt: string;
}

export interface Shot {
  id: string;
  order: number;
  characterIds: string[];
  sceneId?: string;
  action: string;
  shotSize: string;
  cameraMove: string;
  dialogue: string;
  subtitle: string;
  targetDurationMs: number;
  aspect: Aspect;
  serviceId: string;
  model: string;
  referenceImagePaths: string[];
  stale: boolean;
  staleReason?: string;
  mediaAssetId?: string;
  candidateAssetId?: string;
  versions: ShotVersion[];
  audioStatus: AudioStatus;
  dubbingStatus: "none";
}

export interface PlanConflict {
  code: "duration_must_keep";
  message: string;
  mustKeepMs: number;
  targetMs: number;
  clipIds: string[];
  options: Array<"extend_duration" | "keep_reviewing">;
}

export type QualitySeverity = "error" | "warning";

/** A deterministic, actionable finding produced from the current project snapshot. */
export interface QualityIssue {
  /** Stable rule/id pair so a finding can be tracked across renders. */
  id: string;
  rule: string;
  severity: QualitySeverity;
  title: string;
  message: string;
  suggestion: string;
  clipId?: string;
  cueId?: string;
  relatedIds: string[];
  timecode?: string;
  timeRange?: { inMs: number; outMs: number };
  /** Whether the issue can be resolved by a deterministic undoable command. */
  fixable?: boolean;
  /** Short action label shown by the quality panel. */
  fixLabel?: string;
}

export interface QualityReport {
  issues: QualityIssue[];
  errorCount: number;
  warningCount: number;
  canConfirm: boolean;
  requiresHumanReview: boolean;
  summary: string;
}

export type PlanEvidenceKind = "clip" | "utterance" | "beat" | "shot";

export interface PlanEvidence {
  kind: PlanEvidenceKind;
  id: string;
  label: string;
  summary: string;
  assetId?: string;
  timeRange?: { inMs: number; outMs: number };
  timecode?: string;
  confidence?: number;
  uncertain?: boolean;
}

export interface PlanStep {
  id: string;
  index: number;
  kind: "edit" | "subtitle" | "generate" | "place";
  targetLabel: string;
  action: string;
  timeLabel: string;
  purpose: string;
  impact: string;
  status: StepStatus;
  dependsOn: string[];
  touches: string[];
  commands: Command[];
  producesIds: string[];
  highlightId?: string;
  shotId?: string;
  subtitleBind?: {
    assetId: string;
    sourceInMs: number;
    sourceOutMs: number;
    text: string;
    language: string;
    uncertain: boolean;
    targetLanguage: string;
    shotId?: string;
  };
  costEstimate: number | null;
  costBasis: string;
  error?: string;
  failOnce?: boolean;
  /** Evidence is optional to keep plans written by older versions readable. */
  evidence?: PlanEvidence[];
  evidenceSummary?: string;
}

export interface Plan {
  id: string;
  version: number;
  mode: ProjectMode;
  strategy?: EditStrategy;
  goal: string;
  targetDurationMs: number;
  aspect: Aspect;
  languages: string[];
  approved: boolean;
  approvedAt?: string;
  budgetLimit: number | null;
  budgetSpent: number;
  currency: string;
  conflict: PlanConflict | null;
  conflictResolution?: "extend_duration" | "keep_reviewing";
  steps: PlanStep[];
  citedTrendIds: string[];
  createdAt: string;
  invalidated: boolean;
  summary: string;
  /** Quality is absent on legacy plans and is populated for newly generated edit plans. */
  quality?: QualityReport;
}

export interface ExecutionState {
  phase:
    | "idle"
    | "ready"
    | "previewing"
    | "awaiting_confirm"
    | "running"
    | "pausing"
    | "paused"
    | "blocked"
    | "failed"
    | "completed"
    | "cancelled";
  mode: "continuous" | "step";
  pauseRequested: boolean;
  confirmedStepId?: string;
  allowRemainingAfterTakeover: boolean;
  previewStepIds: string[];
  baselineCheckpointId?: string;
  blockReason?: string;
  lastError?: string;
  note?: string;
}

export interface GenerationTask {
  id: string;
  shotId: string;
  planId: string;
  idempotencyKey: string;
  remoteId?: string;
  providerId: string;
  state: GenerationState;
  stateLog: GenerationState[];
  costEstimate: number | null;
  costBasis: string;
  costCharged: number | null;
  filePath?: string;
  error?: string;
  disposition: "pending" | "placed" | "held";
  holdReason?: string;
  invalidated: boolean;
  pauseNote?: string;
  createdAt: string;
  updatedAt: string;
  mutationGeneration: number;
}

export interface Term {
  id: string;
  source: string;
  target: string;
  language: string;
}

export interface TrendSnapshot {
  trendId: string;
  title: string;
  summary: string;
  url: string;
  publishedAt: string | null;
  citedAt: string;
  use: "topic" | "title" | "narration" | "subtitle";
}

export interface Checkpoint {
  id: string;
  label: string;
  at: string;
  snapshot: DocSnapshot;
  note: string;
}

export interface HistoryEntry {
  assistantTaskId?: string;
  assistantReport?: import("./assistant.js").AssistantReport;
  roughCut?: import("./assistant.js").RoughCutReview;
  id: string;
  at: string;
  label: string;
  impact: string;
  operations?: AtomicOperationRecord[];
}

export interface Deliverable {
  id: string;
  kind: "mp4" | "srt" | "project";
  path: string;
  createdAt: string;
  complete: true;
}

export interface Job {
  id: string;
  kind: "analyze" | "generate" | "translate" | "export" | "trend";
  state: "queued" | "running" | "completed" | "failed" | "cancelled";
  phase: string;
  progress: number | null;
  error?: string;
  outputPath?: string;
  articleExport?: import("./workflow.js").ArticleExportSource;
  quality?: import("../motion/desktopBridge.js").RenderQualityReport & {
    type: "export-quality";
    jobId: string;
    file: string;
    sha256: string;
  };
  qualityError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocSnapshot {
  profile?: Pick<
    Project,
    | "name"
    | "mode"
    | "aspect"
    | "fps"
    | "style"
    | "sourceLanguage"
    | "targetLanguages"
  >;
  assets: MediaAsset[];
  clips: Clip[];
  cues: Cue[];
  shots: Shot[];
  characters: Character[];
  scenes: SceneProfile[];
  script?: ScriptDoc;
  plans: Plan[];
  activePlanId?: string;
  execution: ExecutionState;
  generationTasks: GenerationTask[];
  glossary: Term[];
  trendSnapshots: TrendSnapshot[];
  deliverables: Deliverable[];
  mutationGeneration: number;
}

export interface Project {
  formatVersion: 1;
  id: string;
  name: string;
  mode: ProjectMode;
  aspect: Aspect;
  fps: number;
  style: string;
  createdAt: string;
  updatedAt: string;
  saveState: SaveState;
  saveError?: string;
  directory: string;
  sourceLanguage: string;
  targetLanguages: string[];
  assets: MediaAsset[];
  clips: Clip[];
  cues: Cue[];
  analysis?: Analysis;
  script?: ScriptDoc;
  characters: Character[];
  scenes: SceneProfile[];
  shots: Shot[];
  plans: Plan[];
  activePlanId?: string;
  execution: ExecutionState;
  generationTasks: GenerationTask[];
  glossary: Term[];
  trendSnapshots: TrendSnapshot[];
  checkpoints: Checkpoint[];
  undoStack: DocSnapshot[];
  redoStack: DocSnapshot[];
  history: HistoryEntry[];
  deliverables: Deliverable[];
  warnings: string[];
  mutationGeneration: number;
  jobs: Job[];
}

export const VERIFIED_SUBTITLE_LANGS = ["zh", "en", "ja", "ko"] as const;

export interface ProviderConfig {
  id: string;
  kind:
    | "openai"
    | "anthropic"
    | "gemini"
    | "deepseek"
    | "compatible"
    | "video"
    | "local";
  name: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  concurrency: number;
  enabled: boolean;
  pricePerSecond?: number;
  supportsSpeech?: boolean;
  supportsImageGeneration?: boolean;
  imageModel?: string;
  /** Optional explicit OpenAI-compatible audio transcription URL. */
  transcriptionEndpoint?: string;
}

export interface CapabilityReport {
  connected: boolean | "untested";
  chat: boolean | "unverified";
  translate: boolean | "unverified";
  transcribe: boolean | "unverified";
  video: boolean | "unverified";
  vision: boolean | "unverified";
  note: string;
}

export type AITextTask = "plan" | "script" | "translate";
export interface AITextTaskStatus {
  providerId: string;
  providerName: string;
  model: string;
  ready: boolean;
  code?: string;
  message: string;
}

export interface TrendSourceConfig {
  id: string;
  type: "bilibili" | "rss" | "manual";
  name: string;
  enabled: boolean;
  url: string;
}

export interface AppSettings {
  providers: ProviderConfig[];
  assignments: {
    plan: string;
    script: string;
    translate: string;
    transcribe: string;
    trendSummary: string;
    video: string;
  };
  dataScope: {
    allowText: boolean;
    allowFrames: boolean;
    allowAudio: boolean;
    allowVideo: boolean;
    authorizedProviderIds: string[];
    providerPermissions?: Record<string, ProviderDataPermissions>;
  };
  budgetLimit: number | null;
  budgetSpent: number;
  animationMs: number;
  executionMode: "continuous" | "step";
  trendSources: TrendSourceConfig[];
  verifiedCapabilities: Record<string, CapabilityReport>;
}

export type ProviderDataKind = "text" | "audio" | "frames" | "video";
export type ProviderDataPermissions = Record<ProviderDataKind, boolean>;

export interface TrendRecord {
  license?: string;
  id: string;
  sourceId: string;
  sourceItemId: string;
  title: string;
  keywords: string[];
  summary: string;
  summaryOrigin: "source" | "ai" | "manual";
  sourceName: string;
  url: string;
  publishedAt: string | null;
  collectedAt: string;
  region: string | null;
  category: string | null;
  heat: { metric: string; value: number | null };
  heatHistory: { at: string; value: number | null }[];
  tags: string[];
  favorite: boolean;
  archived: boolean;
  excluded: boolean;
}

export interface TrendSourceState {
  collecting?: boolean;
  license?: string;
  id: string;
  type: "bilibili" | "rss" | "manual";
  name: string;
  enabled: boolean;
  url: string;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  status: "never" | "ok" | "failed";
}

export interface TrendLibrary {
  revision?: number;
  audit?: { at: string; action: string; target: string; count: number }[];
  sources: TrendSourceState[];
  items: TrendRecord[];
}

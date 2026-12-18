import { nid } from "./ids.js";
import type {
  DocSnapshot,
  ExecutionState,
  Project,
  ProjectMode,
  Aspect,
} from "./types.js";

export function emptyExecution(
  mode: "continuous" | "step" = "continuous",
): ExecutionState {
  return {
    phase: "idle",
    mode,
    pauseRequested: false,
    allowRemainingAfterTakeover: true,
    previewStepIds: [],
  };
}

export function createProjectData(input: {
  name: string;
  mode: ProjectMode;
  aspect: Aspect;
  directory: string;
  now: string;
  executionMode?: "continuous" | "step";
}): Project {
  return {
    formatVersion: 1,
    id: nid("prj"),
    name: input.name,
    mode: input.mode,
    aspect: input.aspect,
    fps: 30,
    style: input.mode === "generate" ? "写实视频" : "",
    createdAt: input.now,
    updatedAt: input.now,
    saveState: "dirty",
    directory: input.directory,
    sourceLanguage: "zh",
    targetLanguages: ["en"],
    assets: [],
    clips: [],
    cues: [],
    characters: [],
    scenes: [],
    shots: [],
    plans: [],
    execution: emptyExecution(input.executionMode),
    generationTasks: [],
    glossary: [],
    trendSnapshots: [],
    checkpoints: [],
    undoStack: [],
    redoStack: [],
    history: [],
    deliverables: [],
    warnings: [],
    mutationGeneration: 0,
    jobs: [],
  };
}

export function contentSnapshot(project: Project): DocSnapshot {
  return {
    profile: {
      name: project.name,
      mode: project.mode,
      aspect: project.aspect,
      fps: project.fps,
      style: project.style,
      sourceLanguage: project.sourceLanguage,
      targetLanguages: [...project.targetLanguages],
    },
    assets: structuredClone(project.assets),
    clips: structuredClone(project.clips),
    cues: structuredClone(project.cues),
    shots: structuredClone(project.shots),
    characters: structuredClone(project.characters),
    scenes: structuredClone(project.scenes),
    script: project.script ? structuredClone(project.script) : undefined,
    plans: structuredClone(project.plans),
    activePlanId: project.activePlanId,
    execution: structuredClone(project.execution),
    generationTasks: structuredClone(project.generationTasks),
    glossary: structuredClone(project.glossary),
    trendSnapshots: structuredClone(project.trendSnapshots),
    deliverables: structuredClone(project.deliverables),
    mutationGeneration: project.mutationGeneration,
  };
}

export function restoreContent(project: Project, snapshot: DocSnapshot): void {
  if (snapshot.profile)
    Object.assign(project, structuredClone(snapshot.profile));
  project.assets = structuredClone(snapshot.assets);
  project.clips = structuredClone(snapshot.clips);
  project.cues = structuredClone(snapshot.cues);
  project.shots = structuredClone(snapshot.shots);
  project.characters = structuredClone(snapshot.characters);
  project.scenes = structuredClone(snapshot.scenes);
  project.script = snapshot.script
    ? structuredClone(snapshot.script)
    : undefined;
  project.plans = structuredClone(snapshot.plans);
  project.activePlanId = snapshot.activePlanId;
  project.execution = structuredClone(snapshot.execution);
  project.generationTasks = structuredClone(snapshot.generationTasks);
  project.glossary = structuredClone(snapshot.glossary);
  project.trendSnapshots = structuredClone(snapshot.trendSnapshots);
  project.deliverables = structuredClone(snapshot.deliverables);
  project.mutationGeneration = snapshot.mutationGeneration;
}

export function cloneProject(project: Project): Project {
  return structuredClone(project);
}

// Temporary transport/lifecycle adapter while the existing editor service is
// migrated. Configuration rules and persistence belong exclusively to Go.
import type { MotionAssetRecord, MotionProjectMeta, ReferenceRelinkResult } from "./motionWorkspace.js";
import type { MotionPackageMedia, MotionPackageVersionTarget } from "../shared/motionProjectPackage.js";
import { spawn } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import type {
  AppSettings,
  ProviderDataKind,
  Project,
  Command,
  AtomicOperationRecord,
  MediaAsset,
  CueStyle,
  TrendLibrary,
} from "../core/types.js";
import type { ExportQueueRequest, ExportQueueResult } from "../motion/exportQueue.js";
import type { Edl } from "@auto-studio/edl";
import type { AssemblyInput } from "../core/workflow.js";
import type { AssistantExecutor } from "../core/assistant.js";
import { AppError } from "../core/errors.js";
import type { ExecutionTransport } from "../core/operationExecution.js";
import { binaries } from "./media.js";
import { createEdlRenderer } from "./renderEdl.js";
import { toProtocolEdl } from "../core/protocol.js";

export async function startBackend(directory: string) {
  const name =
    "auto-studio-backend" + (process.platform === "win32" ? ".exe" : "");
  const binary = path.resolve(process.env.AUTO_STUDIO_BACKEND_BINARY ||
    path.join(".tools/backend", name));
  if (!existsSync(binary))
    throw new Error("缺少 Go 业务服务，请先运行 npm run backend:build");
  const token = randomBytes(32).toString("hex");
  const child = spawn(binary, [], {
    // The desktop still owns the legacy editing engine. Never inherit the
    // migration-only flag and accidentally open a second writable authority.
    env: {
      ...process.env,
      JINGXU_DATA_DIR: path.resolve(directory),
      AUTO_STUDIO_BACKEND_ADDR: "127.0.0.1:0",
      AUTO_STUDIO_BACKEND_TOKEN: token,
      AUTO_STUDIO_GO_EDITOR: "0",
      AUTO_STUDIO_FFMPEG: binaries.ffmpeg,
      AUTO_STUDIO_FFPROBE: binaries.ffprobe,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Never forward raw child output into the UI or expose the service token.
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  let url: string;
  try {
    url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Go 业务服务启动超时")),
        10000,
      );
      const fail = () => {
        clearTimeout(timer);
        reject(new Error("Go 业务服务未能启动"));
      };
      child.once("error", fail);
      child.once("exit", fail);
      lines.on("line", (line) => {
        try {
          const result: { event?: string; url?: string } = JSON.parse(line);
          if (
            result.event !== "ready" ||
            !result.url?.startsWith("http://127.0.0.1:")
          )
            return;
          clearTimeout(timer);
          child.removeListener("error", fail);
          child.removeListener("exit", fail);
          child.on("error", () => {
            /* Subsequent calls report backend_unavailable. */
          });
          resolve(result.url);
        } catch {
          /* Only a validated readiness line is accepted. */
        }
      });
    });
  } catch (error) {
    child.kill();
    lines.close();
    throw error;
  }
  const stop = () => {
    lines.close();
    child.kill();
  };
  process.once("exit", stop);
  const request = async <T>(
    route: string,
    data?: unknown,
    timeoutMs = 10000,
    signal?: AbortSignal,
  ): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(url + "/api/v1" + route, {
        method: data === undefined ? "GET" : "POST",
        headers: {
          Authorization: "Bearer " + token,
          ...(data === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch {
      signal?.throwIfAborted();
      throw new AppError(
        "backend_unavailable",
        "Go 业务服务不可用，请重启应用后重试",
      );
    }
    const value = await response.json();
    if (!response.ok)
      throw new AppError(
        value.code || "backend",
        value.error || "Go 业务服务请求失败",
        { status: response.status },
      );
    return value as T;
  };
  const productionFile = async (route: string, range?: string) => {
    const response = await fetch(url + "/api/v1/production/tasks/" + route, {
      headers: {
        Authorization: "Bearer " + token,
        ...(range ? { Range: range } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(
        route.includes("/packages/") ? 300000 : 30000,
      ),
    });
    if (!response.ok) {
      if (response.headers.get("content-type")?.includes("application/json")) {
        const error = (await response.json()) as {
          code: string;
          error: string;
        };
        throw new AppError(error.code, error.error);
      }
      throw new AppError("production_file", "生产文件不可读取");
    }
    return response;
  };
  return {
    assistant: {
      openingTitle: (project, options) =>
        request("/editor/opening-title", { project, options }),
      sceneSplit: (project, clipId, signal) =>
        request("/editor/scene-split", { project, clipId }, 125000, signal),
      verifySceneSplit: (project, sourceHashes) =>
        request(
          "/editor/scene-split/verify",
          { project, sourceHashes },
          125000,
        ),
      roughCut: (project, options, signal) =>
        request("/editor/rough-cut", { project, options }, 125000, signal),
      selectRoughCut: (project, review, sourceHashes, signal) =>
        request(
          "/editor/rough-cut/select",
          { project, ...review, sourceHashes },
          30000,
          signal,
        ),
      verifyRoughCut: (project, sourceHashes) =>
        request("/editor/rough-cut/verify", { project, sourceHashes }, 125000),
      saved: (project, taskId) =>
        request(
          "/production/tasks/" + encodeURIComponent(taskId) + "/prepare-editor",
          { projectId: project.id },
        ),
      context: (project, input, transcripts) =>
        request("/editor/assistant/context", { project, input, transcripts }),
      prepare: (project, input, transcripts, reply) =>
        request("/editor/assistant/prepare", {
          project,
          input,
          transcripts,
          reply,
        }),
    } satisfies AssistantExecutor,
    musicFit: (project: Project, clipId: string) =>
      request<{ commands: Command[] }>("/editor/music-fit", {
        project,
        clipId,
      }),
    overlayPrepare: (project: Project, assetId: string, atMs: number) =>
      request<{ commands: Command[] }>("/editor/overlay", {
        project,
        assetId,
        atMs,
      }),
    batchContext: (project: Project) =>
      request<unknown>("/editor/batch/context", { project }),
    batchPrepare: (project: Project, batch: unknown) =>
      request<{ project: Project; operations: AtomicOperationRecord[] }>(
        "/editor/batch/prepare",
        { project, request: batch },
      ),
    productionAudio: (id: string, node: string, range?: string) =>
      productionFile(
        encodeURIComponent(id) + "/audio/" + encodeURIComponent(node),
        range,
      ),
    productionImage: (id: string, node: string, range?: string) =>
      productionFile(
        encodeURIComponent(id) + "/image/" + encodeURIComponent(node),
        range,
      ),
    productionDelivery: (id: string, bundle: string, range?: string) =>
      productionFile(
        encodeURIComponent(id) + "/packages/" + encodeURIComponent(bundle),
        range,
      ),
    configureProduction: (url: string, token: string) =>
      request("/production/runtime", { url, token }),
    loadCredentials: () =>
      request<{
        enabled: boolean;
        available: boolean;
        keys: Record<string, string>;
      }>("/credentials"),
    saveCredential: (id: string, key: string) =>
      request("/credentials/" + encodeURIComponent(id), { key }),
    // Only transport: task validation, scheduling and persistence belong to Go.
    productionCaptions: (project: Project, taskId: string, nodeId: string) =>
      request<{ project: Project; operations: AtomicOperationRecord[] }>(
        "/production/tasks/" + encodeURIComponent(taskId) + "/prepare-captions",
        { projectId: project.id, nodeId },
      ),
    productionAssembly: (
      project: Project,
      input: AssemblyInput & { voiceCopyId?: string; verifyOnly?: boolean; automatic?: boolean },
    ) => {
      const { taskId, ...body } = input;
      return request<{ project: Project; operations: AtomicOperationRecord[] }>(
        "/production/tasks/" + encodeURIComponent(taskId) + "/prepare-assembly",
        { ...body, projectId: project.id },
        125000,
      );
    },
    production: (route: string, data?: unknown, signal?: AbortSignal) =>
      request<unknown>("/production" + route, data, 125000, signal),
    prepareImport: (
      project: Project,
      file: string,
      name: string,
      audioRole = "",
    ) =>
      request<{
        project: Project;
        operations: AtomicOperationRecord[];
        warnings: string[];
      }>(
        "/media/prepare-import",
        { project, path: file, name, audioRole },
        120000,
      ),
    renderOperationFrame: async (
      project: Project,
      atMs: number,
      file: string,
      signal: AbortSignal,
    ) => {
      const { image, ...metadata } = await request<{
        image: string;
        atMs: number;
        width: number;
        height: number;
        empty: boolean;
        captions: string[];
      }>(
        "/render-preview",
        {
          edl: toProtocolEdl(project),
          assets: project.assets,
          atMs,
          mode: "operation",
        },
        30000,
        signal,
      );
      if (!image.startsWith("data:image/jpeg;base64,"))
        throw new AppError("preview_media", "Go 预览服务未返回真实 JPEG 画面");
      signal.throwIfAborted();
      await fs.writeFile(
        file,
        Buffer.from(image.slice(image.indexOf(",") + 1), "base64"),
      );
      signal.throwIfAborted();
      return metadata;
    },
    recovery: {
      history: (project: Project, redo: boolean) =>
        request<Project>("/editor/history", { project, redo }),
      restoreEdl: (project: Project, edl: unknown) =>
        request<Project>("/editor/restore-edl", { project, edl }),
    },
    pythonContext: { permissionUrl: url, permissionToken: token },
    renderPreview: (edl: Edl, assets: MediaAsset[], atMs: number) =>
      request<{ image: string; atMs: number }>(
        "/render-preview",
        { edl, assets, atMs },
        120000,
      ),
    captionStyler: (project: Project, style: CueStyle) =>
      request<{ project: Project; operations: AtomicOperationRecord[] }>(
        "/editor/caption-style",
        { project, style },
      ),
    captions: (
      project: Project,
      assetId: string,
      segments: {
        startMs: number;
        endMs: number;
        text: string;
        language: string;
      }[],
    ) =>
      request<{ project: Project; operations: AtomicOperationRecord[] }>(
        "/editor/captions",
        { project, assetId, segments },
      ),
    settings: () => request<AppSettings>("/settings"),
    trends: (data?: unknown) => request<TrendLibrary>("/trends", data),
    adminTrends: (route: string, data?: unknown) =>
      request<unknown>("/admin/trends" + route, data, 25000),
    saveSettings: (data: unknown) => request<AppSettings>("/settings", data),
    authorize: async (providerId: string, kind: ProviderDataKind) => {
      await request("/permissions/check", { providerId, kind });
    },
    execution: {
      check: async (project, expected, operations) => {
        const payload = { project, expected, operations };
        // Transport preflight for an optional capability. Leave room for the
        // start envelope; a large saved history must not break ordinary preview.
        if (
          Buffer.byteLength(JSON.stringify(payload), "utf8") >
          (2 << 20) - 4096
        )
          return { available: false };
        return request<{ available: boolean }>(
          "/editor/execution/check",
          payload,
        );
      },
      start: (id, project, expected, operations, expiresAt) =>
        request("/editor/execution/start", {
          id,
          project,
          expected,
          operations,
          expiresAt,
        }),
      view: (id, projectId) =>
        request("/editor/execution/view", { id, projectId }),
      control: (id, projectId, version, action) =>
        request("/editor/execution/" + action, { id, projectId, version }),
      result: (id, projectId) =>
        request("/editor/execution/result", { id, projectId }),
      discard: (id, projectId) =>
        request("/editor/execution/discard", { id, projectId }),
    } satisfies ExecutionTransport,
    applyCommands: (project: Project, commands: Command[]) =>
      request<{ project: Project; operations: AtomicOperationRecord[] }>(
        "/editor/apply",
        { project, commands },
      ),
    inspectMedia: (projectId: string, file: string, name: string) =>
      request<{ asset: MediaAsset; warnings: string[] }>(
        "/media/inspect",
        { projectId, path: file, name },
        120000,
      ),
    assistantCommand: binary,
    configureMotionAssistant: (url: string, token: string) =>
      request<{ file: string }>("/motion/assistant/endpoint", { url, token }),
    motion: {
      editAssistantConfig: (projectId: string, action: string, name?: string) =>
        request<{ grant: { id: string; name: string } | null; backupName?: string }>(
          "/motion/assistant/config", { projectId, action, name },
        ),
      authorizeAssistant: (projectId: string, grantId: string) =>
        request<{ id: string; name: string }>("/motion/assistant/check", { projectId, grantId }),
      prepareIntro: (timeline: unknown, durationSec: number) =>
        request<{ timeline: unknown; clipId: string; durationSec: number }>("/motion/intro/prepare", { timeline, durationSec }),
      freezeClip: (timeline: unknown, clipId: string, timeSec: number) =>
        request<{ timeline: unknown }>("/motion/freeze", { timeline, clipId, timeSec }, 65000),
      changeClipSpeed: (timeline: unknown, clipId: string, rate: number) =>
        request<{ timeline: unknown }>("/motion/clip-speed", { timeline, clipId, rate }, 175000),
      restoreCopiedAsset: (id: string, source: string) =>
        request<{ ok: true; asset: MotionAssetRecord }>("/motion/assets/restore", { id, source }, 175000),
      relinkReferences: (input: { id?: string; ids?: string[]; source: string }, signal?: AbortSignal) =>
        request<ReferenceRelinkResult>("/motion/assets/relink", input, 175000, signal),
      exportProjectPackage: (input: {
        id: string; projectId: string; tag: string; builtins: Record<string, string>; versions: MotionPackageVersionTarget[];
      }) =>
        request<{ title: string }>("/motion/packages/export", input, 175000),
      previewProjectPackage: (id: string, signal: AbortSignal) =>
        request<{ media: MotionPackageMedia[]; timeline: unknown; digest: string; versions: unknown[] }>(
          "/motion/packages/preview", { id }, 175000, signal,
        ),
      importProjectPackage: (id: string, digest: string) =>
        request<{ project: MotionProjectMeta; index: { activeProjectId: string; projects: MotionProjectMeta[] } }>(
          "/motion/packages/import", { id, digest }, 175000,
        ),
      listProjects: () => request<{ activeProjectId: string; projects: unknown[] }>("/motion/projects"),
      syncProjectTimeline: (projectId: string, timeline: unknown) =>
        request<{ ok: boolean; project: unknown }>(
          `/motion/projects/${encodeURIComponent(projectId)}/timeline`,
          { timeline },
        ),
      detectBeats: (sourceKey: string) =>
        request<import("./motionWorkspace.js").BeatAnalysisResult>("/motion/beats", { sourceKey }, 35000),
      coverFrames: (input: import("../motion/coverFrames.js").CoverFrameRequest, signal?: AbortSignal) =>
        request<import("../motion/coverFrames.js").CoverFrameResult>("/motion/cover-frames", input, 70000, signal),
      prepareTalkingHeadSource: (assetId: string, timeline: import("../motion/schema.js").MotionTimeline) =>
        request<{ timeline: unknown }>("/motion/talking-head/source", { assetId, timeline }),
      preparePhotoStory: (input: { photoIds: string[]; musicKey: string; fps: number }) =>
        request<import("../shared/photoStory.js").PhotoStoryTiming>("/motion/photo-story/prepare", input, 65000),
      prepareBeatCuts: (input: import("./motionWorkspace.js").MotionBeatInput) =>
        request<import("./motionWorkspace.js").MotionBeatPlan>("/motion/beats/prepare", input, 65000),
      verifyBeatSources: (sourceHashes: Record<string, string>) =>
        request<{ ok: true }>("/motion/beats/verify", { sourceHashes }, 50000),
      resolveWordAnchors: (input: import("./motionWorkspace.js").MotionAnchorInput) =>
        request<import("./motionWorkspace.js").MotionAnchorResolution[]>("/motion/word-anchors", input),
      prepareHighlights: (input: import("../shared/semanticHighlights.js").HighlightInput) =>
        request<import("../shared/semanticHighlights.js").HighlightContext>("/motion/highlights/prepare", input, 105000),
      prepareVisualHighlights: (input: import("../shared/semanticHighlights.js").HighlightInput) =>
        request<import("../shared/semanticHighlights.js").VisualHighlightContext>("/motion/highlights/visual", input, 110000),
      selectHighlights: (
        candidates: import("../shared/semanticHighlights.js").HighlightCandidate[],
        reply: string,
        targetSec: number,
        keepOrder = false,
      ) => request<{ selected: import("../shared/semanticHighlights.js").HighlightSelection[] }>(
        "/motion/highlights/select", { candidates, reply, targetSec, keepOrder },
      ),
      verifyHighlightSources: (sourceHashes: Record<string, string>) =>
        request<{ ok: true }>("/motion/highlights/verify", { sourceHashes }, 105000),
      prepareDucking: (voices: import("../motion/audioDucking.js").DuckingVoice[], signal?: AbortSignal) =>
        request<import("../motion/audioDucking.js").DuckingPlan>("/motion/audio/ducking", { voices }, 105000, signal),
      prepareClipGainFilters: (clips: Array<{ sourceStart: number; gainPoints: import("../motion/clipGain.js").ClipGainPoints }>, signal?: AbortSignal) =>
        request<{ filters: string[] }>("/motion/audio/clip-gain-filters", { clips }, 5000, signal),
      prepareMixFilter: (ranges: import("../motion/mixGain.js").MixGainRange[], signal?: AbortSignal) =>
        request<{ filter: string }>("/motion/audio/mix-filter", { ranges }, 5000, signal),
      measureTrackPeaks: (tracks: import("./motionWorkspace.js").MotionTrackPeakInput[]) =>
        request<Record<string, import("./motionWorkspace.js").MotionTrackPeak>>("/motion/audio/track-peaks", { tracks }, 50000),
      measureAudioBalance: (tracks: import("./motionWorkspace.js").MotionAudioBalanceInput[], builtins: Record<string, string>) =>
        request<unknown>("/motion/audio/balance", { tracks, builtins }, 130000),
      masterExport: (path: string, targetLufs: number, signal: AbortSignal) =>
        request<{ ok: true }>("/motion/master-export", { path, targetLufs }, 145000, signal),
      inspectNarration: (file: string, signal: AbortSignal) =>
        request<{ durationMs: number }>("/motion/check-narration", { file }, 25000, signal),
      renderBrowserExport: (input: {
        snapshot: import("../motion/schema.js").MotionTimeline;
        uiDir: string;
        outputDir: string;
        width: number;
        height: number;
        fps: number;
        duration: number;
        targetLufs: number;
        media: Record<string, string>;
        audio: Awaited<ReturnType<import("./motionWorkspace.js").MotionWorkspaceService["prepareBrowserExportMedia"]>>["audio"];
        mixRanges?: import("../motion/schema.js").MotionTimeline["mixGainRanges"];
        ducking?: string;
      }, signal: AbortSignal) =>
        request<import("../motion/desktopBridge.js").RenderQualityReport>("/motion/browser-export", input, 172000, signal),
      inspectExport: (path: string, spec: import("../motion/desktopBridge.js").RenderQualitySpec, signal?: AbortSignal) =>
        request<import("../motion/desktopBridge.js").RenderQualityReport>("/motion/export-quality", { path, spec }, 145000, signal),
      measurePauses: (payload: import("./motionWorkspace.js").MotionPauseRequest) =>
        request<import("./motionWorkspace.js").MotionPauseResult>("/motion/pauses", payload, 120000),
      verifyPauseSources: (sourceHashes: Record<string, string>) =>
        request<{ ok: true }>("/motion/pauses/verify", { sourceHashes }, 120000),
      validateMep: (payload: {
        baseRevision: number;
        currentRevision: number;
        lockedTracks?: Record<string, boolean>;
        ops: Array<{ op: string; track?: string }>;
      }) =>
        request<{ ok: boolean; conflict?: boolean; error?: string }>(
          "/motion/mep/validate",
          payload,
        ),
      changeExportQueue: (input: ExportQueueRequest) => request<ExportQueueResult>("/motion/export-queue", input, 60000),
      recordProvenance: (entry: Omit<import("./motionWorkspace.js").ProvenanceLogEntry, "id" | "timestamp">) =>
        request<{ ok: boolean; entry: import("./motionWorkspace.js").ProvenanceLogEntry }>("/motion/provenance", entry),
    },
    renderEdl: createEdlRenderer(request),
    stop: () => {
      process.removeListener("exit", stop);
      stop();
    },
  };
}

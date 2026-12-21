import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { Transform } from "node:stream";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { startBackend } from "./backend.js";
import { Store } from "./store.js";
import { ModelGateway, type Cipher } from "./ai.js";
import { Engine } from "./engine.js";
import { OperationService, PREVIEW_ACTIONS } from "./operations.js";
import { appliedArticleSource, articleSource } from "../core/workflow.js";
import { toEdl } from "../core/edl.js";
import { toProtocolEdl } from "../core/protocol.js";
import { serializeEdl } from "@auto-studio/edl";
import { waveform } from "./media.js";
import { timelineDurationMs } from "../core/subtitles.js";
import { nid } from "../core/ids.js";
import { toSrt } from "../core/subtitles.js";
import { AppError } from "../core/errors.js";
import { MotionWorkspaceService } from "./motionWorkspace.js";
import { assistantCallInput, assistantConfigInput, assistantTools } from "./motionAssistant.js";
import { prepareMotionExport } from "../motion/exportSettings.js";
import type { Project } from "../core/types.js";
import { VersionTargetSchema } from "../motion/versions.js";
import { AspectFitModeSchema } from "../motion/schema.js";
import {
  analyzeStyleTemplate,
  deleteStyleTemplate,
  listStyleTemplates,
  saveStyleTemplate,
} from "./styleTemplates.js";

export const MAX_STYLE_TEMPLATE_UPLOAD_BYTES = 128 * 1024 * 1024;

function limitedUpload(maxBytes: number) {
  let size = 0;
  return new Transform({
    transform(chunk, _encoding, callback) {
      size += Buffer.byteLength(chunk);
      if (size > maxBytes) {
        callback(new AppError("size", "参考视频上传超过 128MB"));
        return;
      }
      callback(null, chunk);
    },
  });
}

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
async function* responseChunks(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
async function jsonBody(
  req: IncomingMessage,
  limit = 2 * 1024 * 1024,
): Promise<any> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new AppError("size", "请求内容过大");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}
const text = z.string().max(30000);
const number = z.number().finite();
const profile = z.object({
  name: z.string().min(1).max(100),
  mode: z.enum(["edit", "generate"]),
  aspect: z.enum(["9:16", "16:9", "1:1"]),
});

export async function startServer(
  options: {
    port?: number;
    directory?: string;
    cipher?: Cipher;
    uiDir?: string;
    localMotionAssistant?: boolean;
  } = {},
) {
  const directory =
    options.directory ||
    process.env.JINGXU_DATA_DIR ||
    path.join(process.cwd(), "workspace-data");
  const store = new Store(directory);
  await store.init();
  const backend = await startBackend(directory);
  store.settings = await backend.settings();
  const ai = new ModelGateway(store, options.cipher, backend);
  await ai.init();
  const engine = new Engine(
    store,
    ai,
    backend.renderEdl,
    backend.applyCommands,
    backend.prepareImport,
    backend.captions,
    backend.captionStyler,
    backend.recovery,
    backend.productionCaptions,
    backend.productionAssembly,
    backend.assistant,
    backend.batchPrepare,
    backend.overlayPrepare,
    backend.musicFit,
  );
  const operations = new OperationService(
    store,
    engine,
    undefined,
    backend.renderOperationFrame,
    backend.execution,
  );
  const token = randomBytes(32).toString("hex");
  const productionToken = randomBytes(32).toString("hex");
  const assistantToken = randomBytes(32).toString("hex");
  let assistantEndpointFile: string | undefined;
  const uiDir =
    options.uiDir ||
    (fs.existsSync(path.join(root, "ui"))
      ? path.join(root, "ui")
      : path.join(root, "dist", "ui"));
  const motionWorkspace = new MotionWorkspaceService(
    store.directory,
    undefined,
    {
      aiGateway: ai,
      goBackend: backend.motion,
      allowLocalImports: options.localMotionAssistant === true,
    },
  );
  const browserExports = new Map<string, { directory: string; expires: ReturnType<typeof setTimeout> }>();
  let renderingBrowserExport = false;
  const removeBrowserExport = async (id: string) => {
    const entry = browserExports.get(id);
    if (!entry) return;
    clearTimeout(entry.expires);
    browserExports.delete(id);
    await fsp.rm(entry.directory, { recursive: true, force: true });
  };
  const exportPlayback = new Map<string, { file: string; size: number; ino: number; mtimeMs: number }>();
  const registerMotionExportPlayback = async (file: string) => {
    if (!options.localMotionAssistant || path.extname(file) !== ".mp4") return;
    const stat = await fsp.lstat(file).catch(() => undefined);
    if (!stat?.isFile() || stat.size === 0) return;
    if (exportPlayback.size >= 64) {
      const oldest = exportPlayback.keys().next();
      if (!oldest.done) exportPlayback.delete(oldest.value);
    }
    const id = randomBytes(24).toString("hex");
    exportPlayback.set(id, { file, size: stat.size, ino: stat.ino, mtimeMs: stat.mtimeMs });
    return "/__motion/exports/play/" + id;
  };
  const mutations = new Set<string>();
  const apiJson = (res: ServerResponse, data: unknown, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  const applyArticle = async (
    p: Project,
    taskId: string,
    body: unknown,
    signal?: AbortSignal,
  ) => {
    const previous = appliedArticleSource(p, taskId);
    if (previous) return { project: p, article: previous };
    if (await operations.pendingOperation(p))
      throw new AppError("preview_busy", "工程中还有未保存的操作，请先处理该操作");
    signal?.throwIfAborted();
    const prepared = await operations.prepare(p, "production-assembly", body, undefined, !!signal);
    try {
      const article = articleSource(prepared.operations, taskId, prepared.id);
      if (!article) throw new AppError("workflow_input", "请使用完成的文章生产任务");
      const project = await operations.confirm(p, prepared.id, signal);
      return { project, article };
    } catch (error) {
      await operations.discard(p.id, prepared.id);
      throw error;
    }
  };
  const articleStageInput = z.object({
    taskId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
    projectId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
    revision: z.number().int().positive(),
    projectSha256: z.string().regex(/^[a-f0-9]{64}$/),
    operationId: z.string().regex(/^[a-zA-Z0-9_-]{0,128}$/),
  }).strict();
  const articleStage = async (
    stage: "article_assembly" | "article_export",
    input: z.infer<typeof articleStageInput>,
    signal: AbortSignal,
  ) => {
    const { projectId, taskId, operationId, revision, projectSha256 } = input;
    let jobId: string;
    signal.throwIfAborted();
    if (mutations.has(projectId))
      throw new AppError("busy", "工程正在处理另一项操作");
    mutations.add(projectId);
    try {
      const project = store.get(projectId);
      if (stage === "article_assembly") {
        const { article } = await applyArticle(project, taskId, {
          taskId, nodeId: "transcript", revision, projectSha256, useImageOrder: true,
        }, signal);
        return { operationId: article.operationId };
      }
      if (!operationId)
        throw new AppError("workflow_stale", "已保存的文章时间线已变化");
      const article = { taskId, operationId };
      await engine.export(project, "burn-in", article);
      const job = project.jobs.slice().reverse().find((record) =>
        record.articleExport?.taskId === taskId && record.articleExport.operationId === operationId);
      if (!job) throw new AppError("renderer", "未找到本次成片的导出任务");
      jobId = job.id;
    } finally {
      mutations.delete(projectId);
    }
    try {
      for (;;) {
        signal.throwIfAborted();
        const project = await store.readAfterSaves(projectId);
        const job = project.jobs.find((record) => record.id === jobId);
        if (!job) throw new AppError("renderer", "导出任务记录已丢失");
        if (job.state === "completed") {
          const file = project.deliverables.find((item) => item.path === job.outputPath);
          if (!file || project.saveState === "save_failed")
            throw new AppError("renderer", "导出文件或检查报告尚未保存");
          return { operationId, jobId, deliverableId: file.id };
        }
        if (job.state === "failed" || job.state === "cancelled")
          throw new AppError("renderer", job.error || "文章导出已停止");
        await delay(300, undefined, { signal });
      }
    } finally {
      const project = store.get(projectId);
      if (signal.aborted && project.jobs.some((job) => job.id === jobId && job.state === "running"))
        engine.cancelExport(project);
    }
  };
  const server = http.createServer(async (req, res) => {
    const localPort = (server.address() as { port: number }).port;
    const allowedHosts = new Set([
      "localhost:" + localPort,
      "127.0.0.1:" + localPort,
      "localhost:5173",
      "127.0.0.1:5173",
    ]);
    let mutationId: string | undefined;
    try {
      if (!allowedHosts.has(req.headers.host || ""))
        throw new AppError("host", "无效的本地请求");
      const url = new URL(req.url || "/", "http://127.0.0.1:" + localPort);
      if (url.pathname === "/internal/motion-assistant") {
        if (!assistantEndpointFile || req.method !== "POST" || req.headers.origin ||
            req.headers["sec-fetch-site"] || req.headers.authorization !== "Bearer " + assistantToken) {
          throw new AppError("auth", "需要 ClipForge 本机助手连接");
        }
        const input = assistantCallInput.parse(await jsonBody(req, 1024 * 1024));
        if (input.action === "tools") return apiJson(res, assistantTools);
        return apiJson(res, await motionWorkspace.callMotionAssistant(
          input.projectId, input.grantId, input.action, input.arguments,
        ));
      }
      if (url.pathname === "/internal/production-tool") {
        if (
          req.method !== "POST" ||
          req.headers.origin ||
          req.headers.authorization !== "Bearer " + productionToken
        )
          throw new AppError("auth", "需要独立 Agent 服务会话");
        const body = z
          .object({
            providerId: z.string(),
            toolId: z.string(),
            input: z.record(z.string(), z.unknown()),
          })
          .strict()
          .parse(await jsonBody(req));
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        if (body.toolId === "article_assembly" || body.toolId === "article_export") {
          if (body.providerId !== "local-article")
            throw new AppError("workflow_input", "文章成片只能由本机任务执行");
          const result = await articleStage(body.toolId, articleStageInput.parse(body.input), controller.signal);
          if (!controller.signal.aborted) apiJson(res, result);
          return;
        }
        const result = await ai.production(
          body.providerId,
          body.toolId,
          body.input,
          controller.signal,
        );
        for (const header of [
          "content-type",
          "content-length",
          "x-auto-studio-model",
          "x-auto-studio-provider",
          "x-auto-studio-usage",
        ]) {
          const value = result.headers.get(header);
          if (value) res.setHeader(header, value);
        }
        if (result.body) await pipeline(responseChunks(result.body), res);
        else res.end();
        return;
      }
      const versioned = url.pathname.startsWith("/api/v1/");
      if (versioned)
        url.pathname = url.pathname.replace(/^\/api\/v1\//, "/api/");
      if (url.pathname.startsWith("/api")) {
        const origin = req.headers.origin;
        if (origin && !allowedHosts.has(new URL(origin).host))
          throw new AppError("origin", "拒绝跨站请求");
        if (req.headers["sec-fetch-site"] === "cross-site")
          throw new AppError("origin", "拒绝跨站请求");
        if (url.pathname === "/api/session") {
          if (req.headers["x-jingxu-client"] !== "desktop-v1")
            throw new AppError("client", "需要应用客户端");
          res.setHeader(
            "Set-Cookie",
            "jingxu=" + token + "; HttpOnly; SameSite=Strict; Path=/",
          );
          return apiJson(res, { token, encryptedStorage: ai.encryptedStorage });
        }
        const authenticated = req.headers.authorization === "Bearer " + token;
        if (!authenticated) {
          // Media elements use the same strict cookie issued to the application session.
          const cookie = req.headers.cookie
            ?.split("; ")
            .find((x) => x.startsWith("jingxu="))
            ?.slice(7);
          const mediaRequest =
            req.method === "GET" &&
            (/\/(media|thumbnail|waveform|download|srt|project-file|edl|operation-frame)$/.test(
              url.pathname,
            ) ||
              /^\/api\/production\/tasks\/[a-zA-Z0-9_-]+\/packages\/bundle_[a-f0-9]{32}$/.test(
                url.pathname,
              ));
          if (!mediaRequest || cookie !== token)
            throw new AppError("auth", "本地会话已失效，请刷新页面");
        }
        if (url.pathname === "/api/templates" && req.method === "GET") {
          return apiJson(res, await listStyleTemplates(directory));
        }
        const templateDelete = url.pathname.match(/^\/api\/templates\/([a-zA-Z0-9_-]+)$/);
        if (templateDelete && req.method === "DELETE") {
          const deleted = await deleteStyleTemplate(directory, templateDelete[1]);
          if (!deleted) throw new AppError("not_found", "找不到这个参考模版");
          return apiJson(res, { deleted: true });
        }
        if (url.pathname === "/api/templates/analyze" && req.method === "POST") {
          let temporary: string | undefined;
          let sourceName = url.searchParams.get("name") || "参考视频";
          try {
            const contentType = req.headers["content-type"] || "";
            if (contentType.includes("application/json")) {
              const body = z.object({ projectId: z.string().min(1), assetId: z.string().min(1) }).strict().parse(await jsonBody(req, 32 * 1024));
              const project = store.get(body.projectId);
              const asset = project.assets.find((item) => item.id === body.assetId);
              if (!asset || asset.kind !== "video" || asset.status !== "ready") throw new AppError("template_media_invalid", "找不到可用的视频素材");
              let projectDirectory: string;
              let resolved: string;
              try {
                projectDirectory = await fsp.realpath(project.directory);
                resolved = await fsp.realpath(asset.path);
              } catch {
                throw new AppError("template_media_invalid", "找不到可用的视频素材");
              }
              if (!resolved.startsWith(projectDirectory + path.sep)) throw new AppError("media_path", "素材路径越出工程范围");
              temporary = resolved;
              sourceName = asset.name;
            } else {
              const contentLength = Number(req.headers["content-length"] || 0);
              if (Number.isFinite(contentLength) && contentLength > MAX_STYLE_TEMPLATE_UPLOAD_BYTES)
                throw new AppError("size", "参考视频上传超过 128MB");
              const inputDir = path.join(directory, "template-inputs");
              await fsp.mkdir(inputDir, { recursive: true });
              const extension = path.extname(sourceName || ".mp4").toLowerCase();
              const safeExtension = /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ".mp4";
              temporary = path.join(inputDir, nid("reference") + safeExtension);
              await pipeline(req, limitedUpload(MAX_STYLE_TEMPLATE_UPLOAD_BYTES), fs.createWriteStream(temporary));
            }
            const template = await analyzeStyleTemplate(temporary, sourceName);
            return apiJson(res, await saveStyleTemplate(directory, template));
          } finally {
            if (temporary && temporary.startsWith(path.join(directory, "template-inputs") + path.sep)) await fsp.rm(temporary, { force: true });
          }
        }
        if (url.pathname === "/api/motion-narration" && req.method === "POST") {
          const abort = new AbortController();
          res.once("close", () => abort.abort());
          const input = await jsonBody(req, 2 * 1024 * 1024);
          return apiJson(res, await motionWorkspace.prepareHighlightNarration(input, abort.signal));
        }
        if (url.pathname === "/api/motion-exports" && req.method === "POST") {
          if (renderingBrowserExport) return apiJson(res, { error: "已有一个网页视频正在导出。" }, 409);
          const body = z.object({
            target: VersionTargetSchema,
            aspect: z.enum(["original", "9:16", "16:9", "1:1", "4:5"]),
            fit: AspectFitModeSchema.optional(),
            includeAudio: z.boolean(),
            burnInSubtitles: z.boolean(),
          }).strict().parse(await jsonBody(req, 8192));
          if (renderingBrowserExport) return apiJson(res, { error: "已有一个网页视频正在导出。" }, 409);
          renderingBrowserExport = true;
          const abort = new AbortController();
          res.once("close", () => abort.abort());
          let temporary: string | undefined;
          try {
            const saved = await motionWorkspace.readVisualRenderTimeline(body.target, "visual", true);
            if (saved.durationSec > 60) throw new AppError("render_limit", "网页支持 60 秒内的成片。请缩短时间线，或使用桌面版导出。");
            const fps = Math.min(30, saved.fps);
            const settings = prepareMotionExport(saved, { ...body, fps, resolution: "720p" });
            const { timeline } = settings;
            const scale = Math.min(1, 1280 / Math.max(settings.width, settings.height));
            const width = Math.max(2, 2 * Math.floor(settings.width * scale / 2));
            const height = Math.max(2, 2 * Math.floor(settings.height * scale / 2));
            const assets = await motionWorkspace.prepareBrowserExportMedia(timeline, settings.includeAudio);
            const ducking = settings.includeAudio
              ? await motionWorkspace.prepareTimelineDucking(timeline, abort.signal)
              : undefined;
            abort.signal.throwIfAborted();
            temporary = await fsp.mkdtemp(path.join(tmpdir(), "clipforge-mp4-"));
            const quality = await backend.motion.renderBrowserExport({
              ...assets, snapshot: timeline, uiDir: path.resolve(uiDir), outputDir: temporary, width, height,
              fps, duration: timeline.durationSec, mixRanges: timeline.mixGainRanges, ducking: ducking?.filter,
              targetLufs: -16,
            }, abort.signal);
            abort.signal.throwIfAborted();
            if (browserExports.size >= 8) {
              const oldest = browserExports.keys().next().value;
              if (oldest) await removeBrowserExport(oldest);
            }
            const id = randomBytes(24).toString("hex");
            const expires = setTimeout(() => void removeBrowserExport(id).catch(console.error), 10 * 60 * 1000);
            expires.unref();
            browserExports.set(id, { directory: temporary, expires });
            temporary = undefined;
            res.setHeader("Cache-Control", "no-store");
            return apiJson(res, { download: "/api/motion-exports/" + id + "/download", quality });
          } finally {
            renderingBrowserExport = false;
            if (temporary) await fsp.rm(temporary, { recursive: true, force: true });
          }
        }
        const browserDownload = req.method === "GET" && url.pathname.match(/^\/api\/motion-exports\/([a-f0-9]{48})\/download$/);
        if (browserDownload) {
          const entry = browserExports.get(browserDownload[1]);
          const file = entry && path.join(entry.directory, "video.mp4");
          const opened = file && await fsp.open(file, "r").catch(() => undefined);
          if (!file || !opened) return apiJson(res, { error: "下载链接已失效，请重新导出。" }, 404);
          try {
            res.setHeader("Cache-Control", "private, no-store");
            return await sendFile(req, res, file, true, opened);
          } finally {
            await opened.close();
          }
        }
        if (url.pathname === "/api/motion-assistant") {
          if (!assistantEndpointFile)
            return apiJson(res, { error: "请在 ClipForge 桌面应用中连接外部助手。" }, 404);
          if (req.method === "GET") {
            const projectId = url.searchParams.get("projectId") || "";
            return apiJson(res, await motionWorkspace.motionAssistantConfig(
              projectId, "view", undefined, backend.assistantCommand, assistantEndpointFile,
            ));
          }
          if (req.method === "POST") {
            const input = assistantConfigInput.parse(await jsonBody(req, 4096));
            return apiJson(res, await motionWorkspace.motionAssistantConfig(
              input.projectId, input.action, input.name, backend.assistantCommand, assistantEndpointFile,
            ));
          }
          return apiJson(res, { error: "外部助手操作无效" }, 405);
        }
        if (url.pathname === "/api/bootstrap") {
          res.setHeader(
            "Set-Cookie",
            "jingxu=" + token + "; HttpOnly; SameSite=Strict; Path=/",
          );
          return apiJson(res, {
            projects: [...store.projects.values()].map((p) => ({
              id: p.id,
              name: p.name,
              mode: p.mode,
              aspect: p.aspect,
              updatedAt: p.updatedAt,
              assetCount: p.assets.length,
              durationMs: timelineDurationMs(p.clips),
              thumbnailAssetId: p.assets.find((a) => a.kind !== "audio")?.id,
            })),
            settings: store.settings,
            hasKeys: Object.fromEntries(
              store.settings.providers.map((p) => [p.id, ai.hasKey(p.id)]),
            ),
            encryptedStorage: ai.encryptedStorage,
            aiSpeechTask: ai.speechTaskStatus(),
            aiTextTasks: Object.fromEntries(
              (["plan", "script", "translate"] as const).map((task) => [
                task,
                ai.textTaskStatus(task),
              ]),
            ),
          });
        }
        if (url.pathname === "/api/settings" && req.method === "POST") {
          // Migration bridge only: Go owns validation, permission merging,
          // serialization and persistence. Never write settings here.
          store.settings = await backend.saveSettings(await jsonBody(req));
          return apiJson(res, store.settings);
        }
        const audioRoute = url.pathname.match(
          /^\/api\/production\/tasks\/([a-zA-Z0-9_-]+)\/audio\/([a-zA-Z0-9_-]+)$/,
        );
        const deliveryRoute = url.pathname.match(
          /^\/api\/production\/tasks\/([a-zA-Z0-9_-]+)\/packages\/(bundle_[a-f0-9]{32})$/,
        );
        const imageRoute = url.pathname.match(
          /^\/api\/production\/tasks\/([a-zA-Z0-9_-]+)\/image\/([a-zA-Z0-9_-]+)$/,
        );
        if (
          (audioRoute || deliveryRoute || imageRoute) &&
          req.method === "GET"
        ) {
          const result = audioRoute
            ? await backend.productionAudio(
                audioRoute[1],
                audioRoute[2],
                req.headers.range,
              )
            : imageRoute
              ? await backend.productionImage(
                  imageRoute[1],
                  imageRoute[2],
                  req.headers.range,
                )
              : await backend.productionDelivery(
                  deliveryRoute![1],
                  deliveryRoute![2],
                  req.headers.range,
                );
          res.statusCode = result.status;
          for (const header of [
            "content-type",
            "content-length",
            "content-range",
            "accept-ranges",
            "content-disposition",
          ]) {
            const value = result.headers.get(header);
            if (value) res.setHeader(header, value);
          }
          if (result.body) await pipeline(responseChunks(result.body), res);
          else res.end();
          return;
        }
        const productionRoute = url.pathname.match(
          /^\/api\/production(\/(?:tools|agents|templates|editor-planning|editor-conversation|tasks(?:\/[a-zA-Z0-9_-]+(?:\/(?:control|narration|transcription|assembly|paragraphs|packages(?:\/bundle_[a-f0-9]{32}\/publications)?))?)?))?$/,
        );
        if (productionRoute && ["GET", "POST"].includes(req.method || "")) {
          const suffix = productionRoute[1] || "";
          const body = req.method === "POST" ? await jsonBody(req) : undefined;
          if (
            (suffix === "/editor-planning" ||
              suffix === "/editor-conversation" ||
              suffix === "/agents") &&
            body
          ) {
            const p = store.get(z.string().parse(body.projectId));
            await store.flush(p.id);
          }
          const productionQuery = new URLSearchParams();
          if (
            req.method === "GET" &&
            (!suffix || suffix.endsWith("/assembly"))
          ) {
            if (url.searchParams.has("projectId"))
              productionQuery.set(
                "projectId",
                url.searchParams.get("projectId")!,
              );
            if (suffix.endsWith("/assembly") && url.searchParams.has("nodeId"))
              productionQuery.set("nodeId", url.searchParams.get("nodeId")!);
          }
          const controller =
            suffix.endsWith("/packages") && req.method === "POST"
              ? new AbortController()
              : undefined;
          if (controller) res.once("close", () => controller.abort());
          return apiJson(
            res,
            await backend.production(
              suffix + (productionQuery.size ? "?" + productionQuery : ""),
              body,
              controller?.signal,
            ),
          );
        }
        const providerRoute = url.pathname.match(
          /^\/api\/providers\/([a-z0-9_-]+)\/(key|models|test)$/,
        );
        if (providerRoute) {
          const [, id, action] = providerRoute;
          if (action === "key" && req.method === "POST") {
            const body = z
              .object({ key: z.string().max(4000) })
              .parse(await jsonBody(req));
            await ai.setKey(id, body.key);
            return apiJson(res, { hasKey: ai.hasKey(id) });
          }
          if (action === "models")
            return apiJson(res, { models: await ai.models(id) });
          if (action === "test" && req.method === "POST") {
            await ai.models(id);
            return apiJson(res, {
              message: "模型列表请求成功；未验证聊天或视频生成能力。",
            });
          }
        }
        if (url.pathname === "/api/projects" && req.method === "POST") {
          const body = profile.parse(await jsonBody(req));
          return apiJson(
            res,
            await store.create(body.name, body.mode, body.aspect),
          );
        }
        const adminTrends = url.pathname.match(
          /^\/api\/admin\/trends(\/(?:sources(?:\/[a-z0-9_-]+\/collect)?|items(?:\/[a-zA-Z0-9_-]+\/flags)?))?$/,
        );
        if (adminTrends && ["GET", "POST"].includes(req.method || "")) {
          return apiJson(
            res,
            await backend.adminTrends(
              adminTrends[1] || "",
              req.method === "POST" ? await jsonBody(req) : undefined,
            ),
          );
        }
        if (
          url.pathname === "/api/trends" &&
          ["GET", "POST"].includes(req.method || "")
        ) {
          store.trends = await backend.trends(
            req.method === "POST" ? await jsonBody(req) : undefined,
          );
          return apiJson(res, store.trends);
        }
        const route = url.pathname.match(
          /^\/api\/projects\/([^/]+)(?:\/([^/]+))?$/,
        );
        if (!route) throw new AppError("not_found", "接口不存在");
        let p = store.get(route[1]);
        const action = route[2];
        if (action === "cite") store.trends = await backend.trends();
        if (action === "saved-ai-edit") {
          await store.flush(p.id);
          p = store.get(p.id);
        }
        if (!action && req.method === "GET") {
          // Go workflows read the saved project; do not expose a terminal job
          // state while its existing Store save is still in flight.
          return apiJson(res, await store.readAfterSaves(p.id));
        }
        if (action === "batch-context" && req.method === "GET")
          return apiJson(res, await backend.batchContext(p));
        if (action === "pending-operation" && req.method === "GET") {
          await store.flush(p.id);
          return apiJson(
            res,
            await operations.pendingOperation(store.get(p.id)),
          );
        }
        if (action === "operation-execution" && req.method === "GET")
          return apiJson(
            res,
            await operations.executionView(
              p,
              z.string().min(1).parse(url.searchParams.get("previewId")),
            ),
          );
        if (action === "preview-frames" && req.method === "POST") {
          const b = z
            .object({ previewId: z.string() })
            .strict()
            .parse(await jsonBody(req));
          return apiJson(res, await operations.previewFrames(p, b.previewId));
        }
        if (action === "operation-frame" && req.method === "GET") {
          const side = z
            .enum(["before", "after"])
            .parse(url.searchParams.get("side"));
          const file = operations.frameFile(
            p,
            z.string().min(1).parse(url.searchParams.get("previewId")),
            side,
          );
          return await sendFile(req, res, file, false);
        }
        if (
          ["media", "thumbnail", "waveform", "download"].includes(action) &&
          req.method === "GET"
        ) {
          let file: string | undefined;
          if (action === "media")
            file = p.assets.find(
              (a) => a.id === url.searchParams.get("id"),
            )?.path;
          else if (action === "thumbnail") {
            const asset = p.assets.find(
              (a) => a.id === url.searchParams.get("id"),
            );
            if (asset)
              file = path.join(p.directory, "thumbnails", asset.id + ".jpg");
          } else if (action === "waveform") {
            const a = p.assets.find((a) => a.id === url.searchParams.get("id"));
            if (a) file = await waveform(a, p.directory);
          } else
            file = p.deliverables.find(
              (d) => d.id === url.searchParams.get("id"),
            )?.path;
          if (!file) throw new AppError("not_found", "文件不存在");
          return await sendFile(req, res, file, action === "download");
        }
        if (action === "srt") {
          res.writeHead(200, {
            "Content-Type": "application/x-subrip; charset=utf-8",
            "Content-Disposition": "attachment; filename=subtitles.srt",
          });
          res.end(toSrt(p, url.searchParams.get("language") || undefined));
          return;
        }
        if (action === "edl" && req.method === "GET") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Disposition": "attachment; filename=timeline.edl.json",
          });
          res.end(
            versioned || url.searchParams.get("version") === "2"
              ? serializeEdl(toProtocolEdl(p))
              : JSON.stringify(toEdl(p), null, 2),
          );
          return;
        }
        if (action === "project-file") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Disposition": "attachment; filename=project.clipforge.json",
          });
          res.end(JSON.stringify(p, null, 2));
          return;
        }
        if (action === "export-preview" && req.method === "POST") {
          const b = z
            .object({
              atMs: z.number().min(0),
              subtitleMode: z.enum(["sidecar", "burn-in"]).default("sidecar"),
            })
            .strict()
            .parse(await jsonBody(req));
          const edl = toProtocolEdl(p);
          edl.render.subtitleMode = b.subtitleMode;
          return apiJson(
            res,
            await backend.renderPreview(edl, p.assets, b.atMs),
          );
        }
        if (req.method !== "POST")
          throw new AppError("method", "请求方式不支持");
        if (["pause", "cancel-export"].includes(action)) {
          if (action === "pause") await engine.pause(p);
          else engine.cancelExport(p);
          return apiJson(res, p);
        }
        if (mutations.has(p.id))
          throw new AppError("busy", "项目正在处理另一项操作");
        mutations.add(p.id);
        mutationId = p.id;
        if (action === "upload") {
          engine.assertIdle(p);
          const name = path.basename(
            url.searchParams.get("name") || "media.mp4",
          );
          if (
            !/\.(mp4|mov|mkv|webm|m4v|avi|mp3|wav|m4a|aac|ogg|flac|png|jpe?g|webp|srt|vtt)$/i.test(
              name,
            )
          )
            throw new AppError("file_type", "不支持此文件类型");
          const dir = path.join(p.directory, "imports");
          await fsp.mkdir(dir, { recursive: true });
          const file = path.join(
            dir,
            nid("file") + path.extname(name).toLowerCase(),
          );
          let size = 0;
          req.on("data", (c) => {
            size += c.length;
            if (size > 1024 * 1024 * 1024)
              req.destroy(new Error("单文件超过 1GB"));
          });
          try {
            await pipeline(req, fs.createWriteStream(file));
            return apiJson(
              res,
              await operations.imported(
                p,
                file,
                name,
                url.searchParams.get("audioRole") || "",
              ),
            );
          } catch (e) {
            await fsp.rm(file, { force: true });
            throw e;
          }
        }
        const body = await jsonBody(req);
        if (
          action === "ai-edit" &&
          req.headers.accept?.includes("application/x-ndjson")
        ) {
          const controller = new AbortController();
          const closed = () => {
            if (!res.writableEnded) controller.abort();
          };
          res.on("close", closed);
          res.writeHead(200, {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
          });
          res.flushHeaders();
          const send = (value: unknown) => {
            if (!res.destroyed) res.write(JSON.stringify(value) + "\n");
          };
          const heartbeat = setInterval(
            () => send({ type: "heartbeat" }),
            15000,
          );
          try {
            const preview = await operations.prepare(p, action, body, {
              signal: controller.signal,
              onProgress: (value) => send({ type: "progress", ...value }),
            });
            if (controller.signal.aborted) {
              await operations.discard(p.id, preview.id);
            } else {
              send({
                type: "progress",
                stage: "ready",
                detail: preview.readOnly
                  ? "完整方案已返回，无需改动时间线"
                  : "完整方案与编辑预览已就绪，等待确认",
              });
              send({ type: "result", preview });
            }
          } catch (error) {
            if (!controller.signal.aborted)
              send({
                type: "error",
                code: error instanceof AppError ? error.code : "request_failed",
                error:
                  error instanceof z.ZodError
                    ? "输入不完整，请检查目标与所选功能"
                    : ai.safeError(error),
              });
          } finally {
            clearInterval(heartbeat);
            res.removeListener("close", closed);
            res.end();
          }
          return;
        }
        if (
          ["rough-cut", "rough-cut-selection", "scene-split"].includes(action)
        ) {
          const selection =
            action === "rough-cut-selection"
              ? z
                  .object({
                    previewId: z.string().min(1).max(200),
                    excludedIds: z.array(z.string().min(1).max(200)).max(100),
                  })
                  .strict()
                  .parse(body)
              : undefined;
          const controller = new AbortController();
          const closed = () => {
            if (!res.writableEnded) controller.abort();
          };
          res.on("close", closed);
          try {
            const preview = selection
              ? await operations.selectRoughCut(
                  p,
                  selection.previewId,
                  selection.excludedIds,
                  controller.signal,
                )
              : await operations.prepare(p, action, body, {
                  signal: controller.signal,
                });
            if (!controller.signal.aborted) return apiJson(res, preview);
            if (!selection) await operations.discard(p.id, preview.id);
          } catch (error) {
            if (!controller.signal.aborted) throw error;
          } finally {
            res.removeListener("close", closed);
          }
          return;
        }
        if (action === "saved-ai-edit" && body?.execute === true) {
          const { taskId } = z.object({ taskId: z.string(), execute: z.literal(true) }).strict().parse(body);
          if (p.history.some((entry) => entry.assistantTaskId === taskId))
            return apiJson(res, p);
          if (await operations.pendingOperation(p))
            throw new AppError("preview_busy", "工程中还有未保存的操作，请先处理该操作");
          const prepared = await operations.prepare(p, action, { taskId });
          if (prepared.readOnly) {
            await operations.discard(p.id, prepared.id);
            return apiJson(res, p);
          }
          try {
            return apiJson(res, await operations.confirm(p, prepared.id));
          } catch (error) {
            await operations.discard(p.id, prepared.id);
            throw error;
          }
        }
        if (action === "production-assembly" && url.searchParams.get("deliver") === "mp4") {
          const taskId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).parse(body?.taskId);
          const { project, article } = await applyArticle(p, taskId, body);
          return apiJson(res, await engine.export(project, "burn-in", article));
        }
        if (PREVIEW_ACTIONS.has(action))
          return apiJson(res, await operations.prepare(p, action, body));
        if (action === "operation-execution") {
          const b = z
            .object({
              previewId: z.string(),
              action: z.enum([
                "start",
                "advance",
                "pause",
                "resume",
                "cancel",
                "takeover",
              ]),
              version: z.number().int().positive().optional(),
            })
            .strict()
            .parse(body);
          return apiJson(
            res,
            await operations.executionControl(
              p,
              b.previewId,
              b.action,
              b.version,
            ),
          );
        }
        if (action === "confirm-operation") {
          const b = z.object({ previewId: z.string() }).strict().parse(body);
          return apiJson(res, await operations.confirm(p, b.previewId));
        }
        if (action === "discard-operation") {
          const b = z.object({ previewId: z.string() }).strict().parse(body);
          await operations.discard(p.id, b.previewId);
          return apiJson(res, { discarded: true });
        }
        switch (action) {
          case "analyze":
            await engine.localAnalysis(p);
            break;
          case "transcribe":
            await engine.transcribe(p);
            break;
          case "plan": {
            const b = z
              .object({
                goal: text,
                durationMs: number.min(1000).max(3600000),
                useAI: z.boolean(),
                strategy: z
                  .enum(["auto", "tight", "trailer", "highlight", "dialogue"])
                  .optional(),
                styleTemplateId: z.string().min(1).max(200).optional(),
              })
              .parse(body);
            const styleTemplate = b.styleTemplateId
              ? (await listStyleTemplates(directory)).find((item) => item.id === b.styleTemplateId)
              : undefined;
            if (b.styleTemplateId && !styleTemplate)
              throw new AppError("template_invalid", "参考模版不存在或已删除");
            await engine.plan(
              p,
              b.goal,
              b.durationMs,
              b.useAI,
              b.strategy ?? "auto",
              styleTemplate,
            );
            break;
          }
          case "auto-edit": {
            const b = z
              .object({
                goal: text,
                durationMs: number.min(1000).max(3600000),
                useAI: z.boolean(),
                strategy: z
                  .enum(["auto", "tight", "trailer", "highlight", "dialogue"])
                  .optional(),
                styleTemplateId: z.string().min(1).max(200).optional(),
              })
              .parse(body);
            const styleTemplate = b.styleTemplateId
              ? (await listStyleTemplates(directory)).find((item) => item.id === b.styleTemplateId)
              : undefined;
            if (b.styleTemplateId && !styleTemplate)
              throw new AppError("template_invalid", "参考模版不存在或已删除");
            await engine.autoEdit(
              p,
              b.goal,
              b.durationMs,
              b.useAI,
              b.strategy ?? "auto",
              styleTemplate,
            );
            break;
          }
          case "plan-step-toggle": {
            const b = z.object({ stepId: z.string() }).parse(body);
            await engine.togglePlanStep(p, b.stepId);
            break;
          }
          case "scenes": {
            engine.assertIdle(p);
            const b = z
              .object({
                name: z.string().min(1).max(100),
                description: text,
              })
              .parse(body);
            engine.snapshot(p);
            p.scenes.push({
              ...b,
              id: nid("scene"),
              referenceImages: [],
              revision: 1,
            });
            engine.invalidate(p);
            await store.save(p);
            break;
          }
          case "shots-manage": {
            engine.assertIdle(p);
            const b = z
              .object({
                op: z.enum(["add", "delete", "move"]),
                shotId: z.string().optional(),
                direction: z.enum(["up", "down"]).optional(),
                action: z.string().max(3000).optional(),
              })
              .parse(body);
            engine.snapshot(p);
            if (b.op === "add") {
              p.shots.push({
                id: nid("shot"),
                order: p.shots.length + 1,
                characterIds: p.characters.map((c) => c.id),
                sceneId: p.scenes[0]?.id,
                action: b.action?.trim() || "新镜头画面描述",
                shotSize: "中景",
                cameraMove: "固定",
                dialogue: "",
                subtitle: "",
                targetDurationMs: 5000,
                aspect: p.aspect,
                serviceId: store.settings.assignments.video,
                model: "",
                referenceImagePaths: [],
                stale: false,
                versions: [],
                audioStatus: "none",
                dubbingStatus: "none",
              });
            } else if (b.op === "delete" && b.shotId) {
              p.shots = p.shots
                .filter((s) => s.id !== b.shotId)
                .map((s, i) => ({ ...s, order: i + 1 }));
            } else if (b.op === "move" && b.shotId && b.direction) {
              const idx = p.shots.findIndex((s) => s.id === b.shotId);
              const swap = b.direction === "up" ? idx - 1 : idx + 1;
              if (idx >= 0 && swap >= 0 && swap < p.shots.length) {
                [p.shots[idx], p.shots[swap]] = [p.shots[swap], p.shots[idx]];
                p.shots.forEach((s, i) => (s.order = i + 1));
              }
            }
            engine.invalidate(p);
            await store.save(p);
            break;
          }
          case "start":
            await engine.start(p);
            break;
          case "export": {
            const request = z
              .object({
                subtitleMode: z.enum(["sidecar", "burn-in"]).default("sidecar"),
                article: z.object({
                  taskId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
                  operationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
                }).strict().optional(),
              })
              .strict()
              .parse(body);
            await engine.export(p, request.subtitleMode, request.article);
            break;
          }
          default:
            throw new AppError("not_found", "操作不存在");
        }
        return apiJson(res, p);
      }
      if (url.pathname.startsWith("/__motion/")) {
        const origin = req.headers.origin;
        if (origin && !allowedHosts.has(new URL(origin).host))
          throw new AppError("origin", "拒绝跨站请求");
        if (req.headers["sec-fetch-site"] === "cross-site")
          throw new AppError("origin", "拒绝跨站请求");
        // Motion routes are served by the same local service as /api. Keep the
        // bearer token requirement in front of every route, including project
        // listing and media imports. A strict session cookie is only accepted
        // for GETs which stream registered media.
        const bearer = req.headers.authorization === "Bearer " + token;
        const cookie = req.headers.cookie
          ?.split("; ")
          .find((x) => x.startsWith("jingxu="))
          ?.slice(7);
        const mediaGet = req.method === "GET" && (
          url.pathname.startsWith("/__motion/media/") ||
          url.pathname.startsWith("/__motion/linked/") ||
          url.pathname.startsWith("/__motion/sfx/") ||
          url.pathname.startsWith("/__motion/bgm/") ||
          url.pathname.startsWith("/__motion/exports/play/")
        );
        if (!bearer && !(mediaGet && cookie === token))
          throw new AppError("auth", "本地会话已失效，请刷新页面");
      }
      if (url.pathname.startsWith("/__motion/exports/play/")) {
        const id = url.pathname.slice("/__motion/exports/play/".length);
        const saved = req.method === "GET" ? exportPlayback.get(id) : undefined;
        const file = saved && await fsp.open(saved.file, "r").catch(() => undefined);
        try {
          const stat = await file?.stat();
          if (!saved || !file || !stat?.isFile() || stat.size !== saved.size || stat.ino !== saved.ino || stat.mtimeMs !== saved.mtimeMs) {
            return apiJson(res, { error: "成片已移动或更改，请从最新导出结果打开。" }, 404);
          }
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          await sendFile(req, res, saved.file, false, file);
          return;
        } finally {
          await file?.close();
        }
      }
      if (
        await motionWorkspace.handleHttp(
          req,
          res,
          url,
          (r) =>
            jsonBody(
              r,
              4 * 1024 * 1024,
            ),
          sendFile,
          options.localMotionAssistant === true,
        )
      ) {
        return;
      }
      const decoded = decodeURIComponent(url.pathname);
      const file = path.resolve(
        uiDir,
        "." +
          (["/", "/admin", "/admin/"].includes(decoded)
            ? "/index.html"
            : decoded),
      );
      if (file !== uiDir && !file.startsWith(uiDir + path.sep))
        throw new AppError("path", "无效路径");
      const ocrWorker = /^\/assets\/worker\.min-[\w-]+\.js$/.test(decoded);
      const scriptPolicy = ocrWorker ? "script-src 'self' 'wasm-unsafe-eval'" : "script-src 'self'";
      res.setHeader(
        "Content-Security-Policy",
        `default-src 'self'; ${scriptPolicy}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
      );
      await sendFile(req, res, file, false);
    } catch (e) {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      apiJson(
        res,
        {
          code: e instanceof AppError ? e.code : "request_failed",
          ...(req.url === "/internal/production-tool" && e instanceof AppError
            ? {
                receipt: (e.details as { receipt?: unknown } | undefined)
                  ?.receipt,
              }
            : {}),
          error:
            e instanceof z.ZodError
              ? "输入不完整或数值无效：" +
                e.issues
                  .map((i) => i.path.join(".") + " " + i.message)
                  .join("; ")
              : ai.safeError(e),
        },
        (e as { code?: string }).code === "auth"
          ? 401
          : e instanceof AppError && e.code.startsWith("preview_")
            ? 409
            : e instanceof AppError &&
                (e.code.startsWith("workflow_") || e.code.startsWith("trends_"))
              ? (e.details as { status: number } | undefined)?.status || 400
          : e instanceof AppError && e.code === "forbidden"
            ? 403
            : e instanceof AppError && e.code === "size"
              ? 413
              : 400,
      );
    } finally {
      if (mutationId) mutations.delete(mutationId);
    }
  });
  server.on("close", () => {
    for (const id of browserExports.keys()) void removeBrowserExport(id).catch(console.error);
    backend.stop();
    ai.shutdown();
    void operations.dispose();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(
      options.port ?? Number(process.env.PORT || 3789),
      "127.0.0.1",
      resolve,
    );
  });
  const port = (server.address() as { port: number }).port;
  if (options.localMotionAssistant) {
    try {
      const result = await backend.configureMotionAssistant("http://127.0.0.1:" + port + "/internal/motion-assistant", assistantToken);
      assistantEndpointFile = result.file;
    } catch {
      console.warn("外部助手服务配置不可用，ClipForge 继续运行");
    }
  }
  try {
    await backend.configureProduction(
      "http://127.0.0.1:" + port + "/internal/production-tool",
      productionToken,
    );
  } catch {
    console.warn("Agent 传输配置不可用，专业编辑器继续运行");
  }
  return {
    server,
    url: "http://127.0.0.1:" + port,
    store,
    engine,
    operations,
    motionWorkspace,
    prepareMotionExport,
    registerMotionExportPlayback,
    changeMotionExportQueue: backend.motion.changeExportQueue,
    masterMotionExport: backend.motion.masterExport,
    inspectMotionExport: backend.motion.inspectExport,
    prepareMotionMixFilter: backend.motion.prepareMixFilter,
    prepareMotionClipGainFilters: backend.motion.prepareClipGainFilters,
  };
}

async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: string,
  attachment: boolean,
  opened?: fsp.FileHandle,
) {
  const stat = await (opened?.stat() ?? fsp.stat(file));
  if (!stat.isFile()) throw new AppError("not_file", "文件不存在");
  const ext = path.extname(file).toLowerCase();
  const type: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".zip": "application/zip",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
  };
  res.setHeader("Content-Type", type[ext] || "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (attachment)
    res.setHeader("Content-Disposition", "attachment; filename=video.mp4");
  let start = 0;
  let end = stat.size - 1;
  if (req.headers.range) {
    const m = req.headers.range.match(/^bytes=(\d+)-(\d*)$/);
    if (!m) {
      res.writeHead(416);
      res.end();
      return;
    }
    start = +m[1];
    end = m[2] ? Math.min(+m[2], end) : end;
    if (start > end || start >= stat.size) {
      res.writeHead(416);
      res.end();
      return;
    }
    res.statusCode = 206;
    res.setHeader(
      "Content-Range",
      "bytes " + start + "-" + end + "/" + stat.size,
    );
  }
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Length", end - start + 1);
  const stream = opened
    ? opened.createReadStream({ start, end, autoClose: false })
    : fs.createReadStream(file, { start, end });
  await pipeline(stream, res);
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  startServer()
    .then(({ url }) => console.log("ClipForge 本地服务：" + url))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}

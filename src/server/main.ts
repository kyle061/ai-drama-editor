import http, { type IncomingMessage, type ServerResponse } from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Store } from "./store.js";
import { AI, type Cipher } from "./ai.js";
import { Engine, newClip } from "./engine.js";
import { waveform } from "./media.js";
import { timelineDurationMs } from "../core/subtitles.js";
import { nid } from "../core/ids.js";
import { toSrt } from "../core/subtitles.js";
import { AppError } from "../core/errors.js";
import type { Command, Project, TrendRecord } from "../core/types.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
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
const cmdSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("split"),
    clipId: text,
    atMs: number.nonnegative(),
    rightId: text,
  }),
  z.object({
    type: z.literal("trim"),
    clipId: text,
    sourceInMs: number.nonnegative().optional(),
    sourceOutMs: number.nonnegative().optional(),
  }),
  z.object({
    type: z.literal("delete"),
    clipId: text,
    ripple: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("move"),
    clipId: text,
    timelineInMs: number.nonnegative(),
  }),
  z.object({
    type: z.literal("setVolume"),
    clipId: text,
    volume: number.min(0).max(2),
  }),
  z.object({
    type: z.literal("setLock"),
    clipId: text,
    locked: z.boolean().optional(),
    mustKeep: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("setCrop"),
    clipId: text,
    cropX: number.min(0).max(1),
    cropY: number.min(0).max(1),
  }),
  z.object({
    type: z.literal("updateCue"),
    cueId: text,
    text: text.optional(),
    manualProof: z.boolean().optional(),
    offsetInClipMs: number.nonnegative().optional(),
    absoluteInMs: number.nonnegative().optional(),
    durationMs: number.positive().optional(),
  }),
  z.object({ type: z.literal("deleteCue"), cueId: text }),
  z.object({
    type: z.literal("setTransition"),
    clipId: text,
    transition: z
      .object({
        type: z.enum(["fade", "flash"]),
        durationMs: number.min(40).max(2000),
      })
      .nullable(),
  }),
  z.object({
    type: z.literal("setTransitionOut"),
    clipId: text,
    transition: z
      .object({
        type: z.literal("fade"),
        durationMs: number.min(40).max(2000),
      })
      .nullable(),
  }),
  z.object({
    type: z.literal("setSpeed"),
    clipId: text,
    speed: number.min(0.25).max(4),
  }),
  z.object({
    type: z.literal("setFilter"),
    clipId: text,
    filter: z
      .object({
        preset: z.enum(["none", "cinema", "suspense", "warm", "cool", "bw"]),
        brightness: number.min(-1).max(1).optional(),
        contrast: number.min(0).max(3).optional(),
        saturation: number.min(0).max(3).optional(),
      })
      .nullable(),
  }),
  z.object({
    type: z.literal("closeGaps"),
    track: z.enum(["video", "audio"]),
  }),
  z.object({ type: z.literal("clearAudio"), clipId: text }),
]);

export async function startServer(
  options: {
    port?: number;
    directory?: string;
    cipher?: Cipher;
    uiDir?: string;
  } = {},
) {
  const directory =
    options.directory ||
    process.env.JINGXU_DATA_DIR ||
    path.join(process.cwd(), "workspace-data");
  const store = new Store(directory);
  await store.init();
  const ai = new AI(store, options.cipher);
  await ai.init();
  const engine = new Engine(store, ai);
  const token = randomBytes(32).toString("hex");
  const uiDir =
    options.uiDir ||
    (fs.existsSync(path.join(root, "ui"))
      ? path.join(root, "ui")
      : path.join(root, "dist", "ui"));
  const mutations = new Set<string>();
  const apiJson = (res: ServerResponse, data: unknown, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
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
      if (url.pathname.startsWith("/api")) {
        const origin = req.headers.origin;
        if (origin && !allowedHosts.has(new URL(origin).host))
          throw new AppError("origin", "拒绝跨站请求");
        if (req.headers["sec-fetch-site"] === "cross-site")
          throw new AppError("origin", "拒绝跨站请求");
        if (url.pathname === "/api/session") {
          if (req.headers["x-jingxu-client"] !== "desktop-v1")
            throw new AppError("client", "需要应用客户端");
          return apiJson(res, { token, encryptedStorage: !!options.cipher });
        }
        const authenticated = req.headers.authorization === "Bearer " + token;
        if (!authenticated) {
          // Media elements cannot set authorization headers. Strict HttpOnly same-site cookie is issued only after session bootstrap.
          const cookie = req.headers.cookie
            ?.split("; ")
            .find((x) => x.startsWith("jingxu="))
            ?.slice(7);
          const mediaRequest =
            req.method === "GET" &&
            /\/(media|thumbnail|waveform|download|srt|project-file)$/.test(
              url.pathname,
            );
          if (!mediaRequest || cookie !== token)
            throw new AppError("auth", "本地会话已失效，请刷新页面");
        }
        if (url.pathname === "/api/bootstrap") {
          res.setHeader(
            "Set-Cookie",
            "jingxu=" + token + "; HttpOnly; SameSite=Strict; Path=/api",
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
            encryptedStorage: !!options.cipher,
          });
        }
        if (url.pathname === "/api/settings" && req.method === "POST") {
          const schema = z.object({
            providers: z
              .array(
                z.object({
                  id: z.string().regex(/^[a-z0-9_-]+$/),
                  kind: z.enum([
                    "openai",
                    "anthropic",
                    "gemini",
                    "deepseek",
                    "compatible",
                    "video",
                    "local",
                  ]),
                  name: z.string().max(100),
                  baseUrl: z.string().max(2000),
                  model: z.string().max(200),
                  timeoutMs: number.min(1000).max(300000),
                  concurrency: number.int().min(1).max(4),
                  enabled: z.boolean(),
                  pricePerSecond: number.nonnegative().optional(),
                }),
              )
              .max(20),
            assignments: z.object({
              plan: text,
              script: text,
              translate: text,
              transcribe: text,
              trendSummary: text,
              video: text,
            }),
            dataScope: z.object({
              allowText: z.boolean(),
              allowAudio: z.boolean(),
              allowFrames: z.boolean(),
              allowVideo: z.boolean(),
              authorizedProviderIds: z.array(z.string()).max(20),
            }),
            budgetLimit: number.positive().nullable(),
            animationMs: number.min(0).max(3000),
            executionMode: z.enum(["continuous", "step"]),
          });
          const body = schema.parse(await jsonBody(req));
          store.settings = { ...store.settings, ...body };
          await store.saveSettings();
          return apiJson(res, store.settings);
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
        if (url.pathname === "/api/trends") {
          if (req.method === "POST") {
            const b = z
              .object({
                title: z.string().min(1).max(200),
                summary: z.string().max(3000),
                url: z
                  .string()
                  .url()
                  .refine((s) => /^https?:/.test(s)),
              })
              .parse(await jsonBody(req));
            const item: TrendRecord = {
              id: nid("trend"),
              sourceId: "manual",
              sourceItemId: nid("item"),
              title: b.title,
              keywords: [],
              summary: b.summary,
              summaryOrigin: "manual",
              sourceName: "手动记录",
              url: b.url,
              publishedAt: null,
              collectedAt: new Date().toISOString(),
              region: null,
              category: null,
              heat: { metric: "未知", value: null },
              heatHistory: [],
              tags: [],
              favorite: false,
              archived: false,
              excluded: false,
            };
            store.trends.items.unshift(item);
            await store.saveTrends();
          }
          return apiJson(res, store.trends);
        }
        const route = url.pathname.match(
          /^\/api\/projects\/([^/]+)(?:\/([^/]+))?$/,
        );
        if (!route) throw new AppError("not_found", "接口不存在");
        const p = store.get(route[1]);
        const action = route[2];
        if (!action && req.method === "GET") return apiJson(res, p);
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
        if (action === "project-file") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Disposition": "attachment; filename=project.jingxu.json",
          });
          res.end(JSON.stringify(p, null, 2));
          return;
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
            !/\.(mp4|mov|mkv|webm|m4v|mp3|wav|m4a|aac|ogg|png|jpe?g|webp|srt)$/i.test(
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
            return apiJson(res, await engine.imported(p, file, name));
          } catch (e) {
            await fsp.rm(file, { force: true });
            throw e;
          }
        }
        const body = await jsonBody(req);
        switch (action) {
          case "delete": {
            engine.assertIdle(p);
            await store.remove(p.id);
            return apiJson(res, { deleted: p.id });
          }
          case "delete-asset": {
            engine.assertIdle(p);
            const b = z.object({ assetId: z.string() }).parse(body);
            const asset = p.assets.find((a) => a.id === b.assetId);
            if (!asset) throw new AppError("asset", "素材不存在");
            const referencing = p.clips.filter((c) => c.assetId === asset.id);
            if (referencing.some((c) => c.locked)) {
              throw new AppError("locked", "时间线上存在锁定片段引用该素材，请先解锁");
            }
            engine.snapshot(p);
            const removedIds = new Set(referencing.map((c) => c.id));
            p.clips = p.clips.filter((c) => !removedIds.has(c.id));
            p.cues = p.cues.filter(
              (cue) => !cue.clipId || !removedIds.has(cue.clipId),
            );
            p.assets = p.assets.filter((a) => a.id !== asset.id);
            engine.invalidate(p);
            await store.save(p);
            break;
          }
          case "append": {
            engine.assertIdle(p);
            const b = z
              .object({
                assetId: z.string(),
                timelineInMs: number.nonnegative().optional(),
              })
              .parse(body);
            const a = p.assets.find(
              (a) => a.id === b.assetId && a.status === "ready",
            );
            if (!a) throw new AppError("asset", "素材不存在或不可用");
            const clip = newClip(p, a);
            if (b.timelineInMs != null) clip.timelineInMs = Math.round(b.timelineInMs);
            await engine.mutate(
              p,
              [{ type: "addClip", clip }],
              "添加素材到时间线",
            );
            break;
          }
          case "duplicate": {
            engine.assertIdle(p);
            const b = z.object({ clipId: z.string() }).parse(body);
            const c = p.clips.find((c) => c.id === b.clipId);
            if (!c || c.locked)
              throw new AppError("clip", "请先选中可编辑片段");
            const id = nid("clip");
            const groups = new Map<string, string>();
            const commands: Command[] = [
              {
                type: "addClip",
                clip: {
                  ...structuredClone(c),
                  id,
                  timelineInMs: c.timelineInMs + c.sourceOutMs - c.sourceInMs,
                  shotId: undefined,
                  mustKeep: false,
                },
              },
            ];
            for (const cue of p.cues.filter((cue) => cue.clipId === c.id)) {
              if (!groups.has(cue.groupId))
                groups.set(cue.groupId, nid("group"));
              commands.push({
                type: "addCue",
                cue: {
                  ...structuredClone(cue),
                  id: nid("cue"),
                  clipId: id,
                  groupId: groups.get(cue.groupId)!,
                },
              });
            }
            await engine.mutate(p, commands, "复制片段与关联字幕");
            break;
          }
          case "update": {
            engine.assertIdle(p);
            const b = z
              .object({
                name: z.string().min(1).max(100).optional(),
                aspect: z.enum(["9:16", "16:9", "1:1"]).optional(),
                mode: z.enum(["edit", "generate"]).optional(),
                style: text.optional(),
                targetLanguages: z
                  .array(z.string().min(2).max(12))
                  .min(1)
                  .max(4)
                  .optional(),
              })
              .parse(body);
            engine.snapshot(p);
            Object.assign(p, b);
            engine.invalidate(p);
            await store.save(p);
            break;
          }
          case "edit": {
            const b = z
              .object({
                commands: z.array(cmdSchema).min(1).max(100),
                label: text,
              })
              .parse(body);
            await engine.mutate(p, b.commands as Command[], b.label);
            break;
          }
          case "undo":
            await engine.history(p, false);
            break;
          case "redo":
            await engine.history(p, true);
            break;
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
              })
              .parse(body);
            await engine.plan(
              p,
              b.goal,
              b.durationMs,
              b.useAI,
              b.strategy ?? "auto",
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
              })
              .parse(body);
            await engine.autoEdit(
              p,
              b.goal,
              b.durationMs,
              b.useAI,
              b.strategy ?? "auto",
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
          case "storyboard": {
            const b = z
              .object({
                body: z.string().min(1).max(30000),
                useAI: z.boolean(),
              })
              .parse(body);
            await engine.storyboard(p, b.body, b.useAI);
            break;
          }
          case "shot": {
            engine.assertIdle(p);
            const b = z
              .object({
                id: z.string(),
                action: z.string().min(1).max(3000),
                dialogue: z.string().max(2000),
                seconds: number.min(2).max(20),
              })
              .parse(body);
            const shot = p.shots.find((s) => s.id === b.id);
            if (!shot) throw new AppError("shot", "分镜不存在");
            engine.snapshot(p);
            shot.action = b.action;
            shot.dialogue = b.dialogue;
            shot.targetDurationMs = b.seconds * 1000;
            shot.stale = !!shot.mediaAssetId;
            engine.invalidate(p);
            await store.save(p);
            break;
          }
          case "characters": {
            engine.assertIdle(p);
            const b = z
              .object({
                name: z.string().min(1).max(100),
                appearance: text,
                costume: text,
              })
              .parse(body);
            engine.snapshot(p);
            p.characters.push({
              ...b,
              id: nid("character"),
              notes: "",
              referenceImages: [],
              revision: 1,
            });
            engine.invalidate(p);
            await store.save(p);
            break;
          }
          case "add-cue": {
            engine.assertIdle(p);
            const b = z
              .object({
                text: z.string().min(1).max(2000),
                startMs: number.nonnegative(),
                durationMs: number.min(100).max(600000),
              })
              .parse(body);
            const cue = {
              id: nid("cue"),
              groupId: nid("group"),
              language: p.sourceLanguage,
              role: "source" as const,
              text: b.text,
              offsetInClipMs: 0,
              durationMs: b.durationMs,
              absoluteInMs: b.startMs,
              manualProof: true,
              stale: false,
              uncertain: false,
              origin: "manual" as const,
              quality: "source" as const,
            };
            const clip = p.clips.find(
              (c) =>
                c.track === "video" &&
                b.startMs >= c.timelineInMs &&
                b.startMs + b.durationMs <=
                  c.timelineInMs + c.sourceOutMs - c.sourceInMs,
            );
            const linked = clip
              ? {
                  ...cue,
                  clipId: clip.id,
                  offsetInClipMs: b.startMs - clip.timelineInMs,
                  absoluteInMs: undefined,
                }
              : cue;
            await engine.mutate(
              p,
              [{ type: "addCue", cue: linked }],
              "添加字幕",
            );
            break;
          }
          case "translate": {
            const b = z
              .object({ language: z.string().min(2).max(12) })
              .parse(body);
            await engine.translate(p, b.language);
            break;
          }
          case "start":
            await engine.start(p);
            break;
          case "export": {
            const b = z
              .object({
                burnSubtitles: z.boolean().optional(),
                subtitleMode: z.string().max(24).optional(),
              })
              .parse(body ?? {});
            await engine.export(p, b);
            break;
          }
          case "cite": {
            engine.assertIdle(p);
            const trend = store.trends.items.find((t) => t.id === body.id);
            if (!trend) throw new AppError("trend", "记录不存在");
            if (!p.trendSnapshots.some((t) => t.trendId === trend.id))
              p.trendSnapshots.push({
                trendId: trend.id,
                title: trend.title,
                summary: trend.summary,
                url: trend.url,
                publishedAt: trend.publishedAt,
                citedAt: new Date().toISOString(),
                use: "topic",
              });
            await store.save(p);
            break;
          }
          default:
            throw new AppError("not_found", "操作不存在");
        }
        return apiJson(res, p);
      }
      const decoded = decodeURIComponent(url.pathname);
      const file = path.resolve(
        uiDir,
        "." + (decoded === "/" ? "/index.html" : decoded),
      );
      if (file !== uiDir && !file.startsWith(uiDir + path.sep))
        throw new AppError("path", "无效路径");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
      );
      await sendFile(req, res, file, false);
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      apiJson(
        res,
        {
          error:
            e instanceof z.ZodError
              ? "输入不完整或数值无效：" +
                e.issues
                  .map((i) => i.path.join(".") + " " + i.message)
                  .join("; ")
              : ai.safeError(e),
        },
        (e as { code?: string }).code === "auth" ? 401 : 400,
      );
    } finally {
      if (mutationId) mutations.delete(mutationId);
    }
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
  return { server, url: "http://127.0.0.1:" + port, store, engine };
}

async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: string,
  attachment: boolean,
) {
  const stat = await fsp.stat(file);
  if (!stat.isFile()) throw new AppError("not_file", "文件不存在");
  const ext = path.extname(file).toLowerCase();
  const type: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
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
  await pipeline(fs.createReadStream(file, { start, end }), res);
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  startServer()
    .then(({ url }) => console.log("镜叙本地服务：" + url))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}

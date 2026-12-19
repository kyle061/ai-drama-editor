import type { AssistantRun } from "../core/assistant.js";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { Engine, newClip } from "./engine.js";
import { Store } from "./store.js";
import { AppError } from "../core/errors.js";
import { nid } from "../core/ids.js";
import { operationChanges, toEdl, type OperationPreview } from "../core/edl.js";
import { cueStyleInput } from "../core/protocol.js";
import type { Command, Project } from "../core/types.js";
import { renderPreviewFrame } from "./previewFrame.js";
import type { PreviewFrames } from "../core/edl.js";
import type {
  ExecutionTransport,
  ExecutionControl,
  PendingOperation,
} from "../core/operationExecution.js";

const text = z.string().max(30000);
const number = z.number().finite();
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
    ripple: z.boolean().optional(),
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
    ripple: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("setVolume"),
    clipId: text,
    volume: number.min(0).max(2),
  }),
  z.object({
    type: z.literal("setAudioFades"),
    clipId: text,
    fadeInMs: number.nonnegative(),
    fadeOutMs: number.nonnegative(),
  }),
  z.object({
    type: z.literal("setLock"),
    clipId: text,
    locked: z.boolean().optional(),
    mustKeep: z.boolean().optional(),
  }),
  z
    .object({
      type: z.literal("setVideoLayout"),
      clipId: text,
      videoLayer: number.int().min(0).max(3).optional(),
      box: z
        .object({
          x: number.nonnegative(),
          y: number.nonnegative(),
          w: number.min(2),
          h: number.min(2),
        })
        .strict()
        .nullable()
        .optional(),
    })
    .strict(),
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
    style: cueStyleInput.optional(),
    offsetInClipMs: number.nonnegative().optional(),
    durationMs: number.positive().optional(),
  }),
  z.object({ type: z.literal("deleteCue"), cueId: text }),
  z.object({
    type: z.literal("setTransition"),
    clipId: text,
    transition: z
      .object({ type: z.literal("fade"), durationMs: number.min(40).max(2000) })
      .nullable(),
  }),
  z.object({ type: z.literal("clearAudio"), clipId: text }),
]);

export const PREVIEW_ACTIONS = new Set([
  "append",
  "overlay",
  "duplicate",
  "update",
  "edit",
  "undo",
  "redo",
  "storyboard",
  "shot",
  "characters",
  "add-cue",
  "translate",
  "cite",
  "restore-edl",
  "transcribe",
  "production-captions",
  "production-assembly",
  "ai-edit",
  "saved-ai-edit",
  "rough-cut",
  "scene-split",
  "fit-music",
  "opening-title",
  "caption-style",
  "batch-edit",
]);

async function applyAction(
  engine: Engine,
  store: Store,
  p: Project,
  action: string,
  body: any,
  voiceCopyId?: string,
  automaticArticle?: boolean,
) {
  switch (action) {
    case "fit-music": {
      const input = z
        .object({ clipId: z.string().min(1).max(200) })
        .strict()
        .parse(body);
      await engine.fitMusic(p, input.clipId);
      break;
    }
    case "batch-edit": {
      await engine.batchEdit(p, body);
      break;
    }
    case "scene-split": {
      const input = z
        .object({ clipId: z.string().min(1).max(200) })
        .strict()
        .parse(body);
      await engine.sceneSplit(p, input.clipId);
      break;
    }
    case "saved-ai-edit": {
      const b = z.object({ taskId: z.string() }).strict().parse(body);
      await engine.savedAssistant(p, b.taskId);
      break;
    }
    case "rough-cut": {
      const options = z
        .object({
          thresholdDb: number.int().min(-60).max(-18),
          minSilenceMs: number.int().min(250).max(3000),
          paddingMs: number.int().min(0).max(500),
        })
        .strict()
        .parse(body);
      await engine.roughCut(p, options);
      break;
    }
    case "opening-title": {
      const options = z
        .object({
          text: z.string().trim().min(1).max(120),
          durationMs: number.int().min(100).max(8000),
          animation: z.enum(["fade-in", "tech-line"]).optional(),
          cueId: z.string().min(1).max(200).optional(),
        })
        .strict()
        .parse(body);
      await engine.openingTitle(p, options);
      break;
    }
    case "ai-edit": {
      const b = z
        .object({
          autoCut: z.boolean(),
          subtitles: z.boolean(),
          goal: text,
          durationMs: number.min(1000).max(3600000),
          language: z
            .string()
            .max(12)
            .regex(/^[a-z-]*$/)
            .default(""),
        })
        .strict()
        .parse(body);
      await engine.assistEdit(p, b);
      break;
    }
    case "production-assembly": {
      const b = z
        .object({
          taskId: z.string(),
          nodeId: z.string(),
          revision: z.number().int().positive(),
          projectSha256: z.string().regex(/^[a-f0-9]{64}$/),
          shots: z
            .array(
              z
                .object({
                  segmentId: z.string(),
                  assetId: z.string(),
                  durationMs: z.number().int().min(100).max(300000),
                })
                .strict(),
            )
            .max(20)
            .optional(),
          useImageOrder: z.boolean().optional(),
        })
        .strict()
        .refine((value) => value.useImageOrder ? !value.shots?.length : !!value.shots?.length)
        .parse(body);
      await engine.productionAssembly(p, b, voiceCopyId, automaticArticle);
      break;
    }
    case "production-captions": {
      const b = z
        .object({ taskId: z.string(), nodeId: z.string() })
        .strict()
        .parse(body);
      await engine.productionCaptions(p, b.taskId, b.nodeId);
      break;
    }
    case "caption-style": {
      const b = z
        .object({
          style: z.object({
            fontFamily: z.string().min(1).max(100),
            fontSize: z.number().min(12).max(200),
            color: z.string(),
            background: z.string(),
            position: z.enum(["bottom", "top", "center"]),
            maxLines: z.number().int().min(1).max(6),
          }),
        })
        .strict()
        .parse(body);
      await engine.captionStyle(p, b.style);
      break;
    }
    case "transcribe": {
      const b = z
        .object({
          assetId: z.string(),
          language: z
            .string()
            .max(12)
            .regex(/^[a-z-]*$/)
            .default(""),
        })
        .parse(body);
      await engine.transcribeAsset(p, b.assetId, b.language);
      break;
    }
    case "restore-edl": {
      const b = z.object({ edl: z.unknown() }).strict().parse(body);
      await engine.restoreEdl(p, b.edl);
      break;
    }
    case "overlay": {
      const b = z
        .object({ assetId: z.string(), atMs: number.nonnegative() })
        .strict()
        .parse(body);
      await engine.overlay(p, b.assetId, b.atMs);
      break;
    }
    case "append": {
      engine.assertIdle(p);
      const b = z.object({ assetId: z.string() }).parse(body);
      const a = p.assets.find(
        (a) => a.id === b.assetId && a.status === "ready",
      );
      if (!a) throw new AppError("asset", "素材不存在或不可用");
      await engine.mutate(
        p,
        [{ type: "addClip", clip: newClip(p, a) }],
        "添加素材到时间线",
      );
      break;
    }

    case "duplicate": {
      engine.assertIdle(p);
      const b = z.object({ clipId: z.string() }).parse(body);
      const c = p.clips.find((c) => c.id === b.clipId);
      if (!c || c.locked) throw new AppError("clip", "请先选中可编辑片段");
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
        if (!groups.has(cue.groupId)) groups.set(cue.groupId, nid("group"));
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
      await engine.mutate(p, [{ type: "addCue", cue: linked }], "添加字幕");
      break;
    }

    case "translate": {
      const b = z.object({ language: z.string().min(2).max(12) }).parse(body);
      await engine.translate(p, b.language);
      break;
    }

    case "cite": {
      engine.assertIdle(p);
      const trend = store.trends.items.find((t) => t.id === body.id);
      if (!trend) throw new AppError("trend", "记录不存在");
      engine.snapshot(p);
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
  return p;
}

/** Reuse Engine transformations on a detached project. Preview saves never touch disk. */
class PreviewStore extends Store {
  constructor(live: Store) {
    super(live.directory);
    this.settings = structuredClone(live.settings);
    this.trends = structuredClone(live.trends);
  }
  override async save(p: Project) {
    p.saveState = "saved";
  }
}
const labels: Record<string, string> = {
  "rough-cut": "去掉长停顿",
  "scene-split": "按镜头分割",
  "fit-music": "对齐视频结尾",
  "opening-title": "添加片头标题",
  "saved-ai-edit": "预览已保存的AI剪辑方案",
  "ai-edit": "AI自动剪辑与字幕",
  append: "添加素材到时间线",
  duplicate: "复制片段与关联字幕",
  update: "修改工程设置",
  edit: "编辑片段",
  undo: "撤销上一步",
  redo: "重做上一步",
  storyboard: "更新分镜",
  shot: "修改分镜",
  characters: "添加角色",
  "add-cue": "添加字幕",
  translate: "应用字幕译文",
  transcribe: "应用语音转写字幕",
  "production-captions": "应用已审核配音字幕",
  "production-assembly": "组合分镜画面、配音和字幕",
  "caption-style": "统一字幕样式",
  "batch-edit": "批量编辑指令",
  cite: "引用参考信息",
  "restore-edl": "恢复时间线 EDL",
};
const revision = (p: Project) =>
  createHash("sha256").update(JSON.stringify(p)).digest("hex");
type Staged = {
  roughCutSourceHashes?: Record<string, string>;
  sceneSplitSourceHashes?: Record<string, string>;
  executionStarted?: boolean;
  assistantTaskId?: string;
  verifyArticleAssembly?: () => Promise<unknown>;
  preview: OperationPreview;
  project: Project;
  files: string[];
  committing?: Promise<Project>;
  before: Project;
  frameFiles: string[];
  frameJob?: Promise<PreviewFrames>;
  frameAbort?: AbortController;
};
export class OperationService {
  private staged = new Map<string, Staged>();
  private timer: ReturnType<typeof setInterval>;
  constructor(
    private store: Store,
    private engine: Engine,
    private ttlMs = 10 * 60 * 1000,
    private frameRenderer = renderPreviewFrame,
    private execution?: ExecutionTransport,
  ) {
    this.timer = setInterval(
      () => {
        void this.prune();
      },
      Math.min(ttlMs, 60000),
    );
    this.timer.unref();
  }
  async prepare(
    p: Project,
    action: string,
    body: unknown,
    assistantRun?: AssistantRun,
    automaticArticle?: boolean,
  ): Promise<OperationPreview> {
    if (!PREVIEW_ACTIONS.has(action))
      throw new AppError("operation", "不支持的编辑操作");
    const updatingTitle =
      action === "opening-title" &&
      typeof body === "object" &&
      body !== null &&
      "cueId" in body &&
      typeof body.cueId === "string";
    const voiceCopyId =
      action === "production-assembly" ? nid("article-voice-") : undefined;
    return this.prepareDraft(
      p,
      action,
      action === "edit" && typeof (body as any)?.label === "string"
        ? (body as any).label
        : updatingTitle
          ? "更新片头标题"
          : labels[action],
      (engine, store, draft) => {
        engine.assistantRun = assistantRun;
        return applyAction(engine, store, draft, action, body, voiceCopyId, automaticArticle);
      },
      voiceCopyId
        ? [".wav", ".music.wav"].map((suffix) =>
            path.join(p.directory, "imports", voiceCopyId + suffix),
          )
        : [],
    );
  }
  async imported(
    p: Project,
    file: string,
    name: string,
    audioRole = "",
  ): Promise<OperationPreview> {
    return this.prepareDraft(
      p,
      "upload",
      `导入 ${name}`,
      (engine, _store, draft) => engine.imported(draft, file, name, audioRole),
      [file],
    );
  }
  async selectRoughCut(
    p: Project,
    previewId: string,
    excludedIds: string[],
    signal?: AbortSignal,
  ) {
    const previous = this.requirePreview(p, previewId);
    const review = previous.preview.roughCut;
    const hashes = previous.roughCutSourceHashes;
    if (!review?.candidates.length || !hashes)
      throw new AppError("rough_cut_selection", "此预览没有可选择的停顿");
    if (previous.committing)
      throw new AppError("preview_busy", "粗剪正在保存，请稍后再试");
    return this.prepareDraft(
      p,
      "rough-cut",
      labels["rough-cut"],
      (engine, _store, draft) => {
        engine.assistantRun = { signal };
        return engine.selectRoughCut(draft, { ...review, excludedIds }, hashes);
      },
      [],
      { previous, signal },
    );
  }
  private async prepareDraft(
    p: Project,
    action: string,
    label: string,
    apply: (engine: Engine, store: Store, draft: Project) => Promise<unknown>,
    files: string[] = [],
    replacement?: { previous: Staged; signal?: AbortSignal },
  ) {
    const baseRevision = revision(p);
    const draft = structuredClone(p);
    const store = new PreviewStore(this.store),
      engine = new Engine(
        store,
        this.engine.ai,
        undefined,
        this.engine.commandExecutor,
        this.engine.importer,
        this.engine.captionMapper,
        this.engine.captionStyler,
        this.engine.recovery,
        this.engine.productionCaptionMapper,
        this.engine.productionAssembler,
        this.engine.assistant,
        this.engine.batchExecutor,
        this.engine.overlayPreparer,
        this.engine.musicFitPreparer,
      );
    try {
      this.engine.assertIdle(p);
      await this.prune();
      if (!replacement) {
        for (const [id, value] of this.staged) {
          if (value.preview.projectId !== p.id) continue;
          if (value.committing)
            throw new AppError("preview_busy", "操作正在保存，请稍后再试");
          await this.discard(p.id, id);
        }
      }
      if (!replacement && this.staged.size >= 20)
        throw new AppError(
          "preview_limit",
          "待确认操作过多，请先确认或取消其他工程的预览",
        );
      await apply(engine, store, draft);
      for (const asset of draft.assets.filter(
        (a) => !p.assets.some((old) => old.id === a.id),
      )) {
        if (action === "upload")
          files.push(path.join(p.directory, "thumbnails", asset.id + ".jpg"));
      }
      const changes = operationChanges(p, draft);
      if (!changes.length && !engine.assistantReport)
        throw new AppError("no_changes", "没有需要应用的编辑变化");
      engine.invalidate(draft);
      draft.mutationGeneration = p.mutationGeneration + 1;
      const createdAt = new Date().toISOString();
      const preview: OperationPreview = {
        assistantReport: engine.assistantReport,
        roughCut: engine.roughCutReview,
        readOnly: !changes.length,
        kind: "operation-preview",
        protocolVersion: 1,
        id: nid("op"),
        projectId: p.id,
        action,
        label,
        baseRevision,
        createdAt,
        expiresAt:
          replacement?.previous.preview.expiresAt ??
          new Date(Date.now() + this.ttlMs).toISOString(),
        before: toEdl(p),
        after: toEdl(draft),
        changes,
        warnings: [
          ...(p.activePlanId ? ["确认后，已有自动剪辑方案需要重新生成。"] : []),
          ...(action === "translate" ||
          action === "transcribe" ||
          action === "ai-edit" ||
          (action === "storyboard" && draft.script?.source === "provider")
            ? [
                "在线模型已返回本次结果；取消只放弃工程修改，无法撤销已发生的模型请求。",
              ]
            : []),
        ],
        projectRevision: p.mutationGeneration,
        status: "pending",
        steps: changes.map((c, i) => ({
          order: i + 1,
          title: c.target,
          description: `${c.before} → ${c.after}`,
        })),
        operations: draft.history
          .slice(p.history.length)
          .flatMap((h) => h.operations || []),
      };
      if (!preview.readOnly && !preview.operations.length)
        preview.operations.push({
          operationId: preview.id,
          operationType: action,
          projectId: p.id,
          baseRevision: p.mutationGeneration,
          targetId: p.id,
          parameters: { action },
          before: {
            clips: structuredClone(p.clips),
            cues: structuredClone(p.cues),
          },
          after: {
            clips: structuredClone(draft.clips),
            cues: structuredClone(draft.cues),
          },
        });
      if (
        this.execution &&
        [
          "saved-ai-edit",
          "ai-edit",
          "batch-edit",
          "scene-split",
          "transcribe",
          "translate",
          "production-captions",
          "production-assembly",
        ].includes(action) &&
        !preview.readOnly
      ) {
        const capability = await this.execution.check(
          p,
          draft,
          preview.operations,
        );
        preview.executionAvailable = capability.available && !preview.readOnly;
        if (!capability.available && !preview.readOnly)
          preview.warnings.push(
            "本批超出逐项执行支持范围，确认后仍按原流程整体保存。",
          );
      }
      // One confirmed batch is one history event, even if Engine records draft steps.
      const assistantTaskId = draft.history
        .slice(p.history.length)
        .find((h) => h.assistantTaskId)?.assistantTaskId;
      draft.history = structuredClone(p.history);
      draft.history.push({
        assistantTaskId,
        assistantReport: preview.assistantReport,
        roughCut: preview.roughCut,
        id: preview.id,
        at: createdAt,
        label,
        impact: `经操作预览确认，原子应用 ${changes.length} 项变化`,
        operations: structuredClone(preview.operations),
      });
      const next: Staged = {
        roughCutSourceHashes: engine.roughCutSourceHashes,
        sceneSplitSourceHashes: engine.sceneSplitSourceHashes,
        assistantTaskId,
        verifyArticleAssembly: engine.verifyArticleAssembly,
        preview,
        project: draft,
        files,
        before: structuredClone(p),
        frameFiles: [],
      };
      if (replacement) {
        replacement.signal?.throwIfAborted();
        const priorId = replacement.previous.preview.id;
        const previous = this.requirePreview(this.store.get(p.id), priorId);
        if (previous.committing)
          throw new AppError("preview_busy", "粗剪正在保存，请稍后再试");
        // Replace only after the new selection is fully compiled. A failed
        // request leaves the old preview available for confirmation or retry.
        this.staged.delete(priorId);
        this.staged.set(preview.id, next);
        await this.releaseFiles(previous);
      } else {
        this.staged.set(preview.id, next);
      }
      return structuredClone(preview);
    } catch (error) {
      if (action === "upload")
        for (const asset of draft.assets.filter(
          (a) => !p.assets.some((old) => old.id === a.id),
        ))
          files.push(path.join(p.directory, "thumbnails", asset.id + ".jpg"));
      await this.removeFiles(files);
      throw error;
    }
  }
  async confirm(p: Project, id: string, signal?: AbortSignal): Promise<Project> {
    // A retried confirmation never replays edits, even after application restart.
    if (p.history.some((h) => h.id === id)) return p;
    this.engine.assertIdle(p);
    const staged = this.staged.get(id);
    if (!staged || staged.preview.projectId !== p.id)
      throw new AppError("preview_missing", "找不到待确认操作，请重新预览");
    if (staged.preview.readOnly)
      throw new AppError(
        "preview_read_only",
        staged.preview.roughCut?.candidates.length
          ? "请至少选择一个停顿再应用粗剪"
          : "本次方案无需改动时间线，关闭方案即可",
      );
    if (staged.committing) return staged.committing;
    if (Date.now() >= Date.parse(staged.preview.expiresAt)) {
      await this.discard(p.id, id);
      throw new AppError("preview_expired", "操作预览已过期，请重新预览");
    }
    if (revision(p) !== staged.preview.baseRevision) {
      await this.discard(p.id, id);
      throw new AppError(
        "preview_stale",
        "工程已变化，本次操作未执行，请重新预览",
      );
    }
    // Disk first. The live project remains unchanged if serialization or rename fails.
    staged.committing = (async () => {
      try {
        const next = structuredClone(staged.project);
        if (staged.executionStarted) {
          if (!this.execution)
            throw new AppError("backend", "缺少Go逐项执行服务");
          const receipt = await this.execution.result(id, p.id);
          next.clips = receipt.project.clips;
          next.cues = receipt.project.cues;
          next.history[next.history.length - 1].operations = receipt.operations;
        }
        if (staged.assistantTaskId)
          await this.engine.validateSavedAssistant(p, staged.assistantTaskId);
        if (staged.roughCutSourceHashes) {
          const verification = await this.engine.assistant?.verifyRoughCut?.(
            p,
            staged.roughCutSourceHashes,
          );
          if (!verification?.verified)
            throw new AppError("backend", "停顿粗剪需要确认源文件未修改");
        }
        if (staged.sceneSplitSourceHashes) {
          const verification = await this.engine.assistant?.verifySceneSplit?.(
            p,
            staged.sceneSplitSourceHashes,
          );
          if (!verification?.verified)
            throw new AppError("backend", "镜头分割需要确认源素材未修改");
        }
        await staged.verifyArticleAssembly?.();
        signal?.throwIfAborted();
        await this.store.save(next);
        this.store.projects.set(p.id, next);
        staged.frameAbort?.abort();
        await staged.frameJob?.catch(() => {});
        await this.removeFiles(staged.frameFiles);
        this.staged.delete(id);
        if (staged.executionStarted)
          await this.execution?.discard(id, p.id).catch(() => undefined);
        return next;
      } finally {
        staged.committing = undefined;
      }
    })();
    return staged.committing;
  }
  async discard(projectId: string, id: string) {
    const value = this.staged.get(id);
    if (!value || value.preview.projectId !== projectId) return;
    if (value.committing)
      throw new AppError(
        "preview_busy",
        "操作正在保存，不能放弃；请读取实际工程状态",
      );
    if (value.executionStarted) await this.execution?.discard(id, projectId);
    this.staged.delete(id);
    await this.releaseFiles(value);
  }
  private async releaseFiles(value: Staged) {
    value.frameAbort?.abort();
    await value.frameJob?.catch(() => {});
    await this.removeFiles(value.frameFiles);
    await this.removeFiles(value.files);
  }
  async pendingOperation(p: Project): Promise<PendingOperation | null> {
    await this.prune();
    const value = [...this.staged.values()].find(
      (v) => v.preview.projectId === p.id,
    );
    if (!value) return null;
    const result: PendingOperation = {
      preview: structuredClone(value.preview),
      committing: !!value.committing,
    };
    if (value.committing) return result;
    if (revision(p) !== value.preview.baseRevision) {
      result.conflict =
        "工程已变化，此批次不能继续；请放弃后基于当前工程重新预览。";
      return result;
    }
    if (value.executionStarted) {
      try {
        if (!this.execution) throw new Error("Execution service unavailable");
        result.execution = await this.execution.view(value.preview.id, p.id);
      } catch {
        result.executionError =
          "暂存执行无法读取；可重新读取，或明确放弃本批后重新预览。不会重放步骤。";
      }
    }
    // A concurrent confirmation may have completed while reading Go's view.
    if (this.staged.get(value.preview.id) !== value) return null;
    result.committing = !!value.committing;
    if (revision(this.store.get(p.id)) !== value.preview.baseRevision)
      result.conflict = "工程已变化，此批次不能继续；请放弃后重新预览。";
    return result;
  }
  async executionView(p: Project, id: string) {
    this.requirePreview(p, id);
    if (!this.execution) throw new AppError("backend", "缺少Go逐项执行服务");
    return this.execution.view(id, p.id);
  }
  async executionControl(
    p: Project,
    id: string,
    action: "start" | ExecutionControl,
    version?: number,
  ) {
    const staged = this.requirePreview(p, id);
    if (!this.execution || !staged.preview.executionAvailable)
      throw new AppError("execution_unavailable", "此预览不支持逐项执行");
    if (staged.committing)
      throw new AppError("preview_busy", "操作正在原子保存，不能中断");
    this.engine.assertIdle(p);
    if (action === "start") {
      staged.executionStarted = true;
      return this.execution.start(
        id,
        staged.before,
        staged.project,
        staged.preview.operations,
        staged.preview.expiresAt,
      );
    }
    if (!staged.executionStarted || version === undefined)
      throw new AppError("execution_state", "请先整体确认并开始执行");
    return this.execution.control(id, p.id, version, action);
  }
  async previewFrames(p: Project, id: string): Promise<PreviewFrames> {
    const staged = this.requirePreview(p, id);
    if (staged.frameJob) return staged.frameJob;
    const changed =
      staged.project.clips.find(
        (c) =>
          JSON.stringify(c) !==
          JSON.stringify(staged.before.clips.find((b) => b.id === c.id)),
      ) ||
      staged.before.clips.find(
        (c) => !staged.project.clips.some((b) => b.id === c.id),
      );
    const atMs = changed
      ? changed.timelineInMs +
        Math.min(500, (changed.sourceOutMs - changed.sourceInMs) / 2)
      : 0;
    const directory = path.join(p.directory, "previews");
    staged.frameFiles = ["before", "after"].map((side) =>
      path.join(directory, `${id}-${side}.jpg`),
    );
    staged.frameAbort = new AbortController();
    const signal = AbortSignal.any([
      staged.frameAbort.signal,
      AbortSignal.timeout(30000),
    ]);
    staged.frameJob = (async () => {
      await fs.mkdir(directory, { recursive: true });
      // Wait for both writers before cleanup: a failed frame must not leave
      // its sibling writing a file after the preview has been discarded.
      const results = await Promise.allSettled([
        this.frameRenderer(staged.before, atMs, staged.frameFiles[0], signal),
        this.frameRenderer(staged.project, atMs, staged.frameFiles[1], signal),
      ]);
      const frames = results.map((result) => {
        if (result.status === "rejected") throw result.reason;
        return result.value;
      });
      const url = (side: string) =>
        `/api/projects/${p.id}/operation-frame?previewId=${id}&side=${side}`;
      return {
        before: { ...frames[0], url: url("before") },
        after: { ...frames[1], url: url("after") },
      };
    })();
    try {
      return await staged.frameJob;
    } catch (error) {
      await this.removeFiles(staged.frameFiles);
      staged.frameJob = undefined;
      throw error;
    }
  }
  frameFile(p: Project, id: string, side: "before" | "after") {
    const staged = this.requirePreview(p, id);
    const file = staged.frameFiles[side === "before" ? 0 : 1];
    if (!file) throw new AppError("preview_media", "请先生成预览画面");
    return file;
  }
  private requirePreview(p: Project, id: string) {
    const value = this.staged.get(id);
    if (!value || value.preview.projectId !== p.id)
      throw new AppError("preview_missing", "找不到待确认操作，请重新预览");
    if (Date.now() >= Date.parse(value.preview.expiresAt))
      throw new AppError("preview_expired", "操作预览已过期，请重新预览");
    if (revision(p) !== value.preview.baseRevision)
      throw new AppError("preview_stale", "工程已变化，请重新预览");
    return value;
  }
  private async removeFiles(files: string[]) {
    await Promise.all(
      files.map((file) => fs.rm(file, { force: true }).catch(() => {})),
    );
  }
  private async prune() {
    for (const [id, value] of this.staged)
      if (
        !value.committing &&
        Date.now() >= Date.parse(value.preview.expiresAt)
      )
        await this.discard(value.preview.projectId, id);
  }
  async dispose() {
    clearInterval(this.timer);
    for (const [id, value] of this.staged) {
      await value.committing?.catch(() => undefined);
      await this.discard(value.preview.projectId, id);
    }
  }
}

import { z } from "zod";
import { MepBatchRequestSchema, MepOpSchema } from "../shared/mepProtocol.js";

export const assistantConfigInput = z.object({
  projectId: z.string().min(1).max(100),
  action: z.enum(["authorize", "revoke", "restore"]),
  name: z.string().max(120).optional(),
}).strict();

export const assistantCallInput = z.object({
  projectId: z.string().min(1).max(100),
  grantId: z.string().max(32),
  action: z.string().max(48),
  arguments: z.unknown(),
}).strict();

const excluded = new Set([
  "addOpeningMusic", "keepSemanticHighlights", "snapBeatCuts", "cutMeasuredPauses", "setBgm",
]);
const assistantBatch = MepBatchRequestSchema.omit({ agentRole: true }).extend({
  ops: z.array(z.union(MepOpSchema.options.filter((op) =>
    !excluded.has(op.shape.op.value),
  ))).min(1).max(100),
}).strict();

export const assistantEditArgs = z.object({
  timelineTag: z.string().regex(/^"[a-f0-9]{64}"$/),
  batch: assistantBatch,
}).strict();

const color = /^(?:#[a-f0-9]{3,8}|[a-z]{3,24}|(?:rgba?|hsla?)\([0-9.,%\s+-]+\))$/i;

function containsResource(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, item]) =>
    key === "mediaSrc" || key === "src" ||
    (/color$/i.test(key) && (typeof item !== "string" || !color.test(item))) ||
    containsResource(item),
  );
}

export function parseAssistantEdit(value: unknown) {
  const { timelineTag, batch } = assistantEditArgs.parse(value);
  if (batch.ops.some((op) =>
    (op.op === "addClip" && containsResource(op.clip)) ||
    (op.op === "patchClip" && containsResource(op)),
  )) {
    throw new Error("外部助手仅可使用当前工程素材和内置音效，请在工作台选择画中画素材。");
  }
  return { timelineTag, batch: { ...batch, agentRole: "external" as const } };
}

const editInput = z.toJSONSchema(assistantEditArgs, { target: "draft-07", io: "input" });
const noInput = { type: "object", additionalProperties: false, properties: {} };
export const assistantTools = {
  tools: [
    {
      name: "get_edit_context",
      description: "Read this project's clips, subtitles, audio, timeline revision and required timelineTag. Call before preparing an edit.",
      inputSchema: noInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: "preview_edits",
      description: "Validate an MEP batch and see changes without saving. Use the current timelineTag and baseRevision. Use existing media and built-in audio effects.",
      inputSchema: editInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: "apply_edits",
      description: "Validate and save an MEP batch to the authorized ClipForge project. The saved changes are attributed to this assistant and can be undone in ClipForge.",
      inputSchema: editInput,
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
  ],
};

import type {
  Aspect,
  Clip,
  Cue,
  Project,
  AtomicOperationRecord,
} from "./types.js";
import { cueRange, timelineDurationMs } from "./subtitles.js";
import { formatTimecode } from "./time.js";

/** A lossless timeline view over the existing project model, in milliseconds. */
export interface EditDecisionList {
  schema: "ai-auto-studio/edl@1";
  projectId: string;
  revision: number;
  aspect: Aspect;
  fps: number;
  durationMs: number;
  assets: Array<
    Pick<
      Project["assets"][number],
      "id" | "name" | "kind" | "durationMs" | "status"
    >
  >;
  clips: Clip[];
  cues: Cue[];
}
export interface OperationChange {
  target: string;
  before: string;
  after: string;
}
export interface OperationPreview {
  executionAvailable?: boolean;
  assistantReport?: import("./assistant.js").AssistantReport;
  roughCut?: import("./assistant.js").RoughCutReview;
  readOnly?: boolean;
  kind: "operation-preview";
  protocolVersion: 1;
  id: string;
  projectId: string;
  action: string;
  label: string;
  baseRevision: string;
  createdAt: string;
  expiresAt: string;
  before: EditDecisionList;
  after: EditDecisionList;
  changes: OperationChange[];
  warnings: string[];
  projectRevision: number;
  status: "pending";
  steps: Array<{ order: number; title: string; description: string }>;
  operations: AtomicOperationRecord[];
}
export interface PreviewFrames {
  before: {
    url: string;
    atMs: number;
    width: number;
    height: number;
    empty: boolean;
    captions: string[];
  };
  after: {
    url: string;
    atMs: number;
    width: number;
    height: number;
    empty: boolean;
    captions: string[];
  };
}
export function toEdl(p: Project): EditDecisionList {
  return {
    schema: "ai-auto-studio/edl@1",
    projectId: p.id,
    revision: p.mutationGeneration,
    aspect: p.aspect,
    fps: p.fps,
    durationMs: timelineDurationMs(p.clips),
    assets: p.assets.map(({ id, name, kind, durationMs, status }) => ({
      id,
      name,
      kind,
      durationMs,
      status,
    })),
    clips: structuredClone(p.clips),
    cues: structuredClone(p.cues),
  };
}
const stamp = (ms: number) => formatTimecode(ms);
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function operationChanges(
  before: Project,
  after: Project,
): OperationChange[] {
  const changes: OperationChange[] = [];
  function compare<T extends { id: string }>(
    a: T[],
    b: T[],
    title: (v: T) => string,
    description: (v: T, p: Project) => string,
  ) {
    const old = new Map(a.map((v) => [v.id, v])),
      next = new Map(b.map((v) => [v.id, v]));
    for (const id of new Set([...old.keys(), ...next.keys()])) {
      const x = old.get(id),
        y = next.get(id);
      if (
        same(x, y) &&
        (!x || !y || description(x, before) === description(y, after))
      )
        continue;
      changes.push({
        target: title((y || x)!),
        before: x ? description(x, before) : "未添加",
        after: y ? description(y, after) : "移除",
      });
    }
  }
  compare(
    before.clips,
    after.clips,
    (c) =>
      `${c.track === "video" ? "视频" : "音频"} · ${(after.assets.find((a) => a.id === c.assetId) || before.assets.find((a) => a.id === c.assetId))?.name || c.id}`,
    (c) =>
      `时间线 ${stamp(c.timelineInMs)}–${stamp(c.timelineInMs + c.sourceOutMs - c.sourceInMs)}；源入出点 ${stamp(c.sourceInMs)}–${stamp(c.sourceOutMs)}；音量 ${Math.round(c.volume * 100)}%；声音淡入 ${c.audioFadeInMs || 0} ms / 淡出 ${c.audioFadeOutMs || 0} ms；${c.audioStatus === "none" ? "静音" : "保留声音"}；焦点 ${Math.round(c.cropX * 100)}% / ${Math.round(c.cropY * 100)}%；画面淡入 ${c.transitionIn?.durationMs || 0} ms；${c.locked ? "锁定" : "可编辑"}；${c.mustKeep ? "AI 必留" : "允许 AI 编辑"}`,
  );
  compare(
    before.cues,
    after.cues,
    (c) => `字幕 · ${c.language}`,
    (c, p) => {
      const r = cueRange(c, p.clips);
      return `${r ? `${stamp(r.inMs)}–${stamp(r.outMs)} ` : ""}${c.text}${c.manualProof ? "（已校对）" : ""}${c.stale ? "（待更新）" : ""}`;
    },
  );
  compare(
    before.assets,
    after.assets,
    (a) => `素材 · ${a.name}`,
    (a) =>
      `${{ video: "视频", audio: "音频", image: "图片", subtitle: "字幕" }[a.kind]} · ${stamp(a.durationMs)} · ${a.status === "ready" ? "可用" : "不可用"}`,
  );
  compare(
    before.shots,
    after.shots,
    (s) => `分镜 ${s.order}`,
    (s) =>
      `${s.action}；台词：${s.dialogue || "无"}；${s.targetDurationMs / 1000} 秒`,
  );
  compare(
    before.characters,
    after.characters,
    (c) => `角色 · ${c.name}`,
    (c) => `${c.appearance}；${c.costume}`,
  );
  compare(
    before.trendSnapshots.map((t) => ({ ...t, id: t.trendId })),
    after.trendSnapshots.map((t) => ({ ...t, id: t.trendId })),
    (t) => `参考 · ${t.title}`,
    (t) => `${t.summary} ${t.url}`,
  );
  for (const [key, label] of [
    ["name", "工程名称"],
    ["aspect", "画幅"],
    ["fps", "帧率"],
    ["mode", "创作模式"],
    ["style", "画面风格"],
    ["targetLanguages", "目标语言"],
    ["script", "剧本"],
  ] as const) {
    if (!same(before[key], after[key]))
      changes.push({
        target: label,
        before: display(before[key]),
        after: display(after[key]),
      });
  }
  return changes;
}
function display(value: unknown): string {
  if (value === undefined || value === "") return "未设置";
  if (typeof value === "string")
    return value === "edit"
      ? "素材剪辑"
      : value === "generate"
        ? "剧本生成"
        : value;
  if (Array.isArray(value)) return value.join("、");
  if (value && typeof value === "object" && "body" in value)
    return String(value.body);
  return JSON.stringify(value);
}

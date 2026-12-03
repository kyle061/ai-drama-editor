import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { buildPartialRenderPlan } from "./partial_render.mjs";

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = {
  name: "ai-drama-editor-motion-mcp",
  version: "0.3.0",
};

function validateTimelineShape(timeline) {
  const issues = [];
  if (!timeline || typeof timeline !== "object") {
    return [{ severity: "error", code: "schema_invalid", message: "timeline 必须是 JSON 对象" }];
  }
  const seen = new Set();
  const checkSeq = (trackName, items, overlapCheck) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item?.id) {
        issues.push({ severity: "error", code: "schema_invalid", track: trackName, message: `${trackName} 缺少 id` });
      } else if (seen.has(item.id)) {
        issues.push({ severity: "error", code: "duplicate_id", track: trackName, clipId: item.id, message: `重复 ID: ${item.id}` });
      }
      seen.add(item?.id);
      if (typeof item?.start !== "number" || typeof item?.end !== "number" || item.start < 0 || item.end <= item.start) {
        issues.push({ severity: "error", code: "invalid_range", track: trackName, clipId: item?.id, message: `${item?.id} 时间区间无效` });
      }
      if (timeline.durationSec && item?.end > timeline.durationSec + 0.001) {
        issues.push({ severity: "warning", code: "duration_overflow", track: trackName, clipId: item?.id, message: `${item?.id} 超出总时长 ${timeline.durationSec}s` });
      }
    }
    if (overlapCheck && items.length > 1) {
      const sorted = [...items].sort((a, b) => a.start - b.start);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].start < sorted[i - 1].end - 0.001) {
          issues.push({
            severity: "error",
            code: "track_overlap",
            track: trackName,
            clipId: sorted[i].id,
            message: `${sorted[i].id} (${sorted[i].start}s) 与 ${sorted[i - 1].id} (结束 ${sorted[i - 1].end}s) 重叠`,
          });
        }
      }
    }
  };
  checkSeq("motionTrack", timeline.motionTrack, true);
  checkSeq("mediaTrack", timeline.mediaTrack, true);
  checkSeq("subtitleTrack", timeline.subtitleTrack, false);
  checkSeq("audioTracks", timeline.audioTracks, false);
  return issues;
}

export const MCP_TOOLS = [
  {
    name: "get_timeline",
    description: "Read the current motion timeline.json and clip summary.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "validate_timeline",
    description: "Validate timeline.json for overlaps, invalid ranges, duplicate IDs, and duration overflow.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "patch_clip",
    description: "Incrementally update a single motion clip by ID without altering unrelated clips. Automatically creates a pre-edit snapshot.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: "Target clip ID in motionTrack" },
        label: { type: "string" },
        component: {
          type: "string",
          enum: ["TitleHook", "KeyPointCard", "DataCounter", "SplitCompare", "HighlightQuote", "PipOverlay", "TechFlowDiagram"],
        },
        start: { type: "number" },
        end: { type: "number" },
        props: { type: "object", description: "Partial props merged into clip.props" },
        sfx: { type: "object", description: "Optional SFX config {name, offsetMs, volume}" },
        reason: { type: "string", description: "Snapshot reason" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "add_clip",
    description: "Insert a new motion clip into motionTrack with automatic pre-edit snapshot and validation.",
    inputSchema: {
      type: "object",
      required: ["clip"],
      properties: {
        clip: { type: "object" },
        reason: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "delete_clip",
    description: "Delete a motion clip by ID (optionally rippling subsequent clips) with automatic pre-edit snapshot.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        ripple: { type: "boolean" },
        reason: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_snapshots",
    description: "List available version snapshots for rollback.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "restore_snapshot",
    description: "Roll back timeline.json to a previously saved snapshot ID.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "plan_partial_render",
    description: "Compute per-clip content hashes and report which segments are cached vs dirty for localized partial re-rendering.",
    inputSchema: {
      type: "object",
      properties: { cacheDir: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "run_qc",
    description: "Run automated pre-export safety & QC checks (gaps/black frames, overlaps, duration overflow, audio clipping risk) on timeline.json.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "mep_preview",
    description: "Dry-run validate a Motion Edit Protocol (mep/1.0) batch without modifying timeline.json.",
    inputSchema: {
      type: "object",
      required: ["batch"],
      properties: { batch: { type: "object" } },
      additionalProperties: false,
    },
  },
];

export function createMcpHandler({
  timelinePath = path.join(process.cwd(), "public", "workspace", "timeline.json"),
  historyDir = path.join(process.cwd(), ".motion", "history"),
  cacheDir = path.join(process.cwd(), ".motion", "segment-cache"),
  authorized = process.env.MOTION_MCP_AUTHORIZED !== "0",
} = {}) {
  const WRITE_TOOLS = new Set(["patch_clip", "add_clip", "delete_clip", "restore_snapshot"]);
  function assertAuthorized(toolName) {
    if (WRITE_TOOLS.has(toolName) && !authorized) {
      throw new Error(
        "MCP 写入未授权：请在工作台「外部 AI 协议桥接 & MCP 授权」中开启当前工程授权后再试。",
      );
    }
  }
  async function readTimeline() {
    const raw = await fsp.readFile(timelinePath, "utf8");
    return JSON.parse(raw);
  }

  async function saveSnapshot(timeline, reason) {
    await fsp.mkdir(historyDir, { recursive: true });
    const id = `v_${new Date().toISOString().replace(/[:.]/g, "-")}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      id,
      createdAt: new Date().toISOString(),
      reason,
      clipCount: Array.isArray(timeline?.motionTrack) ? timeline.motionTrack.length : 0,
      timeline,
    };
    await fsp.writeFile(path.join(historyDir, `${id}.json`), JSON.stringify(record, null, 2) + "\n");
    return { id: record.id, createdAt: record.createdAt, reason: record.reason, clipCount: record.clipCount };
  }

  async function writeTimelineAtomic(nextTimeline, reason) {
    if (fs.existsSync(timelinePath)) {
      const prev = await readTimeline();
      await saveSnapshot(prev, reason);
    }
    await fsp.mkdir(path.dirname(timelinePath), { recursive: true });
    const tmp = `${timelinePath}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(nextTimeline, null, 2) + "\n");
    await fsp.rename(tmp, timelinePath);
  }

  async function listSnapshots() {
    await fsp.mkdir(historyDir, { recursive: true });
    const files = (await fsp.readdir(historyDir)).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, 30);
    const out = [];
    for (const file of files) {
      const rec = JSON.parse(await fsp.readFile(path.join(historyDir, file), "utf8"));
      out.push({ id: rec.id, createdAt: rec.createdAt, reason: rec.reason, clipCount: rec.clipCount });
    }
    return out;
  }

  async function callTool(name, args = {}) {
    assertAuthorized(name);
    if (name === "get_timeline") {
      const timeline = await readTimeline();
      return {
        summary: {
          title: timeline.title,
          width: timeline.width,
          height: timeline.height,
          fps: timeline.fps,
          durationSec: timeline.durationSec,
          clips: (timeline.motionTrack || []).map((c) => ({
            id: c.id,
            component: c.component,
            start: c.start,
            end: c.end,
            label: c.label || c.id,
          })),
        },
        timeline,
      };
    }

    if (name === "validate_timeline") {
      const timeline = await readTimeline();
      const issues = validateTimelineShape(timeline);
      return { valid: !issues.some((i) => i.severity === "error"), issues };
    }

    if (name === "patch_clip") {
      const timeline = await readTimeline();
      const idx = (timeline.motionTrack || []).findIndex((c) => c.id === args.id);
      if (idx < 0) throw new Error(`Clip not found: ${args.id}`);
      const current = timeline.motionTrack[idx];
      const updated = {
        ...current,
        ...(args.label !== undefined ? { label: args.label } : {}),
        ...(args.component !== undefined ? { component: args.component } : {}),
        ...(args.start !== undefined ? { start: Number(args.start) } : {}),
        ...(args.end !== undefined ? { end: Number(args.end) } : {}),
        ...(args.sfx !== undefined ? { sfx: args.sfx } : {}),
        ...(args.props && typeof args.props === "object"
          ? { props: { ...(current.props || {}), ...args.props } }
          : {}),
      };
      const nextTrack = [...timeline.motionTrack];
      nextTrack[idx] = updated;
      const maxEnd = Math.max(timeline.durationSec || 0, ...nextTrack.map((c) => c.end));
      const nextTimeline = { ...timeline, durationSec: Number(maxEnd.toFixed(3)), motionTrack: nextTrack };
      const issues = validateTimelineShape(nextTimeline);
      const errors = issues.filter((i) => i.severity === "error");
      if (errors.length > 0) {
        throw new Error(`Validation failed: ${errors.map((e) => e.message).join("; ")}`);
      }
      await writeTimelineAtomic(nextTimeline, args.reason || `MCP patch_clip ${args.id}`);
      return { ok: true, clip: updated, issues };
    }

    if (name === "add_clip") {
      const timeline = await readTimeline();
      const clip = args.clip;
      if (!clip || !clip.id || !clip.component) {
        throw new Error("clip must include id and component");
      }
      const nextTrack = [...(timeline.motionTrack || []), clip].sort((a, b) => a.start - b.start);
      const maxEnd = Math.max(timeline.durationSec || 0, ...nextTrack.map((c) => c.end));
      const nextTimeline = { ...timeline, durationSec: Number(maxEnd.toFixed(3)), motionTrack: nextTrack };
      const issues = validateTimelineShape(nextTimeline);
      const errors = issues.filter((i) => i.severity === "error");
      if (errors.length > 0) {
        throw new Error(`Validation failed: ${errors.map((e) => e.message).join("; ")}`);
      }
      await writeTimelineAtomic(nextTimeline, args.reason || `MCP add_clip ${clip.id}`);
      return { ok: true, clip, totalClips: nextTrack.length };
    }

    if (name === "delete_clip") {
      const timeline = await readTimeline();
      const target = (timeline.motionTrack || []).find((c) => c.id === args.id);
      if (!target) throw new Error(`Clip not found: ${args.id}`);
      const delta = target.end - target.start;
      let nextTrack = (timeline.motionTrack || []).filter((c) => c.id !== args.id);
      if (args.ripple) {
        nextTrack = nextTrack.map((c) =>
          c.start >= target.end
            ? { ...c, start: Number((c.start - delta).toFixed(3)), end: Number((c.end - delta).toFixed(3)) }
            : c,
        );
      }
      const maxEnd = Math.max(1, ...nextTrack.map((c) => c.end));
      const nextTimeline = { ...timeline, durationSec: Number(maxEnd.toFixed(3)), motionTrack: nextTrack };
      await writeTimelineAtomic(nextTimeline, args.reason || `MCP delete_clip ${args.id}`);
      return { ok: true, deletedId: args.id, ripple: Boolean(args.ripple), remainingClips: nextTrack.length };
    }

    if (name === "list_snapshots") {
      return { snapshots: await listSnapshots() };
    }

    if (name === "restore_snapshot") {
      const safeId = String(args.id || "").replace(/[^a-zA-Z0-9_-]/g, "");
      const rec = JSON.parse(await fsp.readFile(path.join(historyDir, `${safeId}.json`), "utf8"));
      await writeTimelineAtomic(rec.timeline, `MCP restore_snapshot ${safeId}`);
      return { ok: true, restoredId: safeId, clipCount: rec.clipCount };
    }

    if (name === "plan_partial_render") {
      const timeline = await readTimeline();
      return buildPartialRenderPlan(timeline, args.cacheDir || cacheDir);
    }

    if (name === "run_qc") {
      const timeline = await readTimeline();
      const issues = validateTimelineShape(timeline);
      const blockers = issues.filter((i) => i.severity === "error");
      const sorted = [...(timeline.motionTrack || [])].sort((a, b) => a.start - b.start);
      const gaps = [];
      let cursor = 0;
      for (const c of sorted) {
        if (c.start - cursor >= 0.25) {
          gaps.push({ start: Number(cursor.toFixed(2)), end: Number(c.start.toFixed(2)) });
        }
        cursor = Math.max(cursor, c.end);
      }
      const loudAudio = (timeline.audioTracks || []).filter((a) => (a.volume ?? 1) > 1.4);
      return {
        canExportSafely: blockers.length === 0,
        blockers,
        gaps,
        loudAudioIds: loudAudio.map((a) => a.id),
        issues,
      };
    }

    if (name === "mep_preview") {
      const timeline = await readTimeline();
      const batch = args.batch;
      if (!batch || batch.protocolVersion !== "mep/1.0" || !Array.isArray(batch.ops)) {
        return { ok: false, error: "Invalid MEP/1.0 batch structure" };
      }
      const issues = validateTimelineShape(timeline);
      return {
        ok: true,
        opCount: batch.ops.length,
        reason: batch.reason || "",
        currentIssues: issues,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  }

  return async function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return null;
    const { id, method, params } = msg;

    if (method === "notifications/initialized") return null;
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {}, resources: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
    }

    if (method === "tools/call") {
      try {
        const payload = await callTool(params?.name, params?.arguments || {});
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          },
        };
      }
    }

    if (method === "resources/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          resources: [
            { uri: "motion://timeline", name: "Current Motion Timeline", mimeType: "application/json" },
            { uri: "motion://snapshots", name: "Motion Version Snapshots", mimeType: "application/json" },
          ],
        },
      };
    }

    if (method === "resources/read") {
      const uri = params?.uri;
      if (uri === "motion://timeline") {
        const timeline = await readTimeline();
        return {
          jsonrpc: "2.0",
          id,
          result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(timeline, null, 2) }] },
        };
      }
      if (uri === "motion://snapshots") {
        const snapshots = await listSnapshots();
        return {
          jsonrpc: "2.0",
          id,
          result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(snapshots, null, 2) }] },
        };
      }
      return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown resource: ${uri}` } };
    }

    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  };
}

function startStdioServer() {
  const args = process.argv.slice(2);
  const tlIdx = args.indexOf("--timeline");
  const timelinePath =
    tlIdx >= 0 && args[tlIdx + 1]
      ? path.resolve(args[tlIdx + 1])
      : path.join(process.cwd(), "public", "workspace", "timeline.json");

  const handle = createMcpHandler({ timelinePath });
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const reply = await handle(msg);
      if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
    } catch (err) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },
        }) + "\n",
      );
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startStdioServer();
}

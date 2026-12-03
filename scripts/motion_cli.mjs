import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const defaultTimelinePath = path.join(
  root,
  "public",
  "workspace",
  "timeline.json",
);
const historyDir = path.join(root, ".motion", "history");

function validateShape(timeline) {
  const issues = [];
  if (!timeline || typeof timeline !== "object") {
    return [
      {
        severity: "error",
        code: "schema_invalid",
        message: "timeline 必须是 JSON 对象",
      },
    ];
  }
  const seen = new Set();
  const checkSeq = (trackName, items, overlapCheck) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item.id) {
        issues.push({
          severity: "error",
          code: "schema_invalid",
          track: trackName,
          message: `${trackName} 存在缺少 id 的片段`,
        });
      } else if (seen.has(item.id)) {
        issues.push({
          severity: "error",
          code: "duplicate_id",
          track: trackName,
          clipId: item.id,
          message: `重复片段 ID: ${item.id}`,
        });
      }
      seen.add(item.id);
      if (
        typeof item.start !== "number" ||
        typeof item.end !== "number" ||
        item.start < 0 ||
        item.end <= item.start
      ) {
        issues.push({
          severity: "error",
          code: "invalid_range",
          track: trackName,
          clipId: item.id,
          message: `${item.id} 时间区间无效 (${item.start} - ${item.end})`,
        });
      }
      if (timeline.durationSec && item.end > timeline.durationSec + 0.001) {
        issues.push({
          severity: "warning",
          code: "duration_overflow",
          track: trackName,
          clipId: item.id,
          message: `${item.id} 结束时间 ${item.end}s 超出总时长 ${timeline.durationSec}s`,
        });
      }
      if (item.src && !String(item.src).startsWith("http")) {
        const assetPath = path.resolve(
          root,
          "public",
          "workspace",
          String(item.src).replace(/^\//, ""),
        );
        const directPath = path.resolve(root, String(item.src));
        if (!fs.existsSync(assetPath) && !fs.existsSync(directPath)) {
          issues.push({
            severity: "error",
            code: "missing_asset",
            track: trackName,
            clipId: item.id,
            message: `素材文件缺失: ${item.src}`,
          });
        }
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

function alignSequential(clips) {
  const sorted = [...(clips || [])].sort((a, b) => a.start - b.start);
  let cursor = 0;
  return sorted.map((clip) => {
    const dur = Math.max(0.2, clip.end - clip.start);
    const start = Number(Math.max(0, Math.max(cursor, clip.start)).toFixed(3));
    const end = Number((start + dur).toFixed(3));
    cursor = end;
    return { ...clip, start, end };
  });
}

export async function createSnapshot(timelinePath, reason = "CLI 手动快照") {
  await fsp.mkdir(historyDir, { recursive: true });
  const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const id = `v_${ts}`;
  const record = {
    id,
    createdAt: new Date().toISOString(),
    reason,
    clipCount: Array.isArray(timeline.motionTrack)
      ? timeline.motionTrack.length
      : 0,
    timeline,
  };
  await fsp.writeFile(
    path.join(historyDir, `${id}.json`),
    JSON.stringify(record, null, 2) + "\n",
  );
  return record;
}

export async function listSnapshots() {
  await fsp.mkdir(historyDir, { recursive: true });
  const files = (await fsp.readdir(historyDir))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse();
  const entries = [];
  for (const f of files) {
    const data = JSON.parse(
      await fsp.readFile(path.join(historyDir, f), "utf8"),
    );
    entries.push({
      id: data.id,
      createdAt: data.createdAt,
      reason: data.reason,
      clipCount: data.clipCount,
    });
  }
  return entries;
}

export async function restoreSnapshot(id, timelinePath = defaultTimelinePath) {
  const safeId = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const target = path.join(historyDir, `${safeId}.json`);
  const record = JSON.parse(await fsp.readFile(target, "utf8"));
  if (fs.existsSync(timelinePath)) {
    await createSnapshot(timelinePath, `回滚至 ${safeId} 前自动备份`);
  }
  await fsp.writeFile(
    timelinePath,
    JSON.stringify(record.timeline, null, 2) + "\n",
  );
  return record;
}

export function diffTimelines(a, b) {
  const aMap = new Map((a.motionTrack || []).map((c) => [c.id, c]));
  const bMap = new Map((b.motionTrack || []).map((c) => [c.id, c]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [id, clip] of bMap) {
    if (!aMap.has(id)) added.push(id);
    else if (JSON.stringify(aMap.get(id)) !== JSON.stringify(clip)) {
      changed.push(id);
    }
  }
  for (const id of aMap.keys()) {
    if (!bMap.has(id)) removed.push(id);
  }
  return { added, removed, changed };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const timelineArgIdx = args.indexOf("--timeline");
  const timelinePath =
    timelineArgIdx >= 0 && args[timelineArgIdx + 1]
      ? path.resolve(args[timelineArgIdx + 1])
      : defaultTimelinePath;

  if (cmd === "validate") {
    const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));
    let issues = validateShape(timeline);
    if (args.includes("--fix") && issues.length > 0) {
      await createSnapshot(timelinePath, "自动修复时间轴前备份");
      const fixed = {
        ...timeline,
        motionTrack: alignSequential(timeline.motionTrack),
        mediaTrack: alignSequential(timeline.mediaTrack),
      };
      const maxEnd = Math.max(
        fixed.durationSec || 0,
        ...fixed.motionTrack.map((c) => c.end),
        ...fixed.mediaTrack.map((c) => c.end),
      );
      fixed.durationSec = Number(maxEnd.toFixed(3));
      await fsp.writeFile(timelinePath, JSON.stringify(fixed, null, 2) + "\n");
      issues = validateShape(fixed);
      console.log("已自动对齐修复时间轴。");
    }
    if (issues.length) {
      console.error(JSON.stringify(issues, null, 2));
      process.exit(issues.some((i) => i.severity === "error") ? 1 : 0);
    }
    console.log("✓ timeline.json 校验通过（0 冲突）");
    return;
  }

  if (cmd === "snapshot") {
    const rec = await createSnapshot(
      timelinePath,
      args.join(" ") || "CLI 手动快照",
    );
    console.log(`✓ 已保存快照: ${rec.id} (${rec.clipCount} 个镜头)`);
    return;
  }

  if (cmd === "snapshots") {
    const list = await listSnapshots();
    console.log(JSON.stringify(list, null, 2));
    return;
  }

  if (cmd === "rollback") {
    const id = args[0];
    if (!id) throw new Error("请提供快照 ID");
    const rec = await restoreSnapshot(id, timelinePath);
    console.log(`✓ 已回滚至快照 ${rec.id}`);
    return;
  }

  if (cmd === "diff") {
    const [idA, idB] = args;
    if (!idA || !idB) throw new Error("用法: diff <idA> <idB>");
    const a = JSON.parse(
      await fsp.readFile(path.join(historyDir, `${idA}.json`), "utf8"),
    );
    const b = JSON.parse(
      await fsp.readFile(path.join(historyDir, `${idB}.json`), "utf8"),
    );
    console.log(JSON.stringify(diffTimelines(a.timeline, b.timeline), null, 2));
    return;
  }

  console.log(
    "用法: node scripts/motion_cli.mjs <validate [--fix]|snapshot [reason]|snapshots|rollback <id>|diff <idA> <idB>>",
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

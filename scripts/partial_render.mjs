import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const defaultTimelinePath = path.join(root, "public", "workspace", "timeline.json");
const defaultCacheDir = path.join(root, ".motion", "segment-cache");

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

export function computeSegmentHash(clip, timeline) {
  const durationSec = Number(((clip.end || 0) - (clip.start || 0)).toFixed(3));
  const overlappingSubtitles = (timeline.subtitleTrack || [])
    .filter((s) => s.end > clip.start && s.start < clip.end)
    .map((s) => ({
      relStart: Number((s.start - clip.start).toFixed(3)),
      relEnd: Number((s.end - clip.start).toFixed(3)),
      text: s.text,
      highlightWords: s.highlightWords || [],
    }));
  const overlappingMedia = (timeline.mediaTrack || [])
    .filter((m) => m.end > clip.start && m.start < clip.end)
    .map((m) => ({
      type: m.type,
      src: m.src,
      opacity: m.opacity ?? 1,
      sourceStart: Number((m.sourceStart || 0).toFixed(3)),
      relStart: Number((m.start - clip.start).toFixed(3)),
      relEnd: Number((m.end - clip.start).toFixed(3)),
    }));
  const overlappingAudio = (timeline.audioTracks || [])
    .filter((a) => a.end > clip.start && a.start < clip.end)
    .map((a) => ({
      role: a.role,
      src: a.src,
      volume: a.volume ?? 1,
      sourceStart: Number((a.sourceStart || 0).toFixed(3)),
      relStart: Number((a.start - clip.start).toFixed(3)),
      relEnd: Number((a.end - clip.start).toFixed(3)),
    }));

  const payload = {
    version: "seg-v2",
    width: timeline.width || 1080,
    height: timeline.height || 1920,
    fps: timeline.fps || 30,
    theme: timeline.theme || "apple-pro-dark",
    component: clip.component,
    durationSec,
    props: clip.props || {},
    subtitles: overlappingSubtitles,
    media: overlappingMedia,
    audio: overlappingAudio,
  };
  return crypto.createHash("sha256").update(stableStringify(payload)).digest("hex").slice(0, 20);
}

export function buildPartialRenderPlan(timeline, cacheDir = defaultCacheDir) {
  const clips = [...(timeline.motionTrack || [])].sort((a, b) => a.start - b.start);
  const segments = clips.map((clip) => {
    const hash = computeSegmentHash(clip, timeline);
    const cacheFile = path.join(cacheDir, `${clip.id}_${hash}.mp4`);
    const cached = fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 0;
    return {
      id: clip.id,
      component: clip.component,
      start: clip.start,
      end: clip.end,
      durationSec: Number((clip.end - clip.start).toFixed(3)),
      hash,
      cacheFile,
      status: cached ? "cached" : "dirty",
    };
  });

  const cachedCount = segments.filter((s) => s.status === "cached").length;
  const dirtyCount = segments.length - cachedCount;
  const cacheHitRatio = segments.length > 0 ? Number((cachedCount / segments.length).toFixed(3)) : 0;
  const totalSec = segments.reduce((acc, s) => acc + s.durationSec, 0);
  const dirtySec = segments.filter((s) => s.status === "dirty").reduce((acc, s) => acc + s.durationSec, 0);
  const estimatedSpeedup =
    dirtySec > 0 && totalSec > 0 ? Number((totalSec / dirtySec).toFixed(2)) : segments.length > 0 ? 10 : 1;

  const concatListText = segments
    .map((s) => `file '${s.cacheFile.replace(/'/g, "'\\''")}'`)
    .join("\n") + (segments.length ? "\n" : "");

  return {
    totalSegments: segments.length,
    cachedCount,
    dirtyCount,
    cacheHitRatio,
    estimatedSpeedup,
    cacheDir,
    segments,
    concatListText,
  };
}

export async function writeConcatManifest(plan, manifestPath) {
  await fsp.mkdir(path.dirname(manifestPath), { recursive: true });
  await fsp.writeFile(manifestPath, plan.concatListText, "utf8");
  return manifestPath;
}

export function buildConcatFfmpegArgs({ concatFile, outPath }) {
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatFile,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outPath,
  ];
}

export async function pruneUnusedSegments(timeline, cacheDir = defaultCacheDir) {
  if (!fs.existsSync(cacheDir)) return { removed: 0 };
  const plan = buildPartialRenderPlan(timeline, cacheDir);
  const activeNames = new Set(plan.segments.map((s) => path.basename(s.cacheFile)));
  const files = await fsp.readdir(cacheDir);
  let removed = 0;
  for (const file of files) {
    if (file.endsWith(".mp4") && !activeNames.has(file)) {
      await fsp.unlink(path.join(cacheDir, file));
      removed++;
    }
  }
  return { removed };
}

async function main() {
  const [cmd = "plan", ...args] = process.argv.slice(2);
  const tlIdx = args.indexOf("--timeline");
  const timelinePath =
    tlIdx >= 0 && args[tlIdx + 1] ? path.resolve(args[tlIdx + 1]) : defaultTimelinePath;
  const timeline = JSON.parse(await fsp.readFile(timelinePath, "utf8"));

  if (cmd === "plan") {
    const plan = buildPartialRenderPlan(timeline, defaultCacheDir);
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  if (cmd === "clean") {
    const res = await pruneUnusedSegments(timeline, defaultCacheDir);
    console.log(`✓ 已清理过期分片缓存: ${res.removed} 个`);
    return;
  }
  console.log("用法: node scripts/partial_render.mjs <plan|clean> [--timeline path]");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

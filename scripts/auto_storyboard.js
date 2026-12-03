import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createSnapshot } from "./motion_cli.mjs";

const root = process.cwd();
const defaultTranscript = path.join(
  root,
  "public",
  "workspace",
  "transcript.json",
);
const defaultTimeline = path.join(root, "public", "workspace", "timeline.json");

export function distillHeadline(text, maxChars = 10) {
  const clean = String(text || "")
    .replace(/[，。！？、；：“”"'‘’（）()【】\[\]\s]+/g, " ")
    .trim();
  const clauses = clean.split(" ").filter(Boolean);
  const candidate =
    clauses.find((c) => c.length >= 3) || clean.replace(/\s+/g, "");
  const chars = Array.from(candidate);
  return chars.slice(0, maxChars).join("");
}

export function groupSegmentsIntoBeats(
  segments,
  targetMinSec = 3,
  targetMaxSec = 5,
) {
  const beats = [];
  let bucket = [];
  for (const seg of segments || []) {
    if (!bucket.length) {
      bucket.push(seg);
      continue;
    }
    const start = bucket[0].start;
    const prevEnd = bucket[bucket.length - 1].end;
    const pause = seg.start - prevEnd;
    const nextDur = seg.end - start;
    if (
      nextDur > targetMaxSec ||
      (prevEnd - start >= targetMinSec && pause >= 0.25)
    ) {
      beats.push({
        start: bucket[0].start,
        end: prevEnd,
        text: bucket.map((s) => s.text).join(" "),
        segments: bucket,
      });
      bucket = [seg];
    } else {
      bucket.push(seg);
    }
  }
  if (bucket.length) {
    beats.push({
      start: bucket[0].start,
      end: bucket[bucket.length - 1].end,
      text: bucket.map((s) => s.text).join(" "),
      segments: bucket,
    });
  }
  return beats;
}

export function pickComponentForBeat(beat, index, total) {
  const text = beat.text || "";
  if (index === 0) return { component: "TitleHook", sfx: "whoosh" };

  const numMatch = text.match(/(\d+(?:\.\d+)?)\s*(%|倍|x|万|亿|秒|分钟)/i);
  if (numMatch) return { component: "DataCounter", sfx: "ding", numMatch };

  if (/对比|但是|传统|之前|现在|替代|vs/i.test(text)) {
    return { component: "SplitCompare", sfx: "swoosh" };
  }

  if (/金句|本质|真正|记住|核心|总结|所以/i.test(text) || index === total - 1) {
    return { component: "HighlightQuote", sfx: "tap" };
  }

  if (/演示|点击|复制|参数|界面|画中画|聚焦|代码/i.test(text)) {
    return { component: "PipOverlay", sfx: "pop" };
  }

  return { component: "KeyPointCard", sfx: "pop" };
}

export function buildStoryboardTimeline(transcript, existing = {}) {
  const beats = groupSegmentsIntoBeats(transcript.segments || []);
  let cursor = 0;
  const motionTrack = beats.map((beat, idx) => {
    const start = Number(Math.max(cursor, beat.start).toFixed(3));
    const rawDur = Math.max(3, Math.min(5, beat.end - start));
    const end = Number(
      (idx === beats.length - 1
        ? Math.max(beat.end, start + rawDur)
        : Math.max(beat.end, start + 2.5)
      ).toFixed(3),
    );
    cursor = end;

    const headline = distillHeadline(beat.text, 10) || `核心要点 ${idx + 1}`;
    const choice = pickComponentForBeat(beat, idx, beats.length);
    const id = `shot_auto_${String(idx + 1).padStart(2, "0")}`;

    let props;
    switch (choice.component) {
      case "TitleHook":
        props = {
          title: headline,
          subtitle: beat.text.slice(0, 42),
          highlight: headline.slice(0, Math.min(5, headline.length)),
          badge: "AI AUTO STORYBOARD",
          fontSize: 64,
          accentColor: "#0a84ff",
          highlightColor: "#ffd60a",
          shake: true,
        };
        break;
      case "DataCounter": {
        const val = Number(choice.numMatch?.[1] || 88);
        const unit = choice.numMatch?.[2] || "%";
        props = {
          headline,
          caption: beat.text.slice(0, 48),
          accentColor: "#30d158",
          layout: "bars",
          metrics: [
            {
              label: headline,
              from: 0,
              to: val,
              unit,
              prefix: "",
              decimals: Number.isInteger(val) ? 0 : 1,
              progress: Math.min(100, Math.max(25, val)),
            },
          ],
        };
        break;
      }
      case "SplitCompare":
        props = {
          headline,
          direction: "vertical",
          before: {
            badge: "传统方式",
            title: "耗时繁琐",
            points: ["重复手工对齐"],
            accentColor: "#ff453a",
          },
          after: {
            badge: "AI 方案",
            title: headline,
            points: [beat.text.slice(0, 32)],
            accentColor: "#30d158",
          },
        };
        break;
      case "HighlightQuote":
        props = {
          quote: String(beat.text || "").slice(0, 200),
          speaker: String(existing.title || "AI Motion Studio").slice(0, 40),
          keywords: [headline].filter(Boolean),
          accentColor: "#ffd60a",
          fontSize: 44,
        };
        break;
      case "PipOverlay":
        props = {
          title: headline,
          caption: beat.text.slice(0, 56),
          mediaSrc: "",
          mediaType: "demo",
          cornerRadius: 18,
          zoomFocus: { x: 0.5, y: 0.45, scale: 1.32 },
          calloutBox: {
            x: 16,
            y: 26,
            width: 68,
            height: 34,
            label: headline,
          },
          accentColor: "#0a84ff",
        };
        break;
      case "KeyPointCard":
      default:
        props = {
          index: String(idx + 1).padStart(2, "0"),
          title: headline,
          description: String(beat.text || "").slice(0, 180),
          icon: "sparkles",
          accentColor: "#64d2ff",
          glassOpacity: 0.75,
        };
        break;
    }

    return {
      id,
      label: `${headline} (${choice.component})`.slice(0, 60),
      start,
      end,
      component: choice.component,
      sfx: { name: choice.sfx, offsetMs: 0, volume: 0.85 },
      props,
    };
  });

  const subtitleTrack = (transcript.segments || []).map((s, idx) => ({
    id: s.id || `sub_${idx + 1}`,
    start: s.start,
    end: s.end,
    text: s.text,
    highlightWords: [distillHeadline(s.text, 6)].filter(Boolean),
  }));

  const durationSec = Number(
    Math.max(
      transcript.durationSec || 0,
      ...motionTrack.map((c) => c.end),
      ...subtitleTrack.map((s) => s.end),
      4,
    ).toFixed(3),
  );

  return {
    version: "1.0",
    title: existing.title || "AI 自动分镜工程",
    width: existing.width || 1080,
    height: existing.height || 1920,
    fps: existing.fps || 30,
    durationSec,
    theme: existing.theme || "apple-pro-dark",
    audioTracks: existing.audioTracks || [],
    mediaTrack: existing.mediaTrack || [],
    subtitleTrack,
    motionTrack,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const trIdx = args.indexOf("--transcript");
  const outIdx = args.indexOf("--out");
  const transcriptPath =
    trIdx >= 0 && args[trIdx + 1]
      ? path.resolve(args[trIdx + 1])
      : defaultTranscript;
  const outPath =
    outIdx >= 0 && args[outIdx + 1]
      ? path.resolve(args[outIdx + 1])
      : defaultTimeline;

  const transcript = JSON.parse(await fsp.readFile(transcriptPath, "utf8"));
  const existing = fs.existsSync(outPath)
    ? JSON.parse(await fsp.readFile(outPath, "utf8"))
    : {};
  if (fs.existsSync(outPath)) {
    await createSnapshot(outPath, "auto_storyboard 重排前自动快照");
  }
  const timeline = buildStoryboardTimeline(transcript, existing);
  await fsp.writeFile(outPath, JSON.stringify(timeline, null, 2) + "\n");
  console.log(
    `✓ auto_storyboard 已生成 ${timeline.motionTrack.length} 个 3–5 秒分镜，总时长 ${timeline.durationSec}s -> ${path.relative(root, outPath)}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

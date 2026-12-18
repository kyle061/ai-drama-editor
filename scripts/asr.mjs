import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const defaultOut = path.join(root, "public", "workspace", "transcript.json");

function parseSrtTime(stamp) {
  const m = stamp.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return (
    Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000
  );
}

export function parseSrtOrVtt(content) {
  const blocks = content
    .replace(/\r/g, "")
    .trim()
    .split(/\n\s*\n/);
  const segments = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .filter((l) => l.trim() && l.trim() !== "WEBVTT");
    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx < 0) continue;
    const [rawStart, rawEnd] = lines[timeLineIdx].split("-->");
    const start = Number(parseSrtTime(rawStart).toFixed(3));
    const end = Number(parseSrtTime(rawEnd.trim().split(/\s+/)[0]).toFixed(3));
    const text = lines
      .slice(timeLineIdx + 1)
      .join(" ")
      .trim();
    if (!text || end <= start) continue;
    segments.push({
      id: `seg_${segments.length + 1}`,
      start,
      end,
      text,
    });
  }
  return segments;
}

async function transcribeWithOpenAICompatible(
  audioPath,
  apiUrl,
  apiKey,
  model,
) {
  const form = new FormData();
  const buf = await fsp.readFile(audioPath);
  form.append("file", new Blob([buf]), path.basename(audioPath));
  form.append("model", model || "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");

  const res = await fetch(`${apiUrl.replace(/\/$/, "")}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`ASR 接口返回 ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  const segments = (data.segments || []).map((seg, idx) => ({
    id: `seg_${idx + 1}`,
    start: Number((seg.start ?? 0).toFixed(3)),
    end: Number((seg.end ?? 0).toFixed(3)),
    text: String(seg.text || "").trim(),
  }));
  return {
    language: data.language || "zh",
    durationSec: Number(
      (data.duration || segments.at(-1)?.end || 0).toFixed(3),
    ),
    source: path.basename(audioPath),
    segments,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf("--input");
  const outIdx = args.indexOf("--out");
  const inputPath =
    inputIdx >= 0 && args[inputIdx + 1]
      ? path.resolve(args[inputIdx + 1])
      : null;
  const outPath =
    outIdx >= 0 && args[outIdx + 1]
      ? path.resolve(args[outIdx + 1])
      : defaultOut;

  let transcript;
  if (inputPath && /\.(srt|vtt)$/i.test(inputPath)) {
    const raw = await fsp.readFile(inputPath, "utf8");
    const segments = parseSrtOrVtt(raw);
    transcript = {
      language: "zh",
      durationSec: segments.at(-1)?.end || 0,
      source: path.basename(inputPath),
      segments,
    };
  } else if (inputPath && fs.existsSync(inputPath)) {
    const apiKey = process.env.OPENAI_API_KEY || process.env.ASR_API_KEY;
    const apiUrl =
      process.env.OPENAI_BASE_URL ||
      process.env.ASR_BASE_URL ||
      "https://api.openai.com/v1";
    if (!apiKey) {
      throw new Error(
        "检测到音频/视频输入，但未配置 OPENAI_API_KEY / ASR_API_KEY，且未提供 .srt/.vtt 字幕文件。",
      );
    }
    transcript = await transcribeWithOpenAICompatible(
      inputPath,
      apiUrl,
      apiKey,
      process.env.ASR_MODEL || "whisper-1",
    );
  } else {
    // Derive standardized transcript.json from current workspace timeline subtitles if no media passed
    const tlPath = path.join(root, "public", "workspace", "timeline.json");
    const tl = JSON.parse(await fsp.readFile(tlPath, "utf8"));
    const segments = (tl.subtitleTrack || []).map((s, idx) => ({
      id: `seg_${idx + 1}`,
      start: s.start,
      end: s.end,
      text: s.text,
    }));
    transcript = {
      language: "zh",
      durationSec: tl.durationSec || segments.at(-1)?.end || 0,
      source: "timeline.json",
      segments,
    };
  }

  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  await fsp.writeFile(outPath, JSON.stringify(transcript, null, 2) + "\n");
  console.log(
    `✓ 已生成转写时间戳 ${path.relative(root, outPath)}（${transcript.segments.length} 段）`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

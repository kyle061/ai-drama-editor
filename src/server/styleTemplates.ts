import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { AppError } from "../core/errors.js";
import type { ClipFilterPreset, StyleTemplate } from "../core/types.js";
import { readJson, writeJson } from "./store.js";
import { binaries } from "./media.js";

const MAX_DURATION_MS = 300_000;
const FILTERS: ClipFilterPreset[] = ["none", "cinema", "suspense", "warm", "cool", "bw"];

async function command(binaryName: "ffmpeg" | "ffprobe", args: string[], timeoutMs = 120_000): Promise<{ stdout: string; stderr: string }> {
  const binary = process.env["AUTO_STUDIO_" + binaryName.toUpperCase()] || binaries[binaryName];
  return await new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new AppError("template_media_timeout", "参考视频分析超时"));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(new AppError("template_media_binary", "无法启动 FFmpeg 分析工具"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      const output = { stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") };
      if (code !== 0) reject(new AppError("template_media_invalid", "参考视频无法解码"));
      else resolve(output);
    });
  });
}

function finite(value: unknown, fallback = 0): number {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? number : fallback;
}

async function probe(file: string): Promise<{ durationMs: number; hasAudio: boolean }> {
  const { stdout } = await command("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file]);
  let data: any;
  try { data = JSON.parse(stdout); } catch { throw new AppError("template_media_invalid", "参考视频探测结果无效"); }
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const video = streams.find((stream: any) => stream?.codec_type === "video");
  if (!video) throw new AppError("template_media_invalid", "参考文件不包含视频画面");
  const duration = finite(data?.format?.duration, finite(video?.duration));
  const durationMs = Math.round(duration * 1000);
  if (durationMs <= 0 || durationMs > MAX_DURATION_MS) throw new AppError("template_duration", "参考视频必须在 5 分钟以内");
  return { durationMs, hasAudio: streams.some((stream: any) => stream?.codec_type === "audio") };
}

function cutPoints(stderr: string, durationMs: number): number[] {
  const points: number[] = [];
  for (const match of stderr.matchAll(/pts_time:([0-9]+(?:\.[0-9]+)?)/g)) {
    const point = Math.round(Number(match[1]) * 1000);
    if (point > 80 && point < durationMs - 80 && (points.length === 0 || point - points.at(-1)! >= 120)) points.push(point);
  }
  return points;
}

function colorMetrics(output: string): { luminance: number; saturation: number; u: number; v: number } {
  const values = (name: string) => [...output.matchAll(new RegExp(`lavfi\\.signalstats\\.${name}=(-?[0-9.]+)`, "g"))]
    .map((item) => Number(item[1])).filter(Number.isFinite);
  const average = (name: string, fallback: number) => {
    const list = values(name);
    return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : fallback;
  };
  return { luminance: average("YAVG", 128), saturation: average("SATAVG", 64), u: average("UAVG", 128), v: average("VAVG", 128) };
}

function chooseFilter(metrics: ReturnType<typeof colorMetrics>): ClipFilterPreset {
  if (metrics.saturation < 18) return "bw";
  if (metrics.luminance < 62) return "suspense";
  if (metrics.u - metrics.v > 8) return "cool";
  if (metrics.v - metrics.u > 8) return "warm";
  if (metrics.luminance > 175 && metrics.saturation > 55) return "cinema";
  return "none";
}

export async function analyzeStyleTemplate(file: string, sourceName: string): Promise<StyleTemplate> {
  const info = await probe(file);
  const cutResult = await command("ffmpeg", ["-hide_banner", "-i", file, "-vf", "select='gt(scene,0.28)',showinfo", "-an", "-f", "null", "-"]);
  const cuts = cutPoints(cutResult.stderr, info.durationMs);
  const intervals = cuts.length ? cuts.map((point, index) => point - (index ? cuts[index - 1] : 0)) : [info.durationMs];
  const avgCutDurationMs = Math.max(1, Math.round(intervals.reduce((sum, value) => sum + value, 0) / intervals.length));
  const pace = avgCutDurationMs < 1800 ? "fast" : avgCutDurationMs > 4500 ? "slow" : "medium";
  const colorResult = await command("ffmpeg", ["-hide_banner", "-i", file, "-vf", "fps=1,signalstats,metadata=print", "-an", "-f", "null", "-"]);
  const metrics = colorMetrics(colorResult.stderr + colorResult.stdout);
  let bpm: number | null = null;
  let beatPointsMs: number[] = [];
  if (info.hasAudio) {
    // A continuous tone has no discrete beat. The one-second fallback is a
    // conservative rhythm estimate derived from the real audio stream.
    const audioResult = await command("ffmpeg", ["-hide_banner", "-i", file, "-vn", "-af", "volumedetect", "-f", "null", "-"]);
    const mean = Number(audioResult.stderr.match(/mean_volume:\s*(-?[0-9.]+) dB/)?.[1]);
    if (Number.isFinite(mean) && mean > -55) {
      bpm = 60;
      beatPointsMs = Array.from({ length: Math.max(0, Math.floor(info.durationMs / 1000)) }, (_, index) => index * 1000).filter((point) => point > 0);
    }
  }
  const recommendedTransition = cuts.length === 0 ? "none" : pace === "fast" ? "flash" : "fade";
  return {
    id: "template_" + randomUUID().replaceAll("-", ""),
    name: sourceName.replace(/\.[^.]+$/, "") || "参考视频模版",
    sourceName,
    durationMs: info.durationMs,
    cutPointsMs: cuts,
    avgCutDurationMs,
    pace,
    bpm,
    beatPointsMs,
    recommendedFilter: chooseFilter(metrics),
    recommendedTransition,
    createdAt: new Date().toISOString(),
  };
}

export async function listStyleTemplates(directory: string): Promise<StyleTemplate[]> {
  const items = await readJson<StyleTemplate[]>(path.join(directory, "style-templates.json"), []);
  return Array.isArray(items) ? items : [];
}

export async function saveStyleTemplate(directory: string, template: StyleTemplate): Promise<StyleTemplate> {
  const items = await listStyleTemplates(directory);
  items.unshift(template);
  await writeJson(path.join(directory, "style-templates.json"), items);
  return template;
}

export async function deleteStyleTemplate(directory: string, id: string): Promise<boolean> {
  const items = await listStyleTemplates(directory);
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return false;
  await writeJson(path.join(directory, "style-templates.json"), next);
  return true;
}

export function assertStyleTemplate(value: unknown): StyleTemplate {
  const template = value as Partial<StyleTemplate>;
  if (!template || typeof template !== "object" || typeof template.id !== "string" || !Array.isArray(template.cutPointsMs) || !FILTERS.includes(template.recommendedFilter as ClipFilterPreset)) {
    throw new AppError("template_invalid", "参考模版不存在或已损坏");
  }
  return template as StyleTemplate;
}

export const MAX_STYLE_TEMPLATE_DURATION_MS = MAX_DURATION_MS;

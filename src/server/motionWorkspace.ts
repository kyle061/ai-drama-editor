import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { TimelineSchema, type MotionTimeline } from "../motion/schema.js";
import {
  applyMepBatch,
  buildMepContextForExternalAi,
  previewMepBatch,
  type MepAuditReceipt,
} from "../shared/mepProtocol.js";
import { runTimelineQc } from "../shared/motionQc.js";

const MAX_AUDIO_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const MAX_LOCAL_MEDIA_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_SNAPSHOT_FILES = 50;
const MAX_REDIRECT_HOPS = 3;

export const ALLOWED_MEDIA_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".avi",
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".ogg",
  ".flac",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
]);

export interface RoyaltyFreeTrack {
  id: string;
  title: string;
  creator: string;
  license: string;
  licenseUrl: string;
  source: string;
  durationSec: number;
  audioUrl: string;
  landingUrl: string;
  tags: string[];
}

export function normalizeOpenverseAudioResults(
  payload: unknown,
): RoyaltyFreeTrack[] {
  const results = Array.isArray((payload as { results?: unknown[] })?.results)
    ? ((payload as { results: Record<string, unknown>[] }).results)
    : [];
  const out: RoyaltyFreeTrack[] = [];
  for (const item of results) {
    const audioUrl = String(item.url || "").trim();
    if (!audioUrl.startsWith("https://")) continue;
    const rawDur = Number(item.duration);
    const durationSec =
      Number.isFinite(rawDur) && rawDur > 0
        ? Number((rawDur > 1000 ? rawDur / 1000 : rawDur).toFixed(1))
        : 0;
    const tags = Array.isArray(item.tags)
      ? item.tags
          .map((t) =>
            typeof t === "string"
              ? t
              : String((t as { name?: string })?.name || ""),
          )
          .filter(Boolean)
          .slice(0, 4)
      : [];
    out.push({
      id: String(item.id || `ov_${out.length}`),
      title: String(item.title || "Untitled CC0 Track").slice(0, 80),
      creator: String(item.creator || "Public Domain"),
      license: String(item.license || "cc0").toUpperCase(),
      licenseUrl: String(
        item.license_url || "https://creativecommons.org/publicdomain/zero/1.0/",
      ),
      source: String(item.provider || item.source || "openverse"),
      durationSec,
      audioUrl,
      landingUrl: String(item.foreign_landing_url || ""),
      tags,
    });
  }
  return out;
}

export function isPrivateIpAddress(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(clean)) return true;
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice("::ffff:".length);
      if (net.isIPv4(mapped)) return isPrivateIpAddress(mapped);
      return true;
    }
    return false;
  }
  return true;
}

export function isSafePublicAudioUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    if (net.isIP(host) !== 0) {
      return !isPrivateIpAddress(host);
    }
    if (!host.includes(".")) return false;
    return true;
  } catch {
    return false;
  }
}

async function assertResolvedPublicUrl(rawUrl: string): Promise<URL> {
  if (!isSafePublicAudioUrl(rawUrl)) {
    throw new Error("仅允许下载公开 HTTPS 音频链接");
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) === 0) {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isPrivateIpAddress(r.address))) {
      throw new Error("音频链接解析到非公网地址，已拒绝下载");
    }
  }
  return parsed;
}

export interface MotionSnapshotMeta {
  id: string;
  createdAt: string;
  reason: string;
  clipCount: number;
}

function encodeWavMono16(samples: Float32Array, sampleRate = 44100): Buffer {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buffer;
}

function synthSfx(name: string, sampleRate = 44100): Float32Array {
  const durations: Record<string, number> = {
    whoosh: 0.42,
    pop: 0.14,
    ding: 0.55,
    tap: 0.08,
    swoosh: 0.34,
  };
  const dur = durations[name] || 0.25;
  const len = Math.floor(dur * sampleRate);
  const out = new Float32Array(len);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const u = i / len;
    if (name === "pop") {
      const env = Math.exp(-t * 28);
      const freq = 220 + 480 * Math.exp(-t * 45);
      out[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.7;
    } else if (name === "ding") {
      const env = Math.exp(-t * 6.5);
      out[i] =
        (Math.sin(2 * Math.PI * 1046.5 * t) * 0.55 +
          Math.sin(2 * Math.PI * 1567.98 * t) * 0.3 +
          Math.sin(2 * Math.PI * 2093 * t) * 0.15) *
        env *
        0.65;
    } else if (name === "tap") {
      const env = Math.exp(-t * 55);
      out[i] = Math.sin(2 * Math.PI * 640 * t) * env * 0.6;
    } else {
      const env = Math.sin(Math.PI * u) ** 1.4;
      const white = Math.random() * 2 - 1;
      const cutoff =
        name === "swoosh"
          ? 0.18 + 0.35 * Math.sin(Math.PI * u)
          : 0.12 + 0.25 * u;
      lp += cutoff * (white - lp);
      const tone = Math.sin(2 * Math.PI * (120 + 260 * u) * t) * 0.15;
      out[i] = (lp * 0.8 + tone) * env * 0.7;
    }
  }
  return out;
}

function synthBgm(
  presetId: string,
  durationSec = 15,
  sampleRate = 22050,
): Float32Array {
  const safeDur = Math.max(2, Math.min(180, Number(durationSec) || 15));
  const len = Math.floor(safeDur * sampleRate);
  const out = new Float32Array(len);

  const presets: Record<
    string,
    { bpm: number; chords: number[][]; pulse: number; brightness: number }
  > = {
    "tech-pulse": {
      bpm: 122,
      chords: [
        [220, 261.63, 329.63],
        [174.61, 220, 261.63],
        [196, 246.94, 293.66],
        [164.81, 196, 246.94],
      ],
      pulse: 0.34,
      brightness: 0.25,
    },
    "apple-minimal": {
      bpm: 96,
      chords: [
        [261.63, 329.63, 392.0],
        [220, 261.63, 329.63],
        [174.61, 220, 261.63],
        [196, 246.94, 293.66],
      ],
      pulse: 0.16,
      brightness: 0.14,
    },
    "cyber-drift": {
      bpm: 128,
      chords: [
        [196, 233.08, 293.66],
        [155.56, 196, 233.08],
        [174.61, 220, 261.63],
        [146.83, 174.61, 220],
      ],
      pulse: 0.42,
      brightness: 0.32,
    },
    "warm-story": {
      bpm: 88,
      chords: [
        [261.63, 329.63, 392.0],
        [196, 246.94, 293.66],
        [220, 261.63, 329.63],
        [174.61, 220, 261.63],
      ],
      pulse: 0.12,
      brightness: 0.1,
    },
    "cinematic-rise": {
      bpm: 110,
      chords: [
        [146.83, 220, 293.66],
        [164.81, 246.94, 329.63],
        [174.61, 261.63, 349.23],
        [196, 293.66, 392.0],
      ],
      pulse: 0.3,
      brightness: 0.22,
    },
    "lofi-focus": {
      bpm: 82,
      chords: [
        [220, 261.63, 329.63, 392],
        [174.61, 220, 261.63, 329.63],
        [196, 246.94, 293.66, 349.23],
        [164.81, 196, 246.94, 329.63],
      ],
      pulse: 0.18,
      brightness: 0.12,
    },
  };

  const cfg = presets[presetId] || presets["tech-pulse"];
  const beatSec = 60 / cfg.bpm;
  const barSec = beatSec * 4;
  const fadeInSec = Math.min(0.8, safeDur * 0.12);
  const fadeOutSec = Math.min(1.4, safeDur * 0.2);

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const barIdx = Math.floor(t / barSec) % cfg.chords.length;
    const chord = cfg.chords[barIdx];
    const beatPhase = (t % beatSec) / beatSec;

    // Warm pad chord
    let pad = 0;
    for (let n = 0; n < chord.length; n++) {
      const f = chord[n];
      pad += Math.sin(2 * Math.PI * f * t) * 0.22;
      pad += Math.sin(2 * Math.PI * f * 2 * t) * cfg.brightness * 0.12;
    }
    pad /= chord.length;

    // Rhythmic bass kick/pulse synced to BPM
    const kickEnv = Math.exp(-beatPhase * 9.5);
    const kickFreq = 58 + 52 * Math.exp(-beatPhase * 22);
    const kick = Math.sin(2 * Math.PI * kickFreq * t) * kickEnv * cfg.pulse;

    // Subtle arpeggio sparkle
    const stepIdx = Math.floor(t / (beatSec / 2)) % chord.length;
    const arpPhase = (t % (beatSec / 2)) / (beatSec / 2);
    const arpEnv = Math.exp(-arpPhase * 7);
    const arp =
      Math.sin(2 * Math.PI * chord[stepIdx] * 2 * t) *
      arpEnv *
      cfg.brightness *
      0.24;

    // Smooth auto-trim fade-in / fade-out envelope
    const fadeIn = t < fadeInSec ? t / fadeInSec : 1;
    const fadeOut =
      t > safeDur - fadeOutSec ? Math.max(0, (safeDur - t) / fadeOutSec) : 1;
    out[i] = Math.max(-0.95, Math.min(0.95, (pad + kick + arp) * fadeIn * fadeOut * 0.78));
  }
  return out;
}

export function parseSrtTime(stamp: string): number {
  const trimmed = stamp.trim();
  // Support HH:MM:SS[,.]frac and WebVTT MM:SS[,.]frac with 1-3 fractional digits
  const full = trimmed.match(/^(\d+):(\d{1,2}):(\d{1,2})(?:[,.](\d+))?$/);
  if (full) {
    const frac = full[4] ? Number(full[4].slice(0, 3).padEnd(3, "0")) / 1000 : 0;
    return Number(full[1]) * 3600 + Number(full[2]) * 60 + Number(full[3]) + frac;
  }
  const short = trimmed.match(/^(\d{1,2}):(\d{1,2})(?:[,.](\d+))?$/);
  if (short) {
    const frac = short[3] ? Number(short[3].slice(0, 3).padEnd(3, "0")) / 1000 : 0;
    return Number(short[1]) * 60 + Number(short[2]) + frac;
  }
  return 0;
}

function parseSrtOrVtt(content: string) {
  const blocks = content
    .replace(/\r/g, "")
    .trim()
    .split(/\n\s*\n/);
  const segments: Array<{
    id: string;
    start: number;
    end: number;
    text: string;
  }> = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .filter((l) => l.trim() && l.trim() !== "WEBVTT");
    const idx = lines.findIndex((l) => l.includes("-->"));
    if (idx < 0) continue;
    const [rawStart, rawEnd] = lines[idx].split("-->");
    const start = Number(parseSrtTime(rawStart).toFixed(3));
    const end = Number(parseSrtTime(rawEnd.trim().split(/\s+/)[0]).toFixed(3));
    const text = lines
      .slice(idx + 1)
      .join(" ")
      .trim();
    if (!text || end <= start) continue;
    segments.push({ id: `seg_${segments.length + 1}`, start, end, text });
  }
  return segments;
}

function distillHeadline(text: string, maxChars = 10): string {
  const clean = text
    .replace(/[，。！？、；：“”"'‘’（）()【】[\]\s]+/g, " ")
    .trim();
  const clauses = clean.split(" ").filter(Boolean);
  const candidate =
    clauses.find((c) => c.length >= 3) || clean.replace(/\s+/g, "");
  return Array.from(candidate).slice(0, maxChars).join("");
}

export class MotionWorkspaceService {
  readonly baseDir: string;
  readonly timelinePath: string;
  readonly historyDir: string;
  readonly sfxDir: string;
  readonly mediaDir: string;
  readonly auditPath: string;
  private readonly seedTimelinePath: string;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(workspaceRoot: string, seedTimelinePath: string) {
    this.baseDir = path.join(workspaceRoot, "motion-workspace");
    this.timelinePath = path.join(this.baseDir, "timeline.json");
    this.historyDir = path.join(this.baseDir, "history");
    this.sfxDir = path.join(this.baseDir, "sfx");
    this.mediaDir = path.join(this.baseDir, "media");
    this.auditPath = path.join(this.baseDir, "mep-audit.json");
    this.seedTimelinePath = seedTimelinePath;
  }

  private async readAuditState(): Promise<{
    revision: number;
    receipts: MepAuditReceipt[];
  }> {
    await this.ensureInitialized();
    if (!fs.existsSync(this.auditPath)) {
      return { revision: 1, receipts: [] };
    }
    try {
      const parsed = JSON.parse(await fsp.readFile(this.auditPath, "utf8"));
      return {
        revision: Number.isInteger(parsed?.revision) && parsed.revision >= 1 ? parsed.revision : 1,
        receipts: Array.isArray(parsed?.receipts) ? parsed.receipts : [],
      };
    } catch {
      return { revision: 1, receipts: [] };
    }
  }

  private async writeAuditState(state: {
    revision: number;
    receipts: MepAuditReceipt[];
  }) {
    const bounded = {
      revision: state.revision,
      receipts: state.receipts.slice(0, 40),
    };
    await this.atomicWriteFile(
      this.auditPath,
      JSON.stringify(bounded, null, 2) + "\n",
    );
  }

  async getMepContext() {
    const { timeline } = await this.readTimeline();
    const audit = await this.readAuditState();
    const { context, prompt } = buildMepContextForExternalAi(
      timeline as MotionTimeline,
      audit.revision,
    );
    return { revision: audit.revision, context, prompt };
  }

  async previewMep(rawBatch: unknown) {
    const { timeline } = await this.readTimeline();
    const audit = await this.readAuditState();
    return previewMepBatch(timeline as MotionTimeline, audit.revision, rawBatch);
  }

  async applyMep(rawBatch: unknown) {
    return this.enqueueWrite(async () => {
      await this.ensureInitialized();
      const raw = await fsp.readFile(this.timelinePath, "utf8");
      const current = TimelineSchema.parse(JSON.parse(raw));
      const audit = await this.readAuditState();
      const { preview, receipt } = applyMepBatch(current, audit.revision, rawBatch);
      if (!preview.ok || !preview.nextTimeline || !receipt) {
        return { ok: false, preview };
      }
      await this.saveSnapshot(current, `MEP r${receipt.revision}: ${receipt.reason}`);
      await this.atomicWriteFile(
        this.timelinePath,
        JSON.stringify(preview.nextTimeline, null, 2) + "\n",
      );
      const nextAudit = {
        revision: receipt.revision,
        receipts: [receipt, ...audit.receipts].slice(0, 40),
      };
      await this.writeAuditState(nextAudit);
      const stat = await fsp.stat(this.timelinePath);
      return {
        ok: true,
        revision: receipt.revision,
        mtimeMs: stat.mtimeMs,
        timeline: preview.nextTimeline,
        receipt,
      };
    });
  }

  async listAuditReceipts() {
    return this.readAuditState();
  }

  async rollbackAuditReceipt(receiptId: string) {
    return this.enqueueWrite(async () => {
      await this.ensureInitialized();
      const audit = await this.readAuditState();
      const target = audit.receipts.find((r) => r.id === receiptId);
      if (!target) {
        throw new Error(`未找到审计回执: ${receiptId}`);
      }
      const raw = await fsp.readFile(this.timelinePath, "utf8");
      const current = TimelineSchema.parse(JSON.parse(raw));
      const restored = TimelineSchema.parse(target.beforeTimeline);
      await this.saveSnapshot(current, `回滚 MEP ${target.id} 前备份`);
      await this.atomicWriteFile(
        this.timelinePath,
        JSON.stringify(restored, null, 2) + "\n",
      );
      const nextRevision = audit.revision + 1;
      const rollbackReceipt: MepAuditReceipt = {
        id: `rcpt_r${nextRevision}_${Date.now().toString(36)}`,
        revision: nextRevision,
        baseRevision: audit.revision,
        createdAt: new Date().toISOString(),
        agentRole: "director",
        reason: `撤回回执 r${target.revision}（${target.reason}）`,
        opCount: 1,
        durationBeforeSec: current.durationSec,
        durationAfterSec: restored.durationSec,
        changes: [
          {
            opIndex: 0,
            op: "autoAlign",
            description: `回滚至 r${target.baseRevision} 修改前状态`,
          },
        ],
        beforeTimeline: current,
      };
      await this.writeAuditState({
        revision: nextRevision,
        receipts: [rollbackReceipt, ...audit.receipts].slice(0, 40),
      });
      const stat = await fsp.stat(this.timelinePath);
      return {
        ok: true,
        revision: nextRevision,
        mtimeMs: stat.mtimeMs,
        timeline: restored,
        receipt: rollbackReceipt,
      };
    });
  }

  async runQc(optionalTimeline?: unknown) {
    await this.ensureInitialized();
    const timeline = optionalTimeline
      ? TimelineSchema.parse(optionalTimeline)
      : TimelineSchema.parse((await this.readTimeline()).timeline);
    const existingAssets = new Set<string>();
    const mediaFiles = await fsp.readdir(this.mediaDir).catch(() => []);
    for (const f of mediaFiles) {
      existingAssets.add(`/__motion/media/${encodeURIComponent(f)}`);
      existingAssets.add(`/__motion/media/${f}`);
    }
    const bgmDir = path.join(this.baseDir, "bgm");
    const bgmFiles = await fsp.readdir(bgmDir).catch(() => []);
    for (const f of bgmFiles) {
      existingAssets.add(`/__motion/bgm/${f}`);
    }
    // Synthesized /__motion/bgm/* endpoints are generated on demand, so treat them as available
    for (const a of timeline.audioTracks || []) {
      if (a.src.startsWith("/__motion/bgm/") || a.src.startsWith("/__motion/sfx/")) {
        existingAssets.add(a.src);
      }
    }
    return runTimelineQc(timeline, { existingAssets });
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(task, task);
    this.writeChain = run.catch(() => undefined);
    return run;
  }

  private async atomicWriteFile(dest: string, data: string | Buffer) {
    const tmp = `${dest}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, dest);
  }

  async ensureInitialized() {
    await fsp.mkdir(this.historyDir, { recursive: true });
    await fsp.mkdir(this.sfxDir, { recursive: true });
    await fsp.mkdir(this.mediaDir, { recursive: true });

    if (!fs.existsSync(this.timelinePath)) {
      if (fs.existsSync(this.seedTimelinePath)) {
        await fsp.copyFile(this.seedTimelinePath, this.timelinePath);
      } else {
        const empty = {
          version: "1.0",
          title: "AI Motion Studio 桌面工程",
          width: 1080,
          height: 1920,
          fps: 30,
          durationSec: 12,
          theme: "apple-pro-dark",
          audioTracks: [],
          mediaTrack: [],
          subtitleTrack: [],
          motionTrack: [],
        };
        await fsp.writeFile(
          this.timelinePath,
          JSON.stringify(empty, null, 2) + "\n",
        );
      }
    }
  }

  async ensureSfx(name: string): Promise<string> {
    await this.ensureInitialized();
    const safe = name.replace(/[^a-z0-9_-]/gi, "") || "pop";
    const file = path.join(this.sfxDir, `${safe}.wav`);
    if (!fs.existsSync(file)) {
      const wav = encodeWavMono16(synthSfx(safe));
      await this.atomicWriteFile(file, wav);
    }
    return file;
  }

  async ensureBgm(presetId: string, durationSec = 15): Promise<string> {
    await this.ensureInitialized();
    const safe = presetId.replace(/[^a-z0-9_-]/gi, "") || "tech-pulse";
    const durKey = Math.max(2, Math.min(180, Math.round(durationSec * 10) / 10));
    const bgmDir = path.join(this.baseDir, "bgm");
    await fsp.mkdir(bgmDir, { recursive: true });
    const file = path.join(bgmDir, `${safe}_${durKey}s.wav`);
    if (!fs.existsSync(file)) {
      const wav = encodeWavMono16(synthBgm(safe, durKey, 22050), 22050);
      await this.atomicWriteFile(file, wav);
    }
    return file;
  }

  async searchRoyaltyFreeMusic(
    query: string,
    license = "cc0,pdm",
  ): Promise<{ tracks: RoyaltyFreeTrack[]; provider: string; error?: string }> {
    const q = String(query || "electronic ambient").trim().slice(0, 80);
    const lic = String(license || "cc0,pdm").replace(/[^a-z0-9,-]/gi, "");
    const endpoint = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&license=${encodeURIComponent(lic)}&category=music&page_size=12`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(endpoint, {
        headers: {
          Accept: "application/json",
          "User-Agent": "AI-Motion-Studio/0.3 (Desktop Video Editor)",
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          tracks: [],
          provider: "openverse",
          error: `Openverse 接口返回 ${res.status}`,
        };
      }
      const data = await res.json();
      return {
        tracks: normalizeOpenverseAudioResults(data),
        provider: "openverse",
      };
    } catch (err) {
      return {
        tracks: [],
        provider: "openverse",
        error: err instanceof Error ? err.message : "网络请求失败",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async downloadRoyaltyFreeTrack(audioUrl: string, title = "bgm_cc0") {
    await this.ensureInitialized();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      let currentUrl = audioUrl;
      let res: Response | null = null;
      for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
        await assertResolvedPublicUrl(currentUrl);
        res = await fetch(currentUrl, {
          headers: { "User-Agent": "AI-Motion-Studio/0.3" },
          redirect: "manual",
          signal: controller.signal,
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          if (!location || hop === MAX_REDIRECT_HOPS) {
            throw new Error("音频链接重定向次数过多或无效");
          }
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        break;
      }
      if (!res || !res.ok) {
        throw new Error(`音频下载失败 (${res?.status ?? "network"})`);
      }

      const contentLength = Number(res.headers.get("content-length") || 0);
      if (contentLength > MAX_AUDIO_DOWNLOAD_BYTES) {
        throw new Error("音频文件大小超出限制（最大 25MB）");
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      if (res.body) {
        const reader = res.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              totalBytes += value.byteLength;
              if (totalBytes > MAX_AUDIO_DOWNLOAD_BYTES) {
                controller.abort();
                throw new Error("音频文件大小超出限制（最大 25MB）");
              }
              chunks.push(value);
            }
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const arr = new Uint8Array(await res.arrayBuffer());
        totalBytes = arr.byteLength;
        if (totalBytes > MAX_AUDIO_DOWNLOAD_BYTES) {
          throw new Error("音频文件大小超出限制（最大 25MB）");
        }
        chunks.push(arr);
      }

      if (totalBytes === 0) {
        throw new Error("音频文件内容为空");
      }

      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      const urlExt = path.extname(new URL(currentUrl).pathname).toLowerCase();
      const ext =
        [".mp3", ".wav", ".ogg", ".m4a", ".flac"].includes(urlExt)
          ? urlExt
          : ctype.includes("ogg")
            ? ".ogg"
            : ctype.includes("wav")
              ? ".wav"
              : ".mp3";
      const safeTitle = String(title || "bgm_cc0")
        .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, "_")
        .slice(0, 40);
      const storedName = `${safeTitle}_${Date.now()}${ext}`;
      const dest = path.join(this.mediaDir, storedName);
      await this.atomicWriteFile(dest, Buffer.concat(chunks, totalBytes));
      return {
        storedName,
        name: `${safeTitle}${ext}`,
        url: `/__motion/media/${encodeURIComponent(storedName)}`,
        localPath: dest,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async readTimeline(): Promise<{ timeline: any; mtimeMs: number }> {
    await this.ensureInitialized();
    const raw = await fsp.readFile(this.timelinePath, "utf8");
    const stat = await fsp.stat(this.timelinePath);
    return { timeline: JSON.parse(raw), mtimeMs: stat.mtimeMs };
  }

  async saveSnapshot(
    timeline: any,
    reason: string,
  ): Promise<MotionSnapshotMeta> {
    await this.ensureInitialized();
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const suffix = crypto.randomBytes(2).toString("hex");
    const id = `v_${ts}_${suffix}`;
    const record = {
      id,
      createdAt: new Date().toISOString(),
      reason,
      clipCount: Array.isArray(timeline?.motionTrack)
        ? timeline.motionTrack.length
        : 0,
      timeline,
    };
    await this.atomicWriteFile(
      path.join(this.historyDir, `${id}.json`),
      JSON.stringify(record, null, 2) + "\n",
    );
    // Prune older snapshots beyond MAX_SNAPSHOT_FILES to bound disk usage
    const allFiles = (await fsp.readdir(this.historyDir))
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse();
    if (allFiles.length > MAX_SNAPSHOT_FILES) {
      await Promise.all(
        allFiles
          .slice(MAX_SNAPSHOT_FILES)
          .map((f) => fsp.unlink(path.join(this.historyDir, f)).catch(() => undefined)),
      );
    }
    return {
      id: record.id,
      createdAt: record.createdAt,
      reason: record.reason,
      clipCount: record.clipCount,
    };
  }

  async writeTimeline(timeline: any, reason = "桌面工作台保存") {
    const validated = TimelineSchema.safeParse(timeline);
    if (!validated.success) {
      const msg = validated.error.issues
        .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ");
      throw new Error(`时间线校验失败: ${msg}`);
    }
    return this.enqueueWrite(async () => {
      await this.ensureInitialized();
      if (fs.existsSync(this.timelinePath)) {
        const prev = JSON.parse(await fsp.readFile(this.timelinePath, "utf8"));
        await this.saveSnapshot(prev, reason);
      }
      await this.atomicWriteFile(
        this.timelinePath,
        JSON.stringify(validated.data, null, 2) + "\n",
      );
      const stat = await fsp.stat(this.timelinePath);
      return { ok: true, mtimeMs: stat.mtimeMs };
    });
  }

  async listSnapshots(): Promise<MotionSnapshotMeta[]> {
    await this.ensureInitialized();
    const files = (await fsp.readdir(this.historyDir))
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse()
      .slice(0, 30);
    const list: MotionSnapshotMeta[] = [];
    for (const file of files) {
      const parsed = JSON.parse(
        await fsp.readFile(path.join(this.historyDir, file), "utf8"),
      );
      list.push({
        id: parsed.id,
        createdAt: parsed.createdAt,
        reason: parsed.reason,
        clipCount: parsed.clipCount,
      });
    }
    return list;
  }

  async restoreSnapshot(id: string) {
    await this.ensureInitialized();
    const safeId = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
    const target = path.join(this.historyDir, `${safeId}.json`);
    const snap = JSON.parse(await fsp.readFile(target, "utf8"));
    const saved = await this.writeTimeline(
      snap.timeline,
      `回滚至 ${safeId} 前自动备份`,
    );
    return { ok: true, timeline: snap.timeline, mtimeMs: saved.mtimeMs };
  }

  async importLocalMedia(filePath: string) {
    await this.ensureInitialized();
    if (!filePath || typeof filePath !== "string") {
      throw new Error("未指定媒体文件路径");
    }
    const abs = path.resolve(filePath);
    const ext = path.extname(abs).toLowerCase();
    if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
      throw new Error(`不支持的媒体文件格式: ${ext || "未知"}`);
    }
    const stat = await fsp.stat(abs);
    if (!stat.isFile()) throw new Error("所选媒体文件不存在");
    if (stat.size <= 0 || stat.size > MAX_LOCAL_MEDIA_BYTES) {
      throw new Error("媒体文件为空或超出大小限制");
    }
    const base = path
      .basename(abs, ext)
      .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, "_")
      .slice(0, 60);
    const storedName = `${base}_${Date.now()}${ext}`;
    const dest = path.join(this.mediaDir, storedName);
    await fsp.copyFile(abs, dest);
    return {
      storedName,
      name: path.basename(abs),
      url: `/__motion/media/${encodeURIComponent(storedName)}`,
      localPath: dest,
    };
  }

  async buildFromSrt(srtText: string, title?: string) {
    const segments = parseSrtOrVtt(srtText);
    if (!segments.length) throw new Error("字幕内容为空或格式无效");
    const { timeline: current } = await this.readTimeline();

    // Group into 3-5s rhythm beats
    const beats: Array<{ start: number; end: number; text: string }> = [];
    let bucket: typeof segments = [];
    for (const seg of segments) {
      if (!bucket.length) {
        bucket.push(seg);
        continue;
      }
      const start = bucket[0].start;
      const prevEnd = bucket[bucket.length - 1].end;
      const pause = seg.start - prevEnd;
      if (seg.end - start > 5 || (prevEnd - start >= 3 && pause >= 0.25)) {
        beats.push({
          start,
          end: prevEnd,
          text: bucket.map((s) => s.text).join(" "),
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
      });
    }

    let cursor = 0;
    const motionTrack = beats.map((beat, idx) => {
      const start = Number(Math.max(cursor, beat.start).toFixed(3));
      const end = Number(Math.max(beat.end, start + 2.5).toFixed(3));
      cursor = end;
      const headline = distillHeadline(beat.text, 10) || `要点 ${idx + 1}`;
      const numMatch = beat.text.match(/(\d+(?:\.\d+)?)\s*(%|倍|x|万|秒)/i);
      const id = `shot_srt_${String(idx + 1).padStart(2, "0")}`;

      if (idx === 0) {
        return {
          id,
          label: `${headline} (TitleHook)`,
          start,
          end,
          component: "TitleHook",
          sfx: { name: "whoosh", offsetMs: 0, volume: 0.9 },
          props: {
            title: headline,
            subtitle: beat.text.slice(0, 44),
            highlight: headline.slice(0, Math.min(5, headline.length)),
            badge: "AUTO STORYBOARD",
            fontSize: 64,
            accentColor: "#0a84ff",
            highlightColor: "#ffd60a",
            shake: true,
          },
        };
      }
      if (numMatch) {
        const val = Number(numMatch[1]);
        return {
          id,
          label: `${headline} (DataCounter)`,
          start,
          end,
          component: "DataCounter",
          sfx: { name: "ding", offsetMs: 60, volume: 0.85 },
          props: {
            headline,
            caption: beat.text.slice(0, 48),
            accentColor: "#30d158",
            layout: "bars",
            metrics: [
              {
                label: headline,
                from: 0,
                to: val,
                unit: numMatch[2],
                prefix: "",
                decimals: Number.isInteger(val) ? 0 : 1,
                progress: Math.min(100, Math.max(25, val)),
              },
            ],
          },
        };
      }
      if (/对比|但是|传统|之前|现在|替代|vs/i.test(beat.text)) {
        return {
          id,
          label: `${headline} (SplitCompare)`,
          start,
          end,
          component: "SplitCompare",
          sfx: { name: "swoosh", offsetMs: 0, volume: 0.8 },
          props: {
            headline,
            direction: "vertical",
            before: {
              badge: "之前",
              title: "传统流程",
              points: ["耗时重复操作"],
              accentColor: "#ff453a",
            },
            after: {
              badge: "现在",
              title: headline,
              points: [beat.text.slice(0, 32)],
              accentColor: "#30d158",
            },
          },
        };
      }
      if (idx === beats.length - 1 || /核心|本质|总结|记住/i.test(beat.text)) {
        return {
          id,
          label: `${headline} (HighlightQuote)`,
          start,
          end,
          component: "HighlightQuote",
          sfx: { name: "tap", offsetMs: 40, volume: 0.75 },
          props: {
            quote: beat.text.slice(0, 200),
            speaker: String(title || current.title || "AI Motion Studio").slice(0, 40),
            keywords: [headline].filter(Boolean),
            accentColor: "#ffd60a",
            fontSize: 44,
          },
        };
      }
      return {
        id,
        label: `${headline} (KeyPointCard)`.slice(0, 60),
        start,
        end,
        component: "KeyPointCard",
        sfx: { name: "pop", offsetMs: 30, volume: 0.85 },
        props: {
          index: String(idx + 1).padStart(2, "0"),
          title: headline,
          description: beat.text.slice(0, 180),
          icon: "sparkles",
          accentColor: "#64d2ff",
          glassOpacity: 0.76,
        },
      };
    });

    const subtitleTrack = segments.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      text: s.text,
      highlightWords: [distillHeadline(s.text, 6)].filter(Boolean),
    }));

    const durationSec = Number(
      Math.max(
        ...motionTrack.map((c) => c.end),
        ...subtitleTrack.map((s) => s.end),
        4,
      ).toFixed(3),
    );

    const next = {
      ...current,
      title: title || current.title,
      durationSec,
      subtitleTrack,
      motionTrack,
    };
    const saved = await this.writeTimeline(next, "导入字幕自动分镜");
    return { timeline: next, mtimeMs: saved.mtimeMs };
  }

  async handleHttp(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    readBody: (req: IncomingMessage) => Promise<any>,
    sendFileFn: (
      req: IncomingMessage,
      res: ServerResponse,
      file: string,
      attachment: boolean,
    ) => Promise<void>,
  ): Promise<boolean> {
    if (!url.pathname.startsWith("/__motion/")) return false;

    const json = (data: unknown, status = 200) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(data));
    };

    if (url.pathname === "/__motion/timeline" && req.method === "GET") {
      json(await this.readTimeline());
      return true;
    }

    if (url.pathname === "/__motion/timeline" && req.method === "POST") {
      const body = await readBody(req);
      if (!body.timeline) {
        json({ error: "Missing timeline payload" }, 400);
        return true;
      }
      json(await this.writeTimeline(body.timeline, body.reason));
      return true;
    }

    if (url.pathname === "/__motion/snapshots" && req.method === "GET") {
      json({ snapshots: await this.listSnapshots() });
      return true;
    }

    if (
      url.pathname === "/__motion/snapshots/restore" &&
      req.method === "POST"
    ) {
      const body = await readBody(req);
      json(await this.restoreSnapshot(body.id));
      return true;
    }

    if (url.pathname === "/__motion/storyboard" && req.method === "POST") {
      const body = await readBody(req);
      json(await this.buildFromSrt(String(body.srt || ""), body.title));
      return true;
    }

    if (url.pathname === "/__motion/import-media" && req.method === "POST") {
      const body = await readBody(req);
      json(await this.importLocalMedia(String(body.filePath || "")));
      return true;
    }

    if (url.pathname.startsWith("/__motion/sfx/") && req.method === "GET") {
      let decoded: string;
      try {
        decoded = decodeURIComponent(
          url.pathname.slice("/__motion/sfx/".length),
        );
      } catch {
        json({ error: "Invalid SFX path" }, 400);
        return true;
      }
      const name = decoded.replace(/\.wav$/i, "");
      const file = await this.ensureSfx(name);
      await sendFileFn(req, res, file, false);
      return true;
    }

    if (url.pathname.startsWith("/__motion/bgm/") && req.method === "GET") {
      let decoded: string;
      try {
        decoded = decodeURIComponent(
          url.pathname.slice("/__motion/bgm/".length),
        );
      } catch {
        json({ error: "Invalid BGM path" }, 400);
        return true;
      }
      const presetId = decoded.replace(/\.wav$/i, "");
      const durationSec = Number(url.searchParams.get("duration")) || 15;
      const file = await this.ensureBgm(presetId, durationSec);
      await sendFileFn(req, res, file, false);
      return true;
    }

    if (url.pathname === "/__motion/music-search" && req.method === "GET") {
      const q = url.searchParams.get("q") || "technology ambient";
      const license = url.searchParams.get("license") || "cc0,pdm";
      json(await this.searchRoyaltyFreeMusic(q, license));
      return true;
    }

    if (url.pathname === "/__motion/music-download" && req.method === "POST") {
      const body = await readBody(req);
      json(
        await this.downloadRoyaltyFreeTrack(
          String(body.audioUrl || ""),
          String(body.title || "bgm_cc0"),
        ),
      );
      return true;
    }

    if (url.pathname === "/__motion/mep/context" && req.method === "GET") {
      json(await this.getMepContext());
      return true;
    }

    if (url.pathname === "/__motion/mep/preview" && req.method === "POST") {
      const body = await readBody(req);
      json(await this.previewMep(body));
      return true;
    }

    if (url.pathname === "/__motion/mep/apply" && req.method === "POST") {
      const body = await readBody(req);
      const result = await this.applyMep(body);
      json(result, result.ok ? 200 : result.preview?.conflict ? 409 : 400);
      return true;
    }

    if (url.pathname === "/__motion/mep/audit" && req.method === "GET") {
      json(await this.listAuditReceipts());
      return true;
    }

    if (url.pathname === "/__motion/mep/rollback" && req.method === "POST") {
      const body = await readBody(req);
      json(await this.rollbackAuditReceipt(String(body.id || "")));
      return true;
    }

    if (url.pathname === "/__motion/qc" && req.method === "POST") {
      const body = await readBody(req);
      json(await this.runQc(body?.timeline));
      return true;
    }

    if (url.pathname.startsWith("/__motion/media/") && req.method === "GET") {
      let decoded: string;
      try {
        decoded = decodeURIComponent(
          url.pathname.slice("/__motion/media/".length),
        );
      } catch {
        json({ error: "Invalid media path" }, 400);
        return true;
      }
      const name = path.basename(decoded);
      const file = path.join(this.mediaDir, name);
      if (!file.startsWith(this.mediaDir + path.sep)) {
        json({ error: "Invalid media path" }, 400);
        return true;
      }
      await sendFileFn(req, res, file, false);
      return true;
    }

    return false;
  }
}

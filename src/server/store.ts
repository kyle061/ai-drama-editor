import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  AppSettings,
  Project,
  ProviderConfig,
  TrendLibrary,
} from "../core/types.js";
import { createProjectData } from "../core/content.js";
import { AppError } from "../core/errors.js";

export async function writeJson(file: string, value: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + "." + randomUUID() + ".tmp";
  await fs.writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await fs.rename(temp, file);
}
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw e;
  }
}
const provider = (
  id: string,
  name: string,
  kind: ProviderConfig["kind"],
  baseUrl: string,
): ProviderConfig => ({
  id,
  name,
  kind,
  baseUrl,
  model: "",
  timeoutMs: 90000,
  concurrency: 1,
  enabled: true,
});
export function defaultSettings(): AppSettings {
  return {
    providers: [
      provider("openai", "OpenAI", "openai", "https://api.openai.com/v1"),
      provider(
        "anthropic",
        "Claude",
        "anthropic",
        "https://api.anthropic.com/v1",
      ),
      provider(
        "gemini",
        "Gemini",
        "gemini",
        "https://generativelanguage.googleapis.com/v1beta",
      ),
      provider(
        "deepseek",
        "DeepSeek",
        "deepseek",
        "https://api.deepseek.com/v1",
      ),
      provider("compatible", "兼容服务", "compatible", ""),
      provider("video", "视频生成", "video", ""),
    ],
    assignments: {
      plan: "openai",
      script: "openai",
      translate: "openai",
      transcribe: "openai",
      trendSummary: "openai",
      video: "video",
    },
    dataScope: {
      allowText: true,
      allowFrames: false,
      allowAudio: false,
      allowVideo: false,
      authorizedProviderIds: [],
    },
    budgetLimit: null,
    budgetSpent: 0,
    animationMs: 1100,
    executionMode: "continuous",
    trendSources: [],
    verifiedCapabilities: {},
  };
}

export class Store {
  private saves = new Map<string, Promise<void>>();
  projects = new Map<string, Project>();
  settings = defaultSettings();
  trends: TrendLibrary = { sources: [], items: [] };
  constructor(public directory: string) {}
  async init() {
    await fs.mkdir(path.join(this.directory, "projects"), { recursive: true });
    this.settings = await readJson(
      path.join(this.directory, "settings.json"),
      this.settings,
    );
    for (const entry of await fs.readdir(
      path.join(this.directory, "projects"),
      { withFileTypes: true },
    )) {
      if (!entry.isDirectory()) continue;
      const file = path.join(
        this.directory,
        "projects",
        entry.name,
        "project.json",
      );
      const p = await readJson<Project | null>(file, null);
      if (!p || p.formatVersion !== 1 || p.id !== entry.name) continue;
      p.directory = path.dirname(file);
      // Migrate only former application defaults; preserve user-authored content.
      const former = String.fromCodePoint(0x77ed, 0x5267);
      if (p.name === "我的" + former) p.name = "我的视频";
      if (p.style === "写实" + former) p.style = "写实视频";
      for (const snapshot of [...p.undoStack, ...p.redoStack]) {
        if (snapshot.profile?.name === "我的" + former)
          snapshot.profile.name = "我的视频";
        if (snapshot.profile?.style === "写实" + former)
          snapshot.profile.style = "写实视频";
      }
      if (["running", "previewing", "pausing"].includes(p.execution.phase)) {
        p.execution.phase = "paused";
        p.execution.note = "应用曾中断，确认后可继续未完成步骤。";
      }
      p.jobs
        .filter((j) => j.state === "running")
        .forEach((j) => {
          j.state = "failed";
          j.error = "应用中断，请重试";
        });
      for (const a of p.assets) {
        try {
          await fs.access(a.path);
        } catch {
          a.status = "missing";
        }
      }
      this.projects.set(p.id, p);
    }
  }
  get(id: string): Project {
    const p = this.projects.get(id);
    if (!p) throw new AppError("not_found", "找不到这个项目");
    return p;
  }
  async create(name: string, mode: Project["mode"], aspect: Project["aspect"]) {
    const p = createProjectData({
      name,
      mode,
      aspect,
      directory: "",
      now: new Date().toISOString(),
    });
    p.directory = path.join(this.directory, "projects", p.id);
    this.projects.set(p.id, p);
    await this.save(p);
    return p;
  }
  async remove(id: string) {
    const p = this.get(id);
    this.projects.delete(id);
    const pending = this.saves.get(id);
    if (pending) await pending.catch(() => {});
    this.saves.delete(id);
    await fs.rm(p.directory, { recursive: true, force: true });
  }
  async save(p: Project) {
    p.updatedAt = new Date().toISOString();
    p.saveState = "saved";
    try {
      const file = path.join(p.directory, "project.json");
      const snapshot = structuredClone(p);
      const pending = (this.saves.get(p.id) || Promise.resolve())
        .catch(() => {})
        .then(() => writeJson(file, snapshot));
      this.saves.set(p.id, pending);
      await pending;
      if (this.saves.get(p.id) === pending) this.saves.delete(p.id);
    } catch (e) {
      p.saveState = "save_failed";
      p.saveError = "磁盘保存失败";
      throw e;
    }
  }
  async flush(projectId: string) {
    while (this.saves.has(projectId)) await this.saves.get(projectId);
  }
  async readAfterSaves(projectId: string): Promise<Project> {
    // A task can enqueue another save after flush resolves and before this
    // continuation runs. Capture the response while the queue is still empty.
    do {
      await this.flush(projectId);
    } while (this.saves.has(projectId));
    return structuredClone(this.get(projectId));
  }
}

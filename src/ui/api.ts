import type {
  AppSettings,
  Project,
  AITextTask,
  AITextTaskStatus,
} from "../core/types";
import type { AssistantInput, AssistantProgress } from "../core/assistant";
import type { OperationPreview } from "../core/edl";
import type { StyleTemplate } from "../core/types";
import { clipDurationMs } from "../core/time";
let token = "";
export interface ProjectSummary {
  id: string;
  name: string;
  mode: Project["mode"];
  aspect: Project["aspect"];
  updatedAt: string;
  assetCount?: number;
  durationMs?: number;
  thumbnailAssetId?: string;
}
export interface Bootstrap {
  projects: ProjectSummary[];
  settings: AppSettings;
  hasKeys: Record<string, boolean>;
  encryptedStorage: boolean;
  aiTextTasks: Record<AITextTask, AITextTaskStatus>;
  aiSpeechTask: AITextTaskStatus;
}
let sessionRequest: Promise<void> | undefined;
async function session() {
  if (token) return;
  if (!sessionRequest)
    sessionRequest = (async () => {
      const response = await fetch("/api/session", {
        headers: { "X-Jingxu-Client": "desktop-v1" },
      });
      if (!response.headers.get("Content-Type")?.includes("application/json"))
        throw Object.assign(
          new Error("登录已过期，请重新登录；当前操作不会自动重发"),
          { code: "login_expired" },
        );
      if (!response.ok) throw new Error("无法连接本地服务，请确认服务已启动");
      const value: { token?: string } = await response.json();
      if (!value.token) throw new Error("服务没有返回有效会话，请重新连接");
      token = value.token;
    })();
  try {
    await sessionRequest;
  } finally {
    sessionRequest = undefined;
  }
}
export async function api<T>(
  route: string,
  data?: unknown,
  raw?: Blob,
  signal?: AbortSignal,
): Promise<T> {
  await session();
  const mutation = data !== undefined || !!raw;
  const send = () =>
    fetch("/api" + route, {
      method: mutation ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        ...(raw
          ? { "Content-Type": "application/octet-stream" }
          : data !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
      },
      body: raw || (data !== undefined ? JSON.stringify(data) : undefined),
      signal,
    });
  let response = await send();
  if (response.status === 401) {
    token = "";
    if (!mutation) {
      await session();
      response = await send();
    } else {
      throw Object.assign(
        new Error("服务会话已更新，请重试当前操作；不会自动重复提交"),
        { code: "session_expired" },
      );
    }
  }
  if (!response.headers.get("Content-Type")?.includes("application/json")) {
    token = "";
    throw Object.assign(
      new Error(
        "登录已过期或服务响应异常，请重新登录后核对当前状态；操作不会自动重发",
      ),
      { code: "login_expired" },
    );
  }
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) token = "";
    throw Object.assign(new Error(result.error || "请求失败"), {
      code: result.code,
    });
  }
  return result;
}

export async function apiDelete<T>(route: string): Promise<T> {
  await session();
  const response = await fetch("/api" + route, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.headers.get("Content-Type")?.includes("application/json")) {
    token = "";
    throw new Error("登录已失效，请刷新页面后重试");
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || "请求失败"), { code: result.code });
  return result as T;
}

export const styleTemplates = {
  list: () => api<StyleTemplate[]>("/templates"),
  analyze: (file: Blob, name: string) => api<StyleTemplate>("/templates/analyze?name=" + encodeURIComponent(name), undefined, file),
  analyzeAsset: (projectId: string, assetId: string) => api<StyleTemplate>("/templates/analyze", { projectId, assetId }),
  remove: (id: string) => apiDelete<{ deleted: boolean }>("/templates/" + encodeURIComponent(id)),
  apply: (project: Project, template: StyleTemplate) => api<Project>("/projects/" + project.id + "/plan", {
    goal: "套用参考视频模版",
    durationMs: Math.max(1000, project.clips.filter((clip) => clip.track === "video").reduce((sum, clip) => sum + clipDurationMs(clip), 0)),
    useAI: false,
    strategy: "auto",
    styleTemplateId: template.id,
  }),
};
export const mediaUrl = (projectId: string, assetId: string) =>
  "/api/projects/" + projectId + "/media?id=" + encodeURIComponent(assetId);
export async function apiBlob(
  route: string,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!token) await api<Bootstrap>("/bootstrap");
  const response = await fetch("/api" + route, {
    headers: { Authorization: "Bearer " + token },
    signal,
  });
  if (response.status === 401) {
    token = "";
    throw new Error("服务会话已更新，请重新点击下载或试听");
  }
  if (response.headers.get("Content-Type")?.includes("text/html")) {
    token = "";
    throw new Error("登录已过期，请重新登录后再下载或试听");
  }
  if (!response.ok) {
    const error = (await response.json()) as { error?: string };
    throw new Error(error.error || "音频读取失败");
  }
  return response.blob();
}
export const thumbUrl = (projectId: string, assetId: string) =>
  "/api/projects/" + projectId + "/thumbnail?id=" + encodeURIComponent(assetId);

// Only transport: completed results still go through the existing review gate.
export async function assistantPreview(
  projectId: string,
  input: AssistantInput,
  onProgress: (value: AssistantProgress) => void,
  signal: AbortSignal,
): Promise<OperationPreview> {
  if (!token) await api<Bootstrap>("/bootstrap");
  const response = await fetch("/api/projects/" + projectId + "/ai-edit", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/x-ndjson",
    },
    body: JSON.stringify(input),
    signal,
  });
  if (response.status === 401) token = "";
  if (!response.headers.get("Content-Type")?.includes("application/x-ndjson")) {
    if (response.headers.get("Content-Type")?.includes("application/json")) {
      const value = await response.json();
      if (response.ok && value.kind === "operation-preview") return value;
      throw Object.assign(
        new Error(value.error || "无法开始 AI 处理，请检查服务状态"),
        { code: value.code },
      );
    }
    throw new Error(
      "登录已失效或服务未返回方案，请重新登录后检查任务状态；不会自动重发",
    );
  }
  if (!response.ok || !response.body)
    throw new Error("无法开始 AI 处理，请检查连接与服务状态");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (buffer.length > 32 * 1024 * 1024)
        throw new Error("返回内容过大，请缩小工程范围后重试");
      let index: number;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        const item = JSON.parse(line) as {
          type: string;
          stage?: AssistantProgress["stage"];
          detail?: string;
          provider?: string;
          model?: string;
          error?: string;
          code?: string;
          preview?: OperationPreview;
        };
        if (item.type === "error")
          throw Object.assign(new Error(item.error || "AI 处理失败"), {
            code: item.code,
          });
        if (item.type === "progress" && item.stage && item.detail)
          onProgress({
            stage: item.stage,
            detail: item.detail,
            provider: item.provider,
            model: item.model,
          });
        if (
          item.type === "result" &&
          item.preview?.kind === "operation-preview"
        )
          return item.preview;
      }
      if (done) break;
    }
    throw new Error(
      "连接已结束，但未收到完整方案；工程未修改。请检查服务后手动重试",
    );
  } finally {
    reader.releaseLock();
  }
}

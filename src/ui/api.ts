import type {
  AppSettings,
  Project,
  AITextTask,
  AITextTaskStatus,
} from "../core/types";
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
export async function api<T>(
  route: string,
  data?: unknown,
  raw?: Blob,
  signal?: AbortSignal,
): Promise<T> {
  if (!token) {
    const response = await fetch("/api/session", {
      headers: { "X-Jingxu-Client": "desktop-v1" },
    });
    if (!response.ok) throw new Error("无法连接本地服务，请确认服务已启动");
    token = (await response.json()).token;
  }
  const response = await fetch("/api" + route, {
    method: data !== undefined || raw ? "POST" : "GET",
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
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(result.error || "请求失败"), {
      code: result.code,
    });
  return result;
}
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
  if (!response.ok) {
    const error = (await response.json()) as { error?: string };
    throw new Error(error.error || "音频读取失败");
  }
  return response.blob();
}
export const thumbUrl = (projectId: string, assetId: string) =>
  "/api/projects/" + projectId + "/thumbnail?id=" + encodeURIComponent(assetId);

// Temporary transport/lifecycle adapter while the existing editor service is
// migrated. Configuration rules and persistence belong exclusively to Go.
import { spawn } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import type { AppSettings, ProviderDataKind } from "../core/types.js";
import { AppError } from "../core/errors.js";
import { binaries } from "./media.js";
import { createEdlRenderer } from "./renderEdl.js";

export async function startBackend(directory: string) {
  const name =
    "auto-studio-backend" + (process.platform === "win32" ? ".exe" : "");
  const binary =
    process.env.AUTO_STUDIO_BACKEND_BINARY ||
    path.join(process.cwd(), ".tools/backend", name);
  if (!existsSync(binary))
    throw new Error("缺少 Go 业务服务，请先运行 npm run backend:build");
  const token = randomBytes(32).toString("hex");
  const child = spawn(binary, [], {
    // The desktop still owns the legacy editing engine. Never inherit the
    // migration-only flag and accidentally open a second writable authority.
    env: {
      ...process.env,
      JINGXU_DATA_DIR: path.resolve(directory),
      AUTO_STUDIO_BACKEND_ADDR: "127.0.0.1:0",
      AUTO_STUDIO_BACKEND_TOKEN: token,
      AUTO_STUDIO_GO_EDITOR: "0",
      AUTO_STUDIO_FFMPEG: binaries.ffmpeg,
      AUTO_STUDIO_FFPROBE: binaries.ffprobe,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Never forward raw child output into the UI or expose the service token.
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  let url: string;
  try {
    url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Go 业务服务启动超时")),
        10000,
      );
      const fail = () => {
        clearTimeout(timer);
        reject(new Error("Go 业务服务未能启动"));
      };
      child.once("error", fail);
      child.once("exit", fail);
      lines.on("line", (line) => {
        try {
          const result: { event?: string; url?: string } = JSON.parse(line);
          if (
            result.event !== "ready" ||
            !result.url?.startsWith("http://127.0.0.1:")
          )
            return;
          clearTimeout(timer);
          child.removeListener("error", fail);
          child.removeListener("exit", fail);
          child.on("error", () => {
            /* Subsequent calls report backend_unavailable. */
          });
          resolve(result.url);
        } catch {
          /* Only a validated readiness line is accepted. */
        }
      });
    });
  } catch (error) {
    child.kill();
    lines.close();
    throw error;
  }
  const stop = () => {
    lines.close();
    child.kill();
  };
  process.once("exit", stop);
  const request = async <T>(route: string, data?: unknown): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(url + "/api/v1" + route, {
        method: data === undefined ? "GET" : "POST",
        headers: {
          Authorization: "Bearer " + token,
          ...(data === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
    } catch {
      throw new AppError(
        "backend_unavailable",
        "Go 业务服务不可用，请重启应用后重试",
      );
    }
    const value = await response.json();
    if (!response.ok)
      throw new AppError(
        value.code || "backend",
        value.error || "Go 业务服务请求失败",
      );
    return value as T;
  };
  return {
    settings: () => request<AppSettings>("/settings"),
    saveSettings: (data: unknown) => request<AppSettings>("/settings", data),
    authorize: async (providerId: string, kind: ProviderDataKind) => {
      await request("/permissions/check", { providerId, kind });
    },
    renderEdl: createEdlRenderer(request),
    stop: () => {
      process.removeListener("exit", stop);
      stop();
    },
  };
}

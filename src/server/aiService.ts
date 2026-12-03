// Temporary loopback transport and process lifecycle only. Supplier protocols
// and response parsing are implemented by Python ModelGateway.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { AppError } from "../core/errors.js";
import { binaries } from "./media.js";

export async function startAIService(
  directory: string,
  context?: { permissionUrl: string; permissionToken: string },
) {
  const root = process.cwd();
  const binary = process.env.AUTO_STUDIO_AI_BINARY;
  const python = path.join(
    root,
    ".venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
  if (!existsSync(binary || python))
    throw new AppError(
      "ai_service",
      "缺少 Python AI 服务，请安装开发依赖或重新安装应用",
    );
  const token = randomBytes(32).toString("hex");
  const child = spawn(
    binary || python,
    binary ? [] : [path.join(root, "services/ai-service/run.py")],
    {
      env: {
        ...process.env,
        AUTO_STUDIO_AI_TOKEN: token,
        AUTO_STUDIO_AI_PORT: "0",
        AUTO_STUDIO_MEDIA_ROOT: path.resolve(directory),
        AUTO_STUDIO_FFMPEG: binaries.ffmpeg,
        AUTO_STUDIO_FFPROBE: binaries.ffprobe,
        AUTO_STUDIO_PERMISSION_URL: context?.permissionUrl || "",
        AUTO_STUDIO_PERMISSION_TOKEN: context?.permissionToken || "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  let url: string;
  try {
    url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new AppError("ai_service", "Python AI 服务启动超时")),
        15000,
      );
      const fail = () => {
        clearTimeout(timer);
        reject(new AppError("ai_service", "Python AI 服务未能启动"));
      };
      child.once("error", fail);
      child.once("exit", fail);
      lines.on("line", (line) => {
        try {
          const value: { event?: string; url?: string } = JSON.parse(line);
          if (
            value.event !== "ready" ||
            !value.url?.startsWith("http://127.0.0.1:")
          )
            return;
          clearTimeout(timer);
          child.removeListener("error", fail);
          child.removeListener("exit", fail);
          child.on("error", () => {});
          resolve(value.url);
        } catch {
          /* Ignore non-readiness output; never relay it into UI. */
        }
      });
    });
  } catch (error) {
    lines.close();
    child.kill();
    throw error;
  }
  const stop = () => {
    lines.close();
    child.kill();
  };
  process.once("exit", stop);
  return {
    request: async (data: unknown, timeoutMs: number, signal?: AbortSignal) => {
      try {
        const response = await fetch(url + "/internal/gateway", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
          redirect: "error",
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs + 1000)])
            : AbortSignal.timeout(timeoutMs + 1000),
        });
        if (!response.ok) {
          const error = await response.json();
          throw new AppError(
            error.code || "ai_service",
            error.error || "Python AI 服务请求失败",
            { receipt: error.receipt },
          );
        }
        return response;
      } catch (error) {
        if (error instanceof AppError || signal?.aborted) throw error;
        throw new AppError(
          "ai_service",
          "Python AI 服务连接中断，任务已停止，请核实远程状态后由操作者选择处理",
        );
      }
    },
    stop: () => {
      process.removeListener("exit", stop);
      stop();
    },
  };
}

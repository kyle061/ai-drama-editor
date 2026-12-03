// Real local App/Go/Python/FFmpeg, explicitly simulated supplier. No real Key.
import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server/main";
import { binaries, run } from "../src/server/media";
import type { Project } from "../src/core/types";
import type { OperationPreview } from "../src/core/edl";

it("combines real media ASR, timestamp mapping and atomic cuts without replay", async () => {
  const priorFlag = process.env.AUTO_STUDIO_EDITOR_TASKS;
  const priorASR = process.env.AUTO_STUDIO_EDITOR_TRANSCRIPTION;
  process.env.AUTO_STUDIO_EDITOR_TRANSCRIPTION = "1";
  process.env.AUTO_STUDIO_EDITOR_TASKS = "1";
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "auto-editor-planning-"),
  );
  let service: Awaited<ReturnType<typeof startServer>> | undefined;
  let token = "";
  async function connect() {
    service = await startServer({
      port: 0,
      directory: path.join(directory, "workspace"),
    });
    const response = await fetch(service.url + "/api/session", {
      headers: { "X-Jingxu-Client": "desktop-v1" },
    });
    token = (await response.json()).token;
  }
  async function close() {
    service!.engine.shutdown();
    service!.server.closeAllConnections();
    await new Promise<void>((resolve) =>
      service!.server.close(() => resolve()),
    );
  }
  async function call(route: string, body?: unknown): Promise<unknown> {
    const response = await fetch(service!.url + "/api" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error);
    return value;
  }
  try {
    const file = path.join(directory, "explicit-real-media.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "3",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-pix_fmt",
      "yuv420p",
      file,
    ]);
    await connect();
    const modulePath = "../scripts/verify-editor-subtitles-package.mjs";
    const { verifyEditorSubtitlesPackage } = await import(modulePath);
    const result = await verifyEditorSubtitlesPackage({
      call,
      source: await fs.readFile(file),
      context: () => ({ base: service!.url, token }),
      restart: async () => {
        await close();
        await connect();
      },
    });
    expect(result.result).toBe("PASS");
    expect(result.requests).toBe(2);
    const { verifyBatchEditingPackage } = await import(modulePath);
    const batch = await verifyBatchEditingPackage({
      call,
      context: () => ({ base: service!.url, token }),
      source: await fs.readFile(file),
    });
    expect(batch.result).toBe("PASS");
  } finally {
    if (service) await close();
    if (priorASR === undefined)
      delete process.env.AUTO_STUDIO_EDITOR_TRANSCRIPTION;
    else process.env.AUTO_STUDIO_EDITOR_TRANSCRIPTION = priorASR;
    if (priorFlag === undefined) delete process.env.AUTO_STUDIO_EDITOR_TASKS;
    else process.env.AUTO_STUDIO_EDITOR_TASKS = priorFlag;
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 120000);

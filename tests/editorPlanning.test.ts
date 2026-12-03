// Real local App/Go/Python/FFmpeg, explicitly simulated supplier. No real Key.
import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server/main";
import { binaries, run } from "../src/server/media";
import type { Project } from "../src/core/types";
import type { OperationPreview } from "../src/core/edl";

it("persists editor proposals across restart with manual retry and original atomic confirmation", async () => {
  const priorFlag = process.env.AUTO_STUDIO_EDITOR_TASKS;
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
    // Import acceptance helper at runtime: it is packaging/test tooling, not product code.
    const modulePath = "../scripts/verify-editor-planning-package.mjs";
    const { verifyEditorPlanningPackage } = await import(modulePath);
    const result = await verifyEditorPlanningPackage({
      call,
      source: await fs.readFile(file),
      context: () => ({ base: service!.url, token }),
      verifySourceChange: async ({
        route,
        preview,
      }: {
        route: string;
        preview: OperationPreview;
      }) => {
        const project = (await call(route)) as Project;
        const media = project.assets[0].path;
        const before = await fs.readFile(media);
        const projectBefore = JSON.stringify(project);
        try {
          await fs.writeFile(
            media,
            Buffer.concat([before, Buffer.from("explicit changed bytes")]),
          );
          await expect(
            call(route + "/confirm-operation", { previewId: preview.id }),
          ).rejects.toThrow(/素材/);
          expect(JSON.stringify(await call(route))).toBe(projectBefore);
        } finally {
          await fs.writeFile(media, before);
        }
      },
      restart: async () => {
        await close();
        await connect();
      },
    });
    expect(result.result).toBe("PASS");
    expect(result.restartVerified).toBe(true);
    expect(result.planningRequests).toBe(5);
    const multiRangePath =
      "../scripts/verify-multi-range-assistant-package.mjs";
    const { verifyMultiRangeAssistantPackage } = await import(multiRangePath);
    const multi = await verifyMultiRangeAssistantPackage({
      call,
      context: () => ({ base: service!.url, token }),
      source: await fs.readFile(file),
      restart: async () => {
        await close();
        await connect();
      },
    });
    expect(multi.result).toBe("PASS");
    expect(multi.restartVerified).toBe(true);
    expect(multi.planningRequests).toBe(3);
    expect(multi.transcriptionRequests).toBe(1);
  } finally {
    if (service) await close();
    if (priorFlag === undefined) delete process.env.AUTO_STUDIO_EDITOR_TASKS;
    else process.env.AUTO_STUDIO_EDITOR_TASKS = priorFlag;
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 120000);

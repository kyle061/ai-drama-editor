import { it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server/main";
import { binaries, run } from "../src/server/media";
import type { Project } from "../src/core/types";
import type { OperationPreview } from "../src/core/edl";

it("stages real Go picture-in-picture through the original confirmation and reopens without a model", async () => {
  const previous = process.env.AUTO_STUDIO_VIDEO_LAYERS;
  process.env.AUTO_STUDIO_VIDEO_LAYERS = "1";
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "auto-video-layers-"),
  );
  let service: Awaited<ReturnType<typeof startServer>> | undefined;
  let token = "";
  const connect = async () => {
    service = await startServer({
      port: 0,
      directory: path.join(directory, "workspace"),
    });
    token = (
      await (
        await fetch(service.url + "/api/session", {
          headers: { "X-Jingxu-Client": "desktop-v1" },
        })
      ).json()
    ).token;
  };
  const close = async () => {
    service!.engine.shutdown();
    service!.server.closeAllConnections();
    await new Promise<void>((r) => service!.server.close(() => r()));
  };
  const call = async <T>(route: string, body?: unknown): Promise<T> => {
    const res = await fetch(service!.url + "/api" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    return result as T;
  };
  try {
    await connect();
    const file = path.join(directory, "explicit-fixture.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=30",
      "-t",
      "0.8",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      file,
    ]);
    let p = await call<Project>("/projects", {
      name: "明确多图层测试",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + p.id;
    const response = await fetch(
      service!.url + "/api" + route + "/upload?name=fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: await fs.readFile(file),
      },
    );
    const imported = (await response.json()) as OperationPreview;
    expect(response.ok).toBe(true);
    p = await call<Project>(route + "/confirm-operation", {
      previewId: imported.id,
    });
    const baseline = structuredClone(p.clips);
    const preview = await call<OperationPreview>(route + "/overlay", {
      assetId: p.assets[0].id,
      atMs: 100,
    });
    expect(preview.operations[0].operationType).toBe("addClip");
    expect((await call<Project>(route)).clips).toEqual(baseline);
    p = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    expect(p.clips).toHaveLength(2);
    expect(p.clips[0]).toEqual(baseline[0]);
    expect(p.clips[1].videoLayer).toBe(1);
    expect(p.clips[1].box?.w).toBe(576);
    await expect(
      call(route + "/edit", {
        label: "拒绝同层重叠",
        commands: [
          { type: "setVideoLayout", clipId: p.clips[1].id, videoLayer: 0 },
        ],
      }),
    ).rejects.toThrow();
    const saved = structuredClone(p.clips);
    await close();
    await connect();
    expect((await call<Project>(route)).clips).toEqual(saved);
    const undo = await call<OperationPreview>(route + "/undo", {});
    p = await call<Project>(route + "/confirm-operation", {
      previewId: undo.id,
    });
    expect(p.clips).toEqual(baseline);
  } finally {
    if (service) await close();
    if (previous === undefined) delete process.env.AUTO_STUDIO_VIDEO_LAYERS;
    else process.env.AUTO_STUDIO_VIDEO_LAYERS = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 30000);

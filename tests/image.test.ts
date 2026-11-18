// Clearly labelled local PNG fixture, not a real image supplier quality test.
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { startServer } from "../src/server/main";
import { binaries, probe } from "../src/server/media";
import { withProviderPermissions } from "../src/core/permissions";
import type { Project } from "../src/core/types";
import type { ProductionTask, WorkflowDefinition } from "../src/core/workflow";
import type { OperationPreview } from "../src/core/edl";
let app: Awaited<ReturnType<typeof startServer>>,
  supplier: http.Server,
  root: string,
  token: string,
  png: Buffer;
let imageCalls = 0,
  modelCalls = 0,
  imagesAvailable = false;
async function connect() {
  app = await startServer({ port: 0, directory: path.join(root, "workspace") });
  token = (
    await (
      await fetch(app.url + "/api/session", {
        headers: { "X-Jingxu-Client": "desktop-v1" },
      })
    ).json()
  ).token;
}
async function close() {
  app.engine.shutdown();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
}
async function call<T>(route: string, body?: unknown): Promise<T> {
  const r = await fetch(app.url + "/api" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error);
  return data as T;
}
async function wait(task: ProductionTask, state: string) {
  for (let n = 0; n < 400; n++) {
    const current = await call<ProductionTask>("/production/tasks/" + task.id);
    if (current.state === state) return current;
    if (current.state === "failed") throw new Error(current.error);
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("task timeout");
}
const control = (task: ProductionTask, action: string) =>
  call<ProductionTask>("/production/tasks/" + task.id + "/control", {
    action,
    revision: task.revision,
    nodeId: "review",
  });
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "auto-studio-image-fixture-"));
  png = execFileSync(binaries.ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=green:s=1024x1024",
    "-frames:v",
    "1",
    "-f",
    "image2pipe",
    "-c:v",
    "png",
    "pipe:1",
  ]);
  supplier = http.createServer(async (req, res) => {
    if (req.url === "/v1/models") {
      modelCalls++;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          data: imagesAvailable
            ? [{ id: "gpt-image-2.5" }, { id: "gpt-image-2" }]
            : [{ id: "fixture-text" }],
        }),
      );
      return;
    }
    if (req.url === "/v1/images/generations") {
      imageCalls++;
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      expect(body.model).toBe("gpt-image-2.5");
      expect(body.size).toBe("1024x1024");
      expect(body.n).toBe(1);
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          data: [{ b64_json: png.toString("base64") }],
          usage: { input_tokens: 12, output_tokens: 20 },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) =>
    supplier.listen(0, "127.0.0.1", resolve),
  );
  await connect();
  const address = supplier.address();
  if (!address || typeof address === "string")
    throw new Error("fixture listener");
  const settings = structuredClone(app.store.settings);
  settings.providers.push({
    id: "image_fixture",
    kind: "local",
    name: "明确图像夹具服务",
    baseUrl: "http://127.0.0.1:" + address.port + "/v1",
    model: "fixture-text",
    timeoutMs: 10000,
    concurrency: 1,
    enabled: true,
    supportsImageGeneration: true,
  });
  settings.dataScope = withProviderPermissions(settings.dataScope, {
    image_fixture: { text: true, audio: false, frames: false, video: false },
  });
  settings.budgetLimit = 1;
  await call("/settings", settings);
  const template: WorkflowDefinition = {
    id: "image-fixture",
    version: 1,
    name: "明确PNG测试模板",
    description: "模拟供应商夹具，不是真实GPT质量验收",
    nodes: [
      {
        id: "project",
        label: "读取工程",
        kind: "project_summary",
        needs: [],
        timeoutMs: 10000,
      },
      {
        id: "image",
        label: "生成图像夹具",
        kind: "tool",
        toolId: "generate_image",
        needs: ["project"],
        timeoutMs: 120000,
      },
      {
        id: "review",
        label: "审核",
        kind: "approval",
        needs: ["image"],
        timeoutMs: 10000,
      },
      {
        id: "report",
        label: "报告",
        kind: "report",
        needs: ["review"],
        timeoutMs: 10000,
      },
    ],
  };
  await call("/production/templates", template);
});
afterAll(async () => {
  if (app) await close();
  if (supplier)
    await new Promise<void>((resolve) => supplier.close(() => resolve()));
  if (root) await fs.rm(root, { recursive: true, force: true });
});
describe("GPT image generation via Gateway, real PNG and atomic timeline import", () => {
  it("blocks budget/missing models, explicit retry, persists PNG/usage, approves and renders editable image without Key", async () => {
    let project = await call<Project>("/projects", {
      name: "明确图像闭环测试",
      mode: "edit",
      aspect: "16:9",
    });
    const file = path.join(project.directory, "project.json");
    const original = await fs.readFile(file);
    const input = {
      projectId: project.id,
      workflowId: "image-fixture",
      version: 1,
      requestId: "fixture-image-task",
      article: "Explicit local green image fixture",
      goal: "not a real model image",
      providerId: "image_fixture",
      targetSeconds: 10,
      mode: "copilot",
    };
    await expect(
      call("/production/agents", { ...input, mode: "assistant" }),
    ).rejects.toThrow();
    let task = await call<ProductionTask>("/production/agents", input);
    task = await wait(await control(task, "start"), "paused");
    expect(task.error).toContain("预算");
    expect(imageCalls).toBe(0);
    expect(modelCalls).toBe(0);
    const settings = structuredClone(app.store.settings);
    settings.budgetLimit = null;
    await call("/settings", settings);
    task = await wait(await control(task, "retry"), "paused");
    expect(task.error).toContain("模型列表");
    expect(imageCalls).toBe(0);
    expect(modelCalls).toBe(1);
    await expect(control(task, "resume")).rejects.toThrow();
    imagesAvailable = true;
    task = await wait(await control(task, "retry"), "waiting_approval");
    expect(imageCalls).toBe(1);
    expect(await fs.readFile(file)).toEqual(original);
    const output = task.steps[1].output as {
      result: { width: number; height: number; sha256: string };
      usage: { inputTokens: number; outputTokens: number };
      costUSD: null;
    };
    expect(output.result.width).toBe(1024);
    expect(output.result.height).toBe(1024);
    expect(output.usage).toEqual({ inputTokens: 12, outputTokens: 20 });
    expect(output.costUSD).toBeNull();
    const imageRoute = "/api/production/tasks/" + task.id + "/image/image";
    expect((await fetch(app.url + imageRoute)).status).toBe(401);
    const headers = { Authorization: "Bearer " + token };
    const response = await fetch(app.url + imageRoute, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    expect(
      (
        await fetch(app.url + imageRoute, {
          headers: { ...headers, Range: "bytes=0-7" },
        })
      ).status,
    ).toBe(206);
    task = await wait(await control(task, "approve"), "succeeded");
    await close();
    await connect();
    expect(
      (await call<ProductionTask>("/production/tasks/" + task.id)).state,
    ).toBe("succeeded");
    expect(imageCalls).toBe(1);
    expect(
      (
        await fetch(app.url + imageRoute, {
          headers: { Authorization: "Bearer " + token },
        })
      ).status,
    ).toBe(200);
    const route = "/projects/" + project.id;
    const upload = async () => {
      const r = await fetch(
        app.url +
          "/api" +
          route +
          "/upload?name=explicit-generated-fixture.png",
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: new Uint8Array(png),
        },
      );
      expect(r.ok).toBe(true);
      return (await r.json()) as OperationPreview;
    };
    let preview = await upload();
    expect(preview.kind).toBe("operation-preview");
    expect((await call<Project>(route)).clips).toHaveLength(0);
    await call(route + "/discard-operation", { previewId: preview.id });
    expect((await call<Project>(route)).clips).toHaveLength(0);
    preview = await upload();
    project = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    expect(project.assets[0].kind).toBe("image");
    expect(project.clips).toHaveLength(1);
    project = await call<Project>(route + "/undo", {}); // undo/redo use the same server preview boundary
    if ((project as unknown as OperationPreview).kind === "operation-preview")
      project = await call<Project>(route + "/confirm-operation", {
        previewId: (project as unknown as OperationPreview).id,
      });
    expect(project.clips).toHaveLength(0);
    const redo = await call<OperationPreview>(route + "/redo", {});
    project = await call<Project>(route + "/confirm-operation", {
      previewId: redo.id,
    });
    expect(project.clips).toHaveLength(1);
    await call(route + "/export", {});
    for (let n = 0; n < 400; n++) {
      project = await call<Project>(route);
      if (project.jobs.at(-1)?.state === "completed") break;
      if (project.jobs.at(-1)?.state === "failed")
        throw new Error(project.jobs.at(-1)?.error);
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(project.jobs.at(-1)?.state).toBe("completed");
    expect(
      (await probe(project.deliverables[0].path, "fixture.mp4")).videoCodec,
    ).toBe("h264");
    const sha = (bytes: Buffer) =>
      createHash("sha256").update(bytes).digest("hex");
    expect(sha(await fs.readFile(project.assets[0].path))).toBe(sha(png));
    expect(imageCalls).toBe(1);
  });
});

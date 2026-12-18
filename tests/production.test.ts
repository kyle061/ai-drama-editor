import { beforeAll, afterAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server/main";
import { binaries, run } from "../src/server/media";
import type { Project } from "../src/core/types";
import type { OperationPreview } from "../src/core/edl";
import type {
  ProductionOverview,
  ProductionTask,
  WorkflowDefinition,
  WorkflowState,
} from "../src/core/workflow";

let service: Awaited<ReturnType<typeof startServer>>;
let directory: string;
let token: string;
let project: Project;
async function call<T>(
  route: string,
  body?: unknown,
  raw?: BodyInit,
): Promise<T> {
  const response = await fetch(service.url + "/api" + route, {
    method: body !== undefined || raw ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": raw ? "application/octet-stream" : "application/json",
    },
    body: raw || (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value as T;
}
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
  service.engine.shutdown();
  await new Promise<void>((resolve) => service.server.close(() => resolve()));
}
async function wait(task: ProductionTask, state: WorkflowState) {
  for (let i = 0; i < 200; i++) {
    const current = await call<ProductionTask>("/production/tasks/" + task.id);
    if (current.state === state) return current;
    if (current.state === "failed") throw new Error(current.error);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Workflow did not reach " + state);
}
beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "auto-production-"));
  await connect();
  project = await call<Project>("/projects", {
    name: "生产工作流验收（真实测试夹具）",
    mode: "edit",
    aspect: "16:9",
  });
  const file = path.join(directory, "explicit-pattern.mp4");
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
    "1",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-pix_fmt",
    "yuv420p",
    file,
  ]);
  const preview = await call<OperationPreview>(
    "/projects/" + project.id + "/upload?name=explicit-pattern.mp4",
    undefined,
    await fs.readFile(file),
  );
  project = await call<Project>(
    "/projects/" + project.id + "/confirm-operation",
    { previewId: preview.id },
  );
});
afterAll(async () => {
  if (service) await close();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

describe("App 持久化生产工作流", () => {
  it("真实源视频切换检测到人工审核，重启保留结果且不改工程", async () => {
    const file = path.join(directory, "explicit-scene-cuts.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=160x90:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "color=white:s=160x90:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=160x90:r=30:d=1",
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
      "-map",
      "[v]",
      "-c:v",
      "libx264",
      file,
    ]);
    let source = await call<Project>("/projects", {
      name: "场景检测（黑白切换测试夹具）",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + source.id;
    const preview = await call<OperationPreview>(
      route + "/upload?name=explicit-scene-cuts.mp4",
      undefined,
      await fs.readFile(file),
    );
    source = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    const projectFile = path.join(source.directory, "project.json");
    const before = await fs.readFile(projectFile);
    const overview = await call<ProductionOverview>("/production");
    if (!overview.templates.some((item) => item.id === "source-scenes")) {
      await call("/production/templates", {
        id: "source-scenes",
        version: 1,
        name: "源视频场景切换检测",
        description: "本地检测切换候选，不修改工程",
        nodes: [
          {
            id: "project",
            label: "读取工程",
            kind: "project_summary",
            needs: [],
            timeoutMs: 10000,
          },
          {
            id: "scenes",
            label: "检测源视频切换",
            kind: "detect_scenes",
            needs: ["project"],
            timeoutMs: 120000,
          },
          {
            id: "review",
            label: "复核场景候选",
            kind: "approval",
            needs: ["scenes"],
            timeoutMs: 10000,
          },
          {
            id: "report",
            label: "保存场景报告",
            kind: "report",
            needs: ["review"],
            timeoutMs: 10000,
          },
        ],
      });
    }
    let task = await call<ProductionTask>("/production/tasks", {
      projectId: source.id,
      workflowId: "source-scenes",
      version: 1,
      requestId: "real-source-scenes-fixture",
    });
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "start", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    expect(task.input.detectScenes).toBe(true);
    expect(task.steps[1].output).toMatchObject({
      type: "source-scenes",
      algorithm: "ffmpeg-scene-v1",
      sources: [
        {
          assetId: source.assets[0].id,
          sha256: source.assets[0].contentSha256,
          durationMs: 3000,
          cuts: [{ sourceMs: 1000 }, { sourceMs: 2000 }],
          truncated: false,
        },
      ],
    });
    await close();
    await connect();
    task = await call<ProductionTask>("/production/tasks/" + task.id);
    expect(task.state).toBe("waiting_approval");
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "approve", nodeId: "review", revision: task.revision },
    );
    task = await wait(task, "succeeded");
    expect(task.steps[3].output).toMatchObject({ type: "source-scenes" });
    expect(await fs.readFile(projectFile)).toEqual(before);
  });
  it("真实 Go 导出后执行本地成片检查、复核和报告，工程及视频不变", async () => {
    await call("/projects/" + project.id + "/export", {});
    const projectFile = path.join(project.directory, "project.json");
    let exported: Project = project;
    for (let i = 0; i < 300; i++) {
      exported = JSON.parse(await fs.readFile(projectFile, "utf8")) as Project;
      if (exported.jobs.at(-1)?.state === "completed") break;
      if (exported.jobs.at(-1)?.state === "failed")
        throw new Error(exported.jobs.at(-1)?.error);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const job = exported.jobs.at(-1)!;
    expect(job.state).toBe("completed");
    const before = await fs.readFile(projectFile);
    const videoBefore = await fs.readFile(job.outputPath!);
    let task = await call<ProductionTask>("/production/tasks", {
      projectId: project.id,
      workflowId: "export-quality",
      version: 1,
      requestId: "real-export-quality-fixture",
    });
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "start", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    expect(task.input.inspectExport).toBe(true);
    expect(task.steps[1].output).toMatchObject({
      type: "export-quality",
      jobId: job.id,
      decodable: true,
      width: 1920,
      height: 1080,
      hasAudio: true,
      audio: {
        sampleRate: 48000,
        channels: 2,
        integratedLufs: expect.any(Number),
        truePeakDbtp: expect.any(Number),
        peakDbfs: expect.any(Number),
        rmsDbfs: expect.any(Number),
        nearFullScaleSamples: 0,
        silent: false,
      },
      findings: [],
    });
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "approve", nodeId: "review", revision: task.revision },
    );
    task = await wait(task, "succeeded");
    expect(task.steps[3].output).toMatchObject({ type: "export-quality" });
    expect(await fs.readFile(projectFile)).toEqual(before);
    expect(await fs.readFile(job.outputPath!)).toEqual(videoBefore);
  });
  it("真实工程/EDL/素材 DAG 到人工审核和报告，无 Token 且不修改工程", async () => {
    const file = path.join(project.directory, "project.json");
    const before = await fs.readFile(file);
    const overview = await call<ProductionOverview>(
      "/production?projectId=" + project.id,
    );
    const template = overview.templates.find(
      (d) => d.id === "project-readiness",
    )!;
    const body = {
      projectId: project.id,
      workflowId: template.id,
      version: template.version,
      requestId: "app-production-integration",
    };
    let task = await call<ProductionTask>("/production/tasks", body);
    expect((await call<ProductionTask>("/production/tasks", body)).id).toBe(
      task.id,
    );
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "start", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    expect(task.steps[1].output).toMatchObject({
      valid: true,
      schemaVersion: "2.0.0",
    });
    expect(task.steps[2].output).toMatchObject({
      checked: 1,
      ready: true,
      issues: [],
    });
    expect(task.steps[4].state).toBe("pending");
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "approve", revision: task.revision, nodeId: "review" },
    );
    task = await wait(task, "succeeded");
    expect(task.approvals).toHaveLength(1);
    expect(task.steps[4].output).toMatchObject({
      type: "project-readiness",
      projectId: project.id,
    });
    expect(task.steps[0].attempts).toHaveLength(1);
    expect(await fs.readFile(file)).toEqual(before);
    const persisted = JSON.parse(
      await fs.readFile(
        path.join(directory, "workspace/production/tasks", task.id + ".json"),
        "utf8",
      ),
    ) as ProductionTask;
    expect(persisted.state).toBe("succeeded");
    expect(persisted.logs.at(-1)?.message).toContain("完成");
    const boot = await call<{ hasKeys: Record<string, boolean> }>("/bootstrap");
    expect(Object.values(boot.hasKeys).some(Boolean)).toBe(false);
  });
  it("模板复制和版本、App 重启后的暂停恢复、工程变更阻止旧审核，专业编辑仍可用", async () => {
    const overview = await call<ProductionOverview>("/production");
    const builtIn = overview.templates.find(
      (d) => d.id === "project-readiness",
    )!;
    const copied = await call<WorkflowDefinition>("/production/templates", {
      ...builtIn,
      id: "",
      name: "测试自定义模板",
    });
    const updated = await call<WorkflowDefinition>("/production/templates", {
      ...copied,
      version: 2,
      name: "测试自定义模板 v2",
    });
    let task = await call<ProductionTask>("/production/tasks", {
      projectId: project.id,
      workflowId: copied.id,
      version: 1,
      requestId: "app-restart",
    });
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "start", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "pause", revision: task.revision },
    );
    expect(task.state).toBe("paused");
    await close();
    await connect();
    task = await call<ProductionTask>("/production/tasks/" + task.id);
    expect(task.state).toBe("paused");
    expect(task.workflow.version).toBe(1);
    expect(task.workflow.name).toBe(copied.name);
    expect(updated.version).toBe(2);
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "resume", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    expect(task.steps[0].attempts).toHaveLength(1);
    const preview = await call<OperationPreview>(
      "/projects/" + project.id + "/edit",
      {
        label: "专业编辑仍正常",
        commands: [
          { type: "setVolume", clipId: project.clips[0].id, volume: 1.2 },
        ],
      },
    );
    project = await call<Project>(
      "/projects/" + project.id + "/confirm-operation",
      { previewId: preview.id },
    );
    expect(project.clips[0].volume).toBe(1.2);
    const stale = await fetch(
      service.url + "/api/production/tasks/" + task.id + "/control",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "approve",
          revision: task.revision,
          nodeId: "review",
        }),
      },
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      code: "workflow_stale",
      error: expect.stringContaining("工程已变化"),
    });
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "cancel", revision: task.revision },
    );
    expect(task.state).toBe("cancelled");
    expect(task.approvals).toHaveLength(0);
  });
});

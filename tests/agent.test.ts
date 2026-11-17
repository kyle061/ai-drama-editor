import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";
import { startServer } from "../src/server/main";
import type { AppSettings, Project } from "../src/core/types";
import type { ProductionTask } from "../src/core/workflow";
import { withProviderPermissions } from "../src/core/permissions";
let service: Awaited<ReturnType<typeof startServer>>;
let supplier: http.Server;
let directory: string;
let token = "";
let calls = 0;
let fail = false;
let beforeReply: (() => Promise<void>) | undefined;
const script = {
  title: "Fixture script",
  summary: "Explicit test planning",
  narration: "Explicit fixture narration.",
  segments: [
    {
      id: "s1",
      text: "Explicit fixture narration.",
      visual: "Explicit fixture visual",
      durationMs: 10000,
    },
  ],
};
async function call<T>(route: string, body?: unknown): Promise<T> {
  const response = await fetch(service.url + "/api" + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  return value as T;
}
async function connect() {
  const prior = process.env.AUTO_STUDIO_CREDENTIAL_KEY;
  process.env.AUTO_STUDIO_CREDENTIAL_KEY = path.join(directory, "master.key");
  try {
    service = await startServer({
      port: 0,
      directory: path.join(directory, "workspace"),
    });
  } finally {
    if (prior === undefined) delete process.env.AUTO_STUDIO_CREDENTIAL_KEY;
    else process.env.AUTO_STUDIO_CREDENTIAL_KEY = prior;
  }
  token = (
    await (
      await fetch(service.url + "/api/session", {
        headers: { "X-Jingxu-Client": "desktop-v1" },
      })
    ).json()
  ).token;
}
async function close() {
  service.engine.shutdown();
  await new Promise<void>((resolve) => service.server.close(() => resolve()));
}
async function wait(task: ProductionTask, state: string) {
  for (let n = 0; n < 300; n++) {
    const current = await call<ProductionTask>("/production/tasks/" + task.id);
    if (current.state === state) return current;
    if (current.state === "failed") throw new Error(current.error);
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("did not reach " + state);
}
beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "auto-agent-fixture-"));
  await fs.writeFile(path.join(directory, "master.key"), randomBytes(32), {
    mode: 0o600,
  });
  supplier = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    calls++;
    res.setHeader("Content-Type", "application/json");
    if (fail) {
      res.writeHead(429);
      res.end(JSON.stringify({ error: "explicit fixture quota failure" }));
      return;
    }
    const input = JSON.parse(raw) as { messages: { content: string }[] };
    const result = input.messages[0].content.includes("分镜师")
      ? {
          summary: "Explicit test storyboard",
          shots: [
            {
              segmentId: "s1",
              description: "Explicit fixture visual",
              narration: script.narration,
              durationMs: 10000,
            },
          ],
        }
      : script;
    const updatePolicy = beforeReply;
    beforeReply = undefined;
    await updatePolicy?.();
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(result) } }],
        usage: { prompt_tokens: 12, completion_tokens: 6 },
      }),
    );
  });
  await new Promise<void>((resolve) =>
    supplier.listen(0, "127.0.0.1", resolve),
  );
  await connect();
  const boot = await call<{ settings: AppSettings }>("/bootstrap");
  const settings = boot.settings;
  const p = settings.providers.find((p) => p.id === "openai")!;
  p.baseUrl =
    "http://127.0.0.1:" + (supplier.address() as { port: number }).port + "/v1";
  p.model = "explicit-fixture-model";
  p.enabled = true;
  settings.dataScope = withProviderPermissions(settings.dataScope, {
    openai: {
      text: true,
      audio: false,
      frames: false,
      video: false,
    },
  });
  await call("/settings", settings);
  await call("/providers/openai/key", { key: "explicit-fixture-secret" });
});
afterAll(async () => {
  if (service) await close();
  if (supplier)
    await new Promise<void>((resolve) => supplier.close(() => resolve()));
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});
describe("App Agent and hosted encrypted credential integration", () => {
  it("restores credentials after restart and keeps secrets outside projects and UI", async () => {
    expect(
      (await call<{ encryptedStorage: boolean }>("/bootstrap"))
        .encryptedStorage,
    ).toBe(true);
    const encrypted = await fs.readFile(
      path.join(directory, "workspace/secrets/providers.enc.json"),
      "utf8",
    );
    expect(encrypted).not.toContain("explicit-fixture-secret");
    await close();
    await connect();
    expect(
      (await call<{ hasKeys: Record<string, boolean> }>("/bootstrap")).hasKeys
        .openai,
    ).toBe(true);
    const forbidden = await fetch(service.url + "/internal/production-tool", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(forbidden.status).toBe(401);
  });
  it("runs real Go/Python Gateway tools, stops on failure and retries only by operator request", async () => {
    const project = await call<Project>("/projects", {
      name: "Agent fixture project",
      mode: "edit",
      aspect: "16:9",
    });
    const projectFile = path.join(project.directory, "project.json");
    const before = await fs.readFile(projectFile, "utf8");
    let task = await call<ProductionTask>("/production/agents", {
      projectId: project.id,
      requestId: "explicit-agent-fixture",
      article: "This is an explicit fixture article for protocol tests.",
      goal: "Create a factual video plan.",
      mode: "copilot",
      providerId: "openai",
      targetSeconds: 10,
    });
    fail = true;
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "start", revision: task.revision },
    );
    task = await wait(task, "paused");
    expect(calls).toBe(1);
    expect(task.steps[1].requiresRetry).toBe(true);
    expect(task.error).toContain("429");
    await new Promise((r) => setTimeout(r, 100));
    expect(calls).toBe(1);
    await expect(
      call("/production/tasks/" + task.id + "/control", {
        action: "resume",
        revision: task.revision,
      }),
    ).rejects.toThrow("重试");
    fail = false;
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "retry", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    expect(calls).toBe(3);
    expect(task.steps[1].output).toMatchObject({
      result: script,
      model: "explicit-fixture-model",
      usage: { inputTokens: 12, outputTokens: 6 },
      costUSD: null,
    });
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "approve", revision: task.revision, nodeId: "review" },
    );
    task = await wait(task, "succeeded");
    expect(task.steps[4].output).toMatchObject({ type: "article-planning" });
    expect(await fs.readFile(projectFile, "utf8")).toBe(before);
    expect(JSON.stringify(task)).not.toContain("explicit-fixture-secret");
    expect(task.input.agent?.id).toMatch(/^agent_/);
    await close();
    await connect();
    const saved = await call<ProductionTask>("/production/tasks/" + task.id);
    expect(saved.state).toBe("succeeded");
    expect(calls).toBe(3);
  });
  it("checks the live Go budget before every planning call and preserves completed work", async () => {
    const initialCalls = calls;
    const settings = (await call<{ settings: AppSettings }>("/bootstrap"))
      .settings;
    const project = await call<Project>("/projects", {
      name: "Explicit budget policy fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const original = await fs.readFile(
      path.join(project.directory, "project.json"),
      "utf8",
    );
    let task = await call<ProductionTask>("/production/agents", {
      projectId: project.id,
      requestId: "budget-policy-fixture",
      article: "Explicit fixture article for budget enforcement.",
      goal: "Test policy without bypassing configured limits.",
      mode: "auto",
      providerId: "openai",
      targetSeconds: 10,
    });
    const setBudget = async (limit: number | null) => {
      settings.budgetLimit = limit;
      await call("/settings", settings);
    };
    try {
      // Changed after creation: the persisted task may not override current policy.
      await setBudget(1000);
      task = await call<ProductionTask>(
        "/production/tasks/" + task.id + "/control",
        {
          action: "start",
          revision: task.revision,
        },
      );
      task = await wait(task, "paused");
      expect(task.error).toContain("预算上限");
      expect(task.steps[1].requiresRetry).toBe(true);
      expect(calls).toBe(initialCalls);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(calls).toBe(initialCalls);

      await setBudget(null);
      // Change policy while the first call is in flight: the second must recheck it.
      beforeReply = () => setBudget(1000);
      task = await call<ProductionTask>(
        "/production/tasks/" + task.id + "/control",
        {
          action: "retry",
          revision: task.revision,
        },
      );
      task = await wait(task, "paused");
      expect(task.error).toContain("预算上限");
      expect(task.steps[1].state).toBe("succeeded");
      expect(task.steps[2].requiresRetry).toBe(true);
      expect(calls).toBe(initialCalls + 1);

      await setBudget(null);
      task = await call<ProductionTask>(
        "/production/tasks/" + task.id + "/control",
        {
          action: "retry",
          revision: task.revision,
        },
      );
      task = await wait(task, "waiting_approval");
      expect(calls).toBe(initialCalls + 2);
      expect(task.steps[1].attempts).toHaveLength(2);
      expect(
        await fs.readFile(path.join(project.directory, "project.json"), "utf8"),
      ).toBe(original);
      expect(
        (await call<{ settings: AppSettings }>("/bootstrap")).settings
          .budgetSpent,
      ).toBe(settings.budgetSpent);
      await call("/production/tasks/" + task.id + "/control", {
        action: "cancel",
        revision: task.revision,
      });
    } finally {
      beforeReply = undefined;
      await setBudget(null);
    }
  });
});

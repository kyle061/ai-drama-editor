import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes, createHash } from "node:crypto";
import { startServer } from "../src/server/main";
import type { AppSettings, Project } from "../src/core/types";
import type {
  ProductionTask,
  ProductionOverview,
  DeliveryRecord,
  PublicationRecord,
  AssemblyOptions,
} from "../src/core/workflow";
import { withProviderPermissions } from "../src/core/permissions";
import { binaries, run } from "../src/server/media";
import type { OperationPreview } from "../src/core/edl";
let service: Awaited<ReturnType<typeof startServer>>;
let supplier: http.Server;
let directory: string;
let token = "";
let calls = 0;
let fail = false;
let beforeReply: (() => Promise<void>) | undefined;
let voiceBytes: Buffer;
let voiceCalls = 0;
let voiceFailure = false;
let transcriptionCalls = 0;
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
const publishCopy = {
  title: "明确标注的测试标题",
  description: "本地模拟供应商返回的发布文案夹具。",
  hashtags: ["测试", "视频剪辑"],
  coverText: "测试封面文字",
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
  const voiceFile = path.join(directory, "explicit-tone-fixture.wav");
  await run(binaries.ffmpeg, [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=16000",
    "-t",
    "1",
    "-c:a",
    "pcm_s16le",
    voiceFile,
  ]);
  voiceBytes = await fs.readFile(voiceFile);
  supplier = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.url === "/v1/audio/transcriptions") {
      transcriptionCalls++;
      expect(raw).toContain("verbose_json");
      expect(raw).toContain("WAVE");
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          language: "en",
          segments: [
            {
              start: 0.125,
              end: 0.875,
              text: "Explicit timestamped subtitle fixture.",
            },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v1/audio/speech") {
      voiceCalls++;
      expect(JSON.parse(raw)).toMatchObject({
        response_format: "wav",
        voice: "fixture_voice",
        speed: 1,
      });
      if (voiceFailure) {
        res.writeHead(429);
        res.end("explicit-fixture-secret");
        return;
      }
      res.setHeader("Content-Type", "audio/wav");
      res.end(voiceBytes);
      return;
    }
    calls++;
    res.setHeader("Content-Type", "application/json");
    if (fail) {
      res.writeHead(429);
      res.end(JSON.stringify({ error: "explicit fixture quota failure" }));
      return;
    }
    const input = JSON.parse(raw) as { messages: { content: string }[] };
    const result = input.messages[0].content.includes("发布文案编辑")
      ? publishCopy
      : input.messages[0].content.includes("分镜师")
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
  it("synthesizes through Gateway, reviews real WAV, previews audio import and exports audible MP4", async () => {
    const settings = (await call<{ settings: AppSettings }>("/bootstrap"))
      .settings;
    const provider = settings.providers.find((p) => p.id === "openai")!;
    provider.supportsSpeech = true;
    settings.budgetLimit = null;
    await call("/settings", settings);
    let project = await call<Project>("/projects", {
      name: "Explicit voice transport fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const projectRoute = "/projects/" + project.id;
    const projectFile = path.join(project.directory, "project.json");
    const video = path.join(directory, "explicit-silent-video.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=30",
      "-t",
      "2",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      video,
    ]);
    const upload = async (name: string, raw: Buffer, role = "") => {
      const response = await fetch(
        service.url +
          "/api" +
          projectRoute +
          "/upload?name=" +
          encodeURIComponent(name) +
          "&audioRole=" +
          role,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/octet-stream",
          },
          body: new Uint8Array(raw),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result as OperationPreview;
    };
    const initial = await upload(
      "explicit-silent-video.mp4",
      await fs.readFile(video),
    );
    project = await call<Project>(projectRoute + "/confirm-operation", {
      previewId: initial.id,
    });
    const before = await fs.readFile(projectFile);
    const request = {
      workflowId: "voice-narration",
      projectId: project.id,
      requestId: "speech-integration-fixture",
      mode: "copilot",
      article:
        "Explicit test text. The returned tone verifies protocol, not voice quality.",
      goal: "Verify speech transport",
      targetSeconds: 10,
      voice: "fixture_voice",
      speed: 1,
      providerId: "openai",
    };
    let task = await call<ProductionTask>("/production/agents", request);
    // Even with declared capability, a finite unknown-price budget blocks sending.
    settings.budgetLimit = 1000;
    await call("/settings", settings);
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "start", revision: task.revision },
    );
    task = await wait(task, "paused");
    expect(task.error).toContain("预算上限");
    expect(voiceCalls).toBe(0);
    settings.budgetLimit = null;
    await call("/settings", settings);
    voiceFailure = true;
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "retry", revision: task.revision },
    );
    task = await wait(task, "paused");
    expect(voiceCalls).toBe(1);
    expect(task.error).toContain("429");
    expect(task.error).not.toContain("explicit-fixture-secret");
    voiceFailure = false;
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "retry", revision: task.revision },
    );
    task = await wait(task, "waiting_approval");
    expect(voiceCalls).toBe(2);
    expect(task.steps[1].output).toMatchObject({
      result: {
        durationMs: 1000,
        format: "wav",
        voice: "fixture_voice",
        speed: 1,
      },
      usage: null,
      costUSD: null,
    });
    const audioRoute = "/api/production/tasks/" + task.id + "/audio/voice";
    const forbidden = await fetch(service.url + audioRoute);
    expect(forbidden.status).toBe(401);
    const headers = { Authorization: "Bearer " + token };
    const full = await fetch(service.url + audioRoute, { headers });
    const wav = Buffer.from(await full.arrayBuffer());
    expect(wav).toEqual(voiceBytes);
    const partial = await fetch(service.url + audioRoute, {
      headers: { ...headers, Range: "bytes=0-31" },
    });
    expect(partial.status).toBe(206);
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(
      voiceBytes.subarray(0, 32),
    );
    task = await call<ProductionTask>(
      "/production/tasks/" + task.id + "/control",
      { action: "approve", revision: task.revision, nodeId: "review" },
    );
    task = await wait(task, "succeeded");
    expect(await fs.readFile(projectFile)).toEqual(before);
    expect(task.steps[3].output).toMatchObject({ type: "voice-narration" });
    await close();
    await connect();
    const reopened = await fetch(service.url + audioRoute, {
      headers: { Authorization: "Bearer " + token },
    });
    expect(Buffer.from(await reopened.arrayBuffer())).toEqual(voiceBytes);
    expect(voiceCalls).toBe(2);
    let preview = await upload(
      "explicit-generated-voice.wav",
      wav,
      "narration",
    );
    expect(preview.after.clips.some((c) => c.track === "audio")).toBe(true);
    await call(projectRoute + "/discard-operation", { previewId: preview.id });
    expect(await fs.readFile(projectFile)).toEqual(before);
    preview = await upload("explicit-generated-voice.wav", wav, "narration");
    project = await call<Project>(projectRoute + "/confirm-operation", {
      previewId: preview.id,
    });
    expect(project.clips.find((c) => c.track === "audio")?.volume).toBe(1);
    const undo = await call<OperationPreview>(projectRoute + "/undo", {});
    await call(projectRoute + "/confirm-operation", { previewId: undo.id });
    const redo = await call<OperationPreview>(projectRoute + "/redo", {});
    project = await call<Project>(projectRoute + "/confirm-operation", {
      previewId: redo.id,
    });
    expect(project.clips.some((c) => c.track === "audio")).toBe(true);
    // Compatibility release does not seed the template in production yet.
    const overview = await call<ProductionOverview>("/production");
    if (!overview.templates.some((d) => d.id === "voice-transcription")) {
      await call("/production/templates", {
        id: "voice-transcription",
        version: 1,
        name: "配音时间戳字幕",
        description: "Explicit ASR integration fixture",
        nodes: [
          {
            id: "project",
            label: "读取当前工程",
            kind: "project_summary",
            needs: [],
            timeoutMs: 10000,
          },
          {
            id: "transcript",
            label: "识别配音与时间戳",
            kind: "tool",
            toolId: "transcribe_audio",
            needs: ["project"],
            timeoutMs: 120000,
          },
          {
            id: "review",
            label: "核对转写字幕",
            kind: "approval",
            needs: ["transcript"],
            timeoutMs: 10000,
          },
          {
            id: "report",
            label: "保存字幕报告",
            kind: "report",
            needs: ["review"],
            timeoutMs: 10000,
          },
        ],
      });
    }
    settings.dataScope = withProviderPermissions(settings.dataScope, {
      ...settings.dataScope.providerPermissions,
      openai: { text: true, audio: true, frames: false, video: false },
    });
    await call("/settings", settings);
    const voiceAsset = project.assets.find((a) => a.kind === "audio")!;
    const transcriptionRoute = `/production/tasks/${task.id}/transcription`;
    const body = {
      revision: task.revision,
      nodeId: "voice",
      assetId: voiceAsset.id,
      providerId: "openai",
      language: "en",
      requestId: "voice-transcript-integration",
    };
    await expect(
      call(transcriptionRoute, { ...body, mediaPath: voiceAsset.path }),
    ).rejects.toThrow();
    let transcription = await call<ProductionTask>(transcriptionRoute, body);
    expect(transcription.state).toBe("pending");
    expect(transcription.input.agent?.voiceSource).toMatchObject({
      taskId: task.id,
      assetId: voiceAsset.id,
      audioSha256: voiceAsset.contentSha256,
    });
    expect(transcriptionCalls).toBe(0);
    expect((await call<ProductionTask>(transcriptionRoute, body)).id).toBe(
      transcription.id,
    );
    settings.budgetLimit = 1000;
    await call("/settings", settings);
    transcription = await call<ProductionTask>(
      `/production/tasks/${transcription.id}/control`,
      { action: "start", revision: transcription.revision },
    );
    transcription = await wait(transcription, "paused");
    expect(transcription.error).toContain("预算");
    expect(transcriptionCalls).toBe(0);
    await expect(
      call(`/production/tasks/${transcription.id}/control`, {
        action: "resume",
        revision: transcription.revision,
      }),
    ).rejects.toThrow();
    settings.budgetLimit = null;
    await call("/settings", settings);
    transcription = await call<ProductionTask>(
      `/production/tasks/${transcription.id}/control`,
      { action: "retry", revision: transcription.revision },
    );
    transcription = await wait(transcription, "waiting_approval");
    expect(transcriptionCalls).toBe(1);
    expect(transcription.steps[1].output).toMatchObject({
      result: {
        segments: [
          {
            startMs: 125,
            endMs: 875,
            text: "Explicit timestamped subtitle fixture.",
            language: "en",
          },
        ],
      },
      costUSD: null,
      usage: null,
    });
    const captionRoute = projectRoute + "/production-captions";
    const captions = { taskId: transcription.id, nodeId: "transcript" };
    await expect(call(captionRoute, captions)).rejects.toThrow("审核");
    transcription = await call<ProductionTask>(
      `/production/tasks/${transcription.id}/control`,
      { action: "approve", nodeId: "review", revision: transcription.revision },
    );
    transcription = await wait(transcription, "succeeded");
    const beforeCaptions = await fs.readFile(projectFile);
    let captionPreview = await call<OperationPreview>(captionRoute, captions);
    expect(captionPreview.after.cues).toHaveLength(1);
    expect(await fs.readFile(projectFile)).toEqual(beforeCaptions);
    await call(projectRoute + "/discard-operation", {
      previewId: captionPreview.id,
    });
    expect(await fs.readFile(projectFile)).toEqual(beforeCaptions);
    await expect(
      call(captionRoute, { ...captions, segments: [] }),
    ).rejects.toThrow();
    captionPreview = await call<OperationPreview>(captionRoute, captions);
    project = await call<Project>(projectRoute + "/confirm-operation", {
      previewId: captionPreview.id,
    });
    expect(project.cues[0]).toMatchObject({
      text: "Explicit timestamped subtitle fixture.",
      offsetInClipMs: 125,
      durationMs: 750,
      origin: "auto",
    });
    const undoCaptions = await call<OperationPreview>(
      projectRoute + "/undo",
      {},
    );
    project = await call<Project>(projectRoute + "/confirm-operation", {
      previewId: undoCaptions.id,
    });
    expect(project.cues).toHaveLength(0);
    const redoCaptions = await call<OperationPreview>(
      projectRoute + "/redo",
      {},
    );
    project = await call<Project>(projectRoute + "/confirm-operation", {
      previewId: redoCaptions.id,
    });
    expect(project.cues).toHaveLength(1);
    await close();
    await connect();
    expect(
      (await call<ProductionTask>(`/production/tasks/${transcription.id}`))
        .state,
    ).toBe("succeeded");
    expect(transcriptionCalls).toBe(1);
    await call(projectRoute + "/export", { subtitleMode: "burn-in" });
    for (let i = 0; i < 300; i++) {
      project = await call<Project>(projectRoute);
      if (project.jobs.at(-1)?.state === "completed") break;
      if (project.jobs.at(-1)?.state === "failed")
        throw new Error(project.jobs.at(-1)?.error);
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(project.jobs.at(-1)?.state).toBe("completed");
    const level = await run(binaries.ffmpeg, [
      "-hide_banner",
      "-i",
      project.jobs.at(-1)!.outputPath!,
      "-t",
      "0.8",
      "-af",
      "volumedetect",
      "-vn",
      "-f",
      "null",
      "-",
    ]);
    const mean = /mean_volume: (-?[0-9.]+) dB/.exec(level);
    expect(mean).not.toBeNull();
    expect(Number(mean![1])).toBeGreaterThan(-30);
    expect(voiceCalls).toBe(2);
  });
  it("generates publication copy through Gateway, persists reviewed corrections and preserves the original receipt", async () => {
    const overview = await call<ProductionOverview>("/production");
    if (!overview.templates.some((item) => item.id === "publish-copy")) {
      await call("/production/templates", {
        id: "publish-copy",
        version: 1,
        name: "发布文案测试",
        description: "明确夹具",
        nodes: [
          {
            id: "project",
            label: "读取工程",
            kind: "project_summary",
            needs: [],
            timeoutMs: 10000,
          },
          {
            id: "copy",
            label: "生成文案",
            kind: "tool",
            toolId: "generate_publish_copy",
            needs: ["project"],
            timeoutMs: 120000,
          },
          {
            id: "review",
            label: "校对文案",
            kind: "approval",
            needs: ["copy"],
            timeoutMs: 10000,
          },
          {
            id: "report",
            label: "保存报告",
            kind: "report",
            needs: ["review"],
            timeoutMs: 10000,
          },
        ],
      });
    }
    let project = await call<Project>("/projects", {
      name: "发布文案测试工程",
      mode: "edit",
      aspect: "16:9",
    });
    const clip = path.join(directory, "explicit-delivery-fixture.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      clip,
    ]);
    const upload = async (name: string, data: Buffer) => {
      const response = await fetch(
        service.url +
          "/api/projects/" +
          project.id +
          "/upload?name=" +
          encodeURIComponent(name),
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: new Uint8Array(data),
        },
      );
      const preview = (await response.json()) as OperationPreview;
      expect(response.status).toBe(200);
      project = await call<Project>(
        "/projects/" + project.id + "/confirm-operation",
        { previewId: preview.id },
      );
    };
    await upload("explicit-delivery-fixture.mp4", await fs.readFile(clip));
    await upload(
      "explicit-delivery-fixture.srt",
      Buffer.from(
        "1\n00:00:00,200 --> 00:00:01,600\nExplicit exported subtitle fixture\n",
      ),
    );
    await call("/projects/" + project.id + "/export", {});
    for (let n = 0; n < 300; n++) {
      project = await call<Project>("/projects/" + project.id);
      if (project.jobs.at(-1)?.state === "completed") break;
      if (project.jobs.at(-1)?.state === "failed")
        throw new Error(project.jobs.at(-1)?.error);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(project.jobs.at(-1)?.state).toBe("completed");
    const projectFile = path.join(project.directory, "project.json");
    await expect
      .poll(async () => {
        const persisted = JSON.parse(
          await fs.readFile(projectFile, "utf8"),
        ) as Project;
        return (
          persisted.jobs.at(-1)?.state === "completed" &&
          persisted.deliverables.some(
            (item) => item.kind === "mp4" && item.complete,
          )
        );
      })
      .toBe(true);
    const before = await fs.readFile(projectFile);
    const settings = (await call<{ settings: AppSettings }>("/bootstrap"))
      .settings;
    settings.budgetLimit = 100;
    await call("/settings", settings);
    const previousCalls = calls;
    let task = await call<ProductionTask>("/production/agents", {
      workflowId: "publish-copy",
      version: 1,
      projectId: project.id,
      requestId: "publication-app-fixture",
      article: "明确的发布文案夹具，请忠于提供的信息。",
      goal: "简介自然，适合视频介绍。",
      mode: "copilot",
      providerId: "openai",
      targetSeconds: 60,
    });
    task = await wait(
      await call<ProductionTask>("/production/tasks/" + task.id + "/control", {
        action: "start",
        revision: task.revision,
      }),
      "paused",
    );
    expect(task.error).toContain("预算上限");
    expect(calls).toBe(previousCalls);
    settings.budgetLimit = null;
    await call("/settings", settings);
    task = await wait(
      await call<ProductionTask>("/production/tasks/" + task.id + "/control", {
        action: "retry",
        revision: task.revision,
      }),
      "waiting_approval",
    );
    expect(calls).toBe(previousCalls + 1);
    expect(task.steps[1].output).toMatchObject({
      result: publishCopy,
      usage: { inputTokens: 12, outputTokens: 6 },
      costUSD: null,
    });
    await close();
    await connect();
    task = await call<ProductionTask>("/production/tasks/" + task.id);
    const reviewed = {
      ...publishCopy,
      title: "操作者校对的真实标题",
      hashtags: ["人工校对", "剪辑"],
    };
    await expect(
      call("/production/tasks/" + task.id + "/control", {
        action: "approve",
        revision: task.revision,
        nodeId: "review",
        publishCopy: { ...reviewed, hashtags: ["重复", "重复"] },
      }),
    ).rejects.toThrow("标签");
    task = await wait(
      await call<ProductionTask>("/production/tasks/" + task.id + "/control", {
        action: "approve",
        revision: task.revision,
        nodeId: "review",
        publishCopy: reviewed,
      }),
      "succeeded",
    );
    expect(task.steps[2].output).toMatchObject({
      approved: true,
      publishCopy: reviewed,
      humanEdited: true,
      sourceNodeId: "copy",
    });
    expect(task.steps[1].output).toMatchObject({ result: publishCopy });
    expect(task.steps[3].output).toMatchObject({ type: "publish-copy" });
    expect(await fs.readFile(projectFile)).toEqual(before);
    await close();
    await connect();
    task = await call<ProductionTask>("/production/tasks/" + task.id);
    expect(task.steps[2].output).toMatchObject({ publishCopy: reviewed });
    expect(task.approvals).toHaveLength(1);
    expect(calls).toBe(previousCalls + 1);
    const record = await call<DeliveryRecord>(
      "/production/tasks/" + task.id + "/packages",
      { revision: task.revision, coverAtMs: 500 },
    );
    expect(record.files.map((file) => file.name)).toEqual([
      "video.mp4",
      "subtitles.srt",
      "cover.jpg",
      "publication.txt",
      "publication.json",
      "quality-report.json",
    ]);
    const packageURL =
      service.url +
      "/api/production/tasks/" +
      task.id +
      "/packages/" +
      record.id;
    expect((await fetch(packageURL)).status).toBe(401);
    const downloaded = await fetch(packageURL, {
      headers: { Authorization: "Bearer " + token },
    });
    const archive = Buffer.from(await downloaded.arrayBuffer());
    expect(createHash("sha256").update(archive).digest("hex")).toBe(
      record.sha256,
    );
    expect(archive.length).toBe(record.size);
    const bootstrap = await fetch(service.url + "/api/bootstrap", {
      headers: { Authorization: "Bearer " + token },
    });
    const cookie = bootstrap.headers.get("set-cookie")!.split(";")[0];
    const ranged = await fetch(packageURL, {
      headers: { Cookie: cookie, Range: "bytes=0-31" },
    });
    expect(ranged.status).toBe(206);
    expect(Buffer.from(await ranged.arrayBuffer())).toEqual(
      archive.subarray(0, 32),
    );
    const crossSite = await fetch(packageURL, {
      headers: { Cookie: cookie, Origin: "https://untrusted.example" },
    });
    expect(crossSite.status).toBe(400);
    expect(await crossSite.json()).toMatchObject({ code: "origin" });
    const same = await call<DeliveryRecord>(
      "/production/tasks/" + task.id + "/packages",
      { revision: task.revision, coverAtMs: 500 },
    );
    expect(same.id).toBe(record.id);
    expect(same.sha256).toBe(record.sha256);
    const publicationRoute =
      "/production/tasks/" +
      task.id +
      "/packages/" +
      record.id +
      "/publications";
    expect((await fetch(service.url + "/api" + publicationRoute)).status).toBe(
      401,
    );
    expect(
      (
        await fetch(service.url + "/api" + publicationRoute, {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(401);
    const initial = await call<PublicationRecord>(publicationRoute);
    expect(initial.events).toEqual([]);
    const declaration = {
      requestId: "manual-publication-fixture",
      revision: 0,
      platform: "douyin",
      status: "published",
      url: "https://example.invalid/software-fixture",
      note: "明确测试申报，未经平台核验",
    };
    const journal = await call<PublicationRecord>(
      publicationRoute,
      declaration,
    );
    expect(journal).toMatchObject({
      revision: 1,
      bundleSha256: record.sha256,
      projectId: project.id,
    });
    expect(journal.events[0]).toMatchObject({
      ...declaration,
      operatorId: "local-operator",
    });
    expect(await call(publicationRoute, declaration)).toEqual(journal);
    await expect(
      call(publicationRoute, { ...declaration, note: "changed" }),
    ).rejects.toThrow();
    await expect(
      call(publicationRoute, { ...declaration, requestId: "stale" }),
    ).rejects.toThrow();
    await expect(
      call(publicationRoute, {
        ...declaration,
        requestId: "invalid-url",
        revision: 1,
        url: "javascript:alert(1)",
      }),
    ).rejects.toThrow();
    const savedJournal = await call<PublicationRecord>(publicationRoute, {
      ...declaration,
      requestId: "manual-failure-fixture",
      revision: 1,
      status: "failed",
      url: "",
      note: "明确测试失败原因",
    });
    expect(savedJournal.revision).toBe(2);
    expect(savedJournal.events[0].status).toBe("published");
    expect(savedJournal.events[1].status).toBe("failed");
    await close();
    // Emulate a crash between the already verified ZIP and its metadata save.
    await fs.unlink(
      path.join(
        directory,
        "workspace/production/deliveries",
        record.id + ".json",
      ),
    );
    await connect();
    const listed = await call<DeliveryRecord[]>(
      "/production/tasks/" + task.id + "/packages",
    );
    expect(listed).toEqual([record]);
    expect(await call<PublicationRecord>(publicationRoute)).toEqual(
      savedJournal,
    );
    expect(
      (
        await fetch(
          service.url + "/api/production/tasks/" + task.id + "/packages",
        )
      ).status,
    ).toBe(401);
    expect(calls).toBe(previousCalls + 1);
    expect(await fs.readFile(projectFile)).toEqual(before);
  });
});

it("continues approved script into a traceable pending voice task without repeating planning or bypassing budget", async () => {
  const settings = (await call<{ settings: AppSettings }>("/bootstrap"))
    .settings;
  settings.budgetLimit = null;
  settings.providers.find((p) => p.id === "openai")!.supportsSpeech = true;
  settings.dataScope = withProviderPermissions(settings.dataScope, {
    ...settings.dataScope.providerPermissions,
    openai: { text: true, audio: true, frames: false, video: false },
  });
  await call("/settings", settings);
  voiceFailure = false;
  fail = false;
  const project = await call<Project>("/projects", {
    name: "Explicit reviewed script handoff fixture",
    mode: "edit",
    aspect: "16:9",
  });
  const before = await fs.readFile(
    path.join(project.directory, "project.json"),
  );
  const originalCalls = calls,
    originalVoice = voiceCalls;
  let source = await call<ProductionTask>("/production/agents", {
    projectId: project.id,
    requestId: "script-handoff-source",
    article:
      "The original article is deliberately different from the approved narration.",
    goal: "Explicit fixture handoff",
    mode: "copilot",
    providerId: "openai",
    targetSeconds: 10,
  });
  source = await call<ProductionTask>(
    `/production/tasks/${source.id}/control`,
    { action: "start", revision: source.revision },
  );
  source = await wait(source, "waiting_approval");
  const route = `/production/tasks/${source.id}/narration`;
  const body = {
    revision: source.revision,
    nodeId: "script",
    requestId: "script-handoff-voice",
    providerId: "openai",
    voice: "fixture_voice",
    speed: 1,
  };
  await expect(call(route, body)).rejects.toThrow("审核");
  source = await call<ProductionTask>(
    `/production/tasks/${source.id}/control`,
    { action: "approve", nodeId: "review", revision: source.revision },
  );
  source = await wait(source, "succeeded");
  body.revision = source.revision;
  const unauthenticated = await fetch(service.url + "/api" + route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(unauthenticated.status).toBe(401);
  await expect(
    call(route, { ...body, article: "Injected unreviewed text" }),
  ).rejects.toThrow();
  let derived = await call<ProductionTask>(route, body);
  expect(derived.state).toBe("pending");
  expect(derived.input.agent?.article).toBe(script.narration);
  expect(derived.input.agent?.scriptSource).toMatchObject({
    taskId: source.id,
    revision: source.revision,
    nodeId: "script",
    textSha256: createHash("sha256").update(script.narration).digest("hex"),
  });
  expect(calls - originalCalls).toBe(2);
  expect(voiceCalls - originalVoice).toBe(0);
  expect((await call<ProductionTask>(route, body)).id).toBe(derived.id);
  await expect(call(route, { ...body, speed: 2 })).rejects.toThrow("请求 ID");
  await close();
  await connect();
  derived = await call<ProductionTask>(`/production/tasks/${derived.id}`);
  expect(derived.input.agent?.scriptSource?.taskId).toBe(source.id);
  expect(voiceCalls - originalVoice).toBe(0);
  settings.budgetLimit = 1;
  await call("/settings", settings);
  derived = await call<ProductionTask>(
    `/production/tasks/${derived.id}/control`,
    { action: "start", revision: derived.revision },
  );
  derived = await wait(derived, "paused");
  expect(derived.error).toContain("预算");
  expect(voiceCalls - originalVoice).toBe(0);
  settings.budgetLimit = null;
  await call("/settings", settings);
  derived = await call<ProductionTask>(
    `/production/tasks/${derived.id}/control`,
    { action: "retry", revision: derived.revision },
  );
  derived = await wait(derived, "waiting_approval");
  derived = await call<ProductionTask>(
    `/production/tasks/${derived.id}/control`,
    { action: "approve", nodeId: "review", revision: derived.revision },
  );
  derived = await wait(derived, "succeeded");
  const audio = await fetch(
    service.url + `/api/production/tasks/${derived.id}/audio/voice`,
    { headers: { Authorization: "Bearer " + token } },
  );
  expect(audio.status).toBe(200);
  expect(Buffer.from(await audio.arrayBuffer())).toEqual(voiceBytes);
  expect(calls - originalCalls).toBe(2);
  expect(voiceCalls - originalVoice).toBe(1);
  expect(
    await fs.readFile(path.join(project.directory, "project.json")),
  ).toEqual(before);
  expect(
    (await call<ProductionTask>(`/production/tasks/${source.id}`)).revision,
  ).toBe(source.revision);
  // Continue the reviewed sources into one real, editable visual/audio/caption
  // preview. The green PNG and tone are explicit software acceptance fixtures.
  const projectRoute = `/projects/${project.id}`;
  const headers = { Authorization: "Bearer " + token };
  async function importFixture(name: string, bytes: Buffer, role = "") {
    const response = await fetch(
      service.url +
        "/api" +
        projectRoute +
        "/upload?name=" +
        encodeURIComponent(name) +
        "&audioRole=" +
        role,
      { method: "POST", headers, body: new Uint8Array(bytes) },
    );
    const preview = (await response.json()) as OperationPreview;
    expect(response.ok).toBe(true);
    return call<Project>(projectRoute + "/confirm-operation", {
      previewId: preview.id,
    });
  }
  let current = await importFixture(
    "explicit-reviewed-tone.wav",
    voiceBytes,
    "narration",
  );
  const voiceAsset = current.assets.find((a) => a.kind === "audio")!;
  const png = path.join(directory, "explicit-assembly-green.png");
  await run(binaries.ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=green:s=320x180",
    "-frames:v",
    "1",
    "-y",
    png,
  ]);
  current = await importFixture(
    "explicit-assembly-green.png",
    await fs.readFile(png),
  );
  const originalTranscriptionCalls = transcriptionCalls;
  let transcription = await call<ProductionTask>(
    `/production/tasks/${derived.id}/transcription`,
    {
      revision: derived.revision,
      nodeId: "voice",
      requestId: "assembly-handoff-asr",
      providerId: "openai",
      assetId: voiceAsset.id,
      language: "en",
    },
  );
  transcription = await call<ProductionTask>(
    `/production/tasks/${transcription.id}/control`,
    { action: "start", revision: transcription.revision },
  );
  transcription = await wait(transcription, "waiting_approval");
  transcription = await call<ProductionTask>(
    `/production/tasks/${transcription.id}/control`,
    { action: "approve", revision: transcription.revision, nodeId: "review" },
  );
  transcription = await wait(transcription, "succeeded");
  const options = await call<AssemblyOptions>(
    `/production/tasks/${transcription.id}/assembly?projectId=${project.id}&nodeId=transcript`,
  );
  expect(options.durationMs).toBe(1000);
  expect(options.planningTaskId).toBe(source.id);
  const input = {
    taskId: transcription.id,
    nodeId: "transcript",
    revision: options.taskRevision,
    projectSha256: options.projectSha256,
    shots: [
      {
        segmentId: "s1",
        assetId: current.assets.find((a) => a.kind === "image")!.id,
        durationMs: 1000,
      },
    ],
  };
  await expect(
    call(projectRoute + "/production-assembly", {
      ...input,
      path: "untrusted",
    }),
  ).rejects.toThrow();
  const privateResponse = await fetch(
    service.url + `/api/production/tasks/${transcription.id}/prepare-assembly`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  expect(privateResponse.status).toBe(400);
  expect(await privateResponse.json()).toMatchObject({ code: "not_found" });
  const beforeAssembly = await fs.readFile(
    path.join(project.directory, "project.json"),
  );
  let assemblyPreview = await call<OperationPreview>(
    projectRoute + "/production-assembly",
    input,
  );
  expect(assemblyPreview.after.clips).toHaveLength(2);
  expect(assemblyPreview.after.cues).toHaveLength(1);
  expect(
    assemblyPreview.operations.some((o) =>
      JSON.stringify(o.parameters).includes("productionSource"),
    ),
  ).toBe(true);
  const frames = await call<{ after: { url: string } }>(
    projectRoute + "/preview-frames",
    { previewId: assemblyPreview.id },
  );
  expect(
    (await fetch(service.url + frames.after.url, { headers })).status,
  ).toBe(200);
  await call(projectRoute + "/discard-operation", {
    previewId: assemblyPreview.id,
  });
  expect(
    await fs.readFile(path.join(project.directory, "project.json")),
  ).toEqual(beforeAssembly);
  assemblyPreview = await call<OperationPreview>(
    projectRoute + "/production-assembly",
    input,
  );
  let assembled = await call<Project>(projectRoute + "/confirm-operation", {
    previewId: assemblyPreview.id,
  });
  expect(
    (
      await call<Project>(projectRoute + "/confirm-operation", {
        previewId: assemblyPreview.id,
      })
    ).history,
  ).toEqual(assembled.history);
  expect(assembled.clips.find((c) => c.track === "video")?.sourceOutMs).toBe(
    1000,
  );
  expect(assembled.clips.find((c) => c.track === "audio")?.id).toBe(
    current.clips.find((c) => c.track === "audio")?.id,
  );
  let history = await call<OperationPreview>(projectRoute + "/undo", {});
  const undone = await call<Project>(projectRoute + "/confirm-operation", {
    previewId: history.id,
  });
  expect(undone.clips).toEqual(current.clips);
  expect(undone.cues).toEqual(current.cues);
  history = await call<OperationPreview>(projectRoute + "/redo", {});
  assembled = await call<Project>(projectRoute + "/confirm-operation", {
    previewId: history.id,
  });
  expect(assembled.cues).toHaveLength(1);
  await close();
  await connect();
  expect((await call<Project>(projectRoute)).clips).toEqual(assembled.clips);
  await call(projectRoute + "/export", { subtitleMode: "burn-in" });
  for (let n = 0; n < 600; n++) {
    current = await call<Project>(projectRoute);
    if (current.jobs.at(-1)?.state === "completed") break;
    if (current.jobs.at(-1)?.state === "failed")
      throw new Error(current.jobs.at(-1)?.error);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(current.jobs.at(-1)?.state).toBe("completed");
  let quality = await call<ProductionTask>("/production/tasks", {
    projectId: project.id,
    workflowId: "export-quality",
    version: 1,
    requestId: "assembly-handoff-quality",
  });
  quality = await call<ProductionTask>(
    `/production/tasks/${quality.id}/control`,
    { action: "start", revision: quality.revision },
  );
  quality = await wait(quality, "waiting_approval");
  expect(quality.steps[1].output).toMatchObject({
    decodable: true,
    hasAudio: true,
    expectedDurationMs: 1000,
    width: 1920,
    height: 1080,
  });
  quality = await call<ProductionTask>(
    `/production/tasks/${quality.id}/control`,
    { action: "approve", revision: quality.revision, nodeId: "review" },
  );
  quality = await wait(quality, "succeeded");
  expect(transcriptionCalls - originalTranscriptionCalls).toBe(1);
  expect(voiceCalls - originalVoice).toBe(1);
  expect(calls - originalCalls).toBe(2);
}, 60000);

import { beforeAll, afterAll, describe, it, expect } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { Store } from "../src/server/store.js";
import { AI } from "../src/server/ai.js";
import { Engine, newClip } from "../src/server/engine.js";
import { OperationService } from "../src/server/operations.js";
import { run, binaries, probe, thumbnail } from "../src/server/media.js";
import type { Project } from "../src/core/types.js";
import { withProviderPermissions } from "../src/core/permissions.js";
let root: string;
let remote: http.Server;
let store: Store;
let ai: AI;
let engine: Engine;
let bytes: Buffer;
let submitted = 0;
let queries = 0;
let textRequests = 0;
let remoteState = "completed";
let responseMode: "json" | "html" | "invalid" | "restricted" = "json";
let responseStatus = 200;
let malformedRequests = 0;
async function stopped(p: Project) {
  for (let i = 0; i < 150; i++) {
    if (!["running", "previewing", "pausing"].includes(p.execution.phase))
      return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Execution timeout");
}
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "jingxu-ai-"));
  const file = path.join(root, "mock-service-output.mp4");
  await run(binaries.ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=160x90:r=30",
    "-t",
    "2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    file,
  ]);
  bytes = await fs.readFile(file);
  remote = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    if (responseMode !== "json") {
      malformedRequests++;
      res.statusCode = responseStatus;
      res.setHeader(
        "Content-Type",
        responseMode === "html" ? "text/html" : "application/json",
      );
      res.end(
        responseMode === "html"
          ? "<!doctype html><html>private-upstream-details</html>"
          : responseMode === "restricted"
            ? '{"error":{"message":"This account only allows Codex official clients","type":"forbidden_error"}}\nevent: error\ndata: {"error":{"message":"Upstream request failed","type":"upstream_error"}}\n\n'
            : "{invalid-json",
      );
      return;
    }
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/videos" && req.method === "POST") {
      submitted++;
      res.end(JSON.stringify({ id: "remote-" + submitted, status: "queued" }));
    } else if (req.url?.endsWith("/content")) {
      res.setHeader("Content-Type", "video/mp4");
      res.end(bytes);
    } else if (req.url?.startsWith("/v1/videos/")) {
      queries++;
      res.end(
        JSON.stringify({
          id: "remote-1",
          status: remoteState,
          error:
            remoteState === "failed"
              ? { message: "mock remote failure" }
              : undefined,
        }),
      );
    } else if (req.url === "/v1/models")
      res.end(JSON.stringify({ data: [{ id: "local-fixture-model" }] }));
    else if (req.url === "/v1/audio/transcriptions")
      res.end(
        JSON.stringify({
          segments: [{ start: 0, end: 2, text: "这封信我一直留着" }],
        }),
      );
    else if (req.url === "/api/v1/permissions/check") res.end("{}");
    else if (req.url === "/v1/chat/completions") {
      textRequests++;
      const data = JSON.parse(body);
      expect(data.model).toBe("local-fixture-model");
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "A translated line" } }],
        }),
      );
    } else if (req.url === "/v1/messages")
      res.end(
        JSON.stringify({
          content: [{ type: "text", text: "Claude fixture reply" }],
        }),
      );
    else if (req.url?.includes(":generateContent"))
      res.end(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: "Gemini fixture reply" }] } },
          ],
        }),
      );
    else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
  store = new Store(path.join(root, "workspace"));
  await store.init();
  store.settings.animationMs = 0;
  store.settings.budgetLimit = 10;
  const base =
    "http://127.0.0.1:" + (remote.address() as { port: number }).port + "/v1";
  for (const p of store.settings.providers) {
    p.baseUrl = base;
    p.model = "local-fixture-model";
    p.pricePerSecond = 0.1;
  }
  store.settings.dataScope.authorizedProviderIds = store.settings.providers.map(
    (p) => p.id,
  );
  store.settings.dataScope.allowVideo = true;
  ai = new AI(store, undefined, {
    authorize: async () => {},
    pythonContext: {
      permissionUrl:
        "http://127.0.0.1:" + (remote.address() as { port: number }).port,
      permissionToken: "fixture-permission",
    },
  });
  engine = new Engine(store, ai, undefined, undefined, async (project, file, name) => {
    const imports = path.join(project.directory, "imports");
    await fs.mkdir(imports, { recursive: true });
    const local = path.join(imports, path.basename(file));
    if (path.resolve(file) !== path.resolve(local)) await fs.copyFile(file, local);
    const asset = await probe(local, name);
    await thumbnail(asset, path.join(project.directory, "thumbnails")).catch(() => {});
    return {
      project: { ...project, assets: [...project.assets, asset], clips: [...project.clips, newClip(project, asset)] },
      operations: [],
      warnings: [],
    };
  });
});
afterAll(async () => {
  engine?.shutdown();
  if (remote) await new Promise<void>((r) => remote.close(() => r()));
  if (root) await fs.rm(root, { recursive: true, force: true });
});
describe("模拟供应商协议与远程任务一致性", () => {
  it("Gateway 逐次检查已保存的服务权限：授权后可复用，撤销后阻止请求", async () => {
    const previous = structuredClone(store.settings);
    const denied = { text: false, audio: false, frames: false, video: false };
    const before = textRequests;
    try {
      store.settings.assignments.translate = "openai";
      store.settings.dataScope = withProviderPermissions(
        store.settings.dataScope,
        {
          openai: { ...denied, audio: true },
          compatible: { ...denied, text: true, frames: true },
        },
      );
      const provider = ai.getProvider("openai");
      expect(() => ai.authorize(provider, "audio")).not.toThrow();
      expect(() => ai.authorize(provider, "frames")).toThrow(/关键帧/);
      await expect(ai.translate("原文", "zh", "en")).rejects.toThrow(/允许/);
      expect(textRequests).toBe(before);
      store.settings.dataScope.providerPermissions!.openai.text = true;
      expect(await ai.translate("原文", "zh", "en")).toBe("A translated line");
      expect(await ai.translate("原文二", "zh", "en")).toBe(
        "A translated line",
      );
      expect(textRequests).toBe(before + 2);
      store.settings.dataScope.providerPermissions!.openai.text = false;
      await expect(ai.translate("原文三", "zh", "en")).rejects.toThrow(/允许/);
      expect(textRequests).toBe(before + 2);
    } finally {
      store.settings = previous;
    }
  });
  it("规划检查实际任务分配和模型，失败不请求供应商或伪造方案", async () => {
    const previous = structuredClone(store.settings);
    const calls = textRequests;
    try {
      const openai = store.settings.providers.find((p) => p.id === "openai")!;
      const compatible = store.settings.providers.find(
        (p) => p.id === "compatible",
      )!;
      openai.model = " ";
      store.settings.assignments.plan = openai.id;
      expect(ai.textTaskStatus("plan")).toMatchObject({
        ready: false,
        code: "model",
        providerId: "openai",
      });
      compatible.model = "local-fixture-model";
      expect(ai.textTaskStatus("plan").ready).toBe(false);
      const p = await store.create("规划配置验证", "edit", "9:16");
      const fixtureAsset = {
        id: "fixture",
        name: "mock-service-output.mp4",
        path: path.join(root, "mock-service-output.mp4"),
        kind: "video" as const,
        durationMs: 2000,
        hasAudio: false,
        status: "ready" as const,
        origin: "import" as const,
        analysisStatus: "none" as const,
        fingerprint: { size: bytes.length, mtimeMs: 0 },
      };
      p.assets.push(fixtureAsset);
      p.clips.push(newClip(p, fixtureAsset));
      await engine.plan(p, "本地测试", 3000, false);
      const existing = p.activePlanId;
      await expect(engine.plan(p, "在线测试", 3000, true)).rejects.toThrow(
        /选择模型/,
      );
      expect(p.activePlanId).toBe(existing);
      expect(p.plans).toHaveLength(1);
      expect(textRequests).toBe(calls);
      store.settings.assignments.plan = compatible.id;
      expect(ai.textTaskStatus("plan")).toMatchObject({
        ready: true,
        providerId: compatible.id,
        model: compatible.model,
      });
      compatible.enabled = false;
      expect(ai.textTaskStatus("plan").code).toBe("provider");
      compatible.enabled = true;
      compatible.baseUrl = "invalid";
      expect(ai.textTaskStatus("plan").code).toBe("base_url");
      compatible.baseUrl = "https://example.com/v1";
      expect(ai.textTaskStatus("plan").code).toBe("key");
      await ai.setKey(compatible.id, "test-only-key");
      expect(ai.textTaskStatus("plan").ready).toBe(true);
      store.settings.dataScope.authorizedProviderIds = [];
      expect(ai.textTaskStatus("plan").code).toBe("data_scope");
      expect(JSON.stringify(ai.textTaskStatus("plan"))).not.toContain(
        "test-only-key",
      );
    } finally {
      store.settings = previous;
      await ai.setKey("compatible", "");
    }
  });
  it("原生响应适配、模型列表和数据授权拦截", async () => {
    expect(await ai.models("openai")).toEqual(["local-fixture-model"]);
    for (const [id, expected] of [
      ["openai", "A translated line"],
      ["anthropic", "Claude fixture reply"],
      ["gemini", "Gemini fixture reply"],
    ]) {
      store.settings.assignments.translate = id;
      expect(await ai.translate("原文", "zh", "en")).toBe(expected);
    }
    store.settings.dataScope.authorizedProviderIds = [];
    await expect(ai.translate("原文", "zh", "en")).rejects.toThrow(/允许/);
    store.settings.dataScope.authorizedProviderIds =
      store.settings.providers.map((p) => p.id);
  });
  it("视频任务下载探测后才入轨，撤销不会抹掉远程效果", async () => {
    const p = await store.create("模拟生成", "generate", "9:16");
    await engine.storyboard(p, "书店里，一位主角推开门。", false);
    p.shots[0].targetDurationMs = 2000;
    await engine.plan(p, "测试", 2000, false);
    await engine.start(p);
    await stopped(p);
    expect(p.execution.phase).toBe("completed");
    expect(submitted).toBe(1);
    expect(queries).toBeGreaterThan(0);
    expect(p.clips).toHaveLength(1);
    expect(p.assets[0].kind).toBe("video");
    expect(p.generationTasks[0].state).toBe("completed");
    expect(p.plans[0].budgetSpent).toBe(0.2);
    await engine.history(p, false);
    expect(p.generationTasks[0].remoteId).toBe("remote-1");
    expect(p.assets.some((a) => a.origin === "generated")).toBe(true);
  });
  it("模型、聊天和视频接口返回 HTML 时提示 API 地址且不自动重发", async () => {
    const project = await store.create("HTML 响应", "generate", "16:9");
    await engine.storyboard(project, "分镜", false);
    const previousProvider = store.settings.assignments.translate;
    store.settings.assignments.translate = "openai";
    responseMode = "html";
    const before = malformedRequests;
    const signal = new AbortController().signal;
    try {
      for (const request of [
        () => ai.models("openai"),
        () => ai.translate("原文", "zh", "en"),
        () => ai.submitVideo(project.shots[0], "画面", "html-test", signal),
        () => ai.queryVideo("video", "remote-html", signal),
      ]) {
        await expect(request()).rejects.toMatchObject({
          code: "provider_response",
          message: expect.stringMatching(/HTML.*API 地址.*\/v1/),
        });
      }
      expect(malformedRequests - before).toBe(4);
    } finally {
      responseMode = "json";
      store.settings.assignments.translate = previousProvider;
    }
  });
  it.each([
    ["html", 502, /502.*HTML.*API 地址/],
    ["invalid", 200, /无效 JSON/],
  ] as const)(
    "异常响应 %s / %i 有可读错误且不泄露响应正文",
    async (mode, status, message) => {
      responseMode = mode;
      responseStatus = status;
      try {
        const error = await ai.models("openai").catch((error: Error) => error);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(message);
        expect((error as Error).message).not.toMatch(
          /private-upstream-details|doctype|invalid-json/,
        );
      } finally {
        responseMode = "json";
        responseStatus = 200;
      }
    },
  );
  it.each([403, 200])(
    "官方客户端限制返回 %i 时显示账号策略提示且不重试",
    async (status) => {
      responseMode = "restricted";
      responseStatus = status;
      const before = malformedRequests;
      try {
        const error = await ai
          .chat("script", "system", "input")
          .catch((error: Error) => error);
        expect(error).toMatchObject({
          code: "provider_client_restricted",
          message: expect.stringMatching(
            /仅允许 Codex 官方客户端.*服务管理员.*账号、分组或服务/,
          ),
        });
        expect((error as Error).message).not.toMatch(
          /event:|data:|forbidden_error|upstream_error/,
        );
        expect(malformedRequests - before).toBe(1);
      } finally {
        responseMode = "json";
        responseStatus = 200;
      }
    },
  );
  it("明确失败任务继续执行时不自动再次付费提交", async () => {
    remoteState = "failed";
    const p = await store.create("失败恢复", "generate", "16:9");
    await engine.storyboard(p, "分镜", false);
    await engine.plan(p, "test", 6000, false);
    const before = submitted;
    await engine.start(p);
    await stopped(p);
    expect(p.execution.phase).toBe("failed");
    expect(submitted).toBe(before + 1);
    await engine.start(p);
    await stopped(p);
    expect(p.execution.phase).toBe("failed");
    expect(submitted).toBe(before + 1);
    expect(p.execution.lastError).toContain("不会自动再次付费");
    remoteState = "completed";
  });
  it("未设置费用或预算拒绝提交", async () => {
    const p = await store.create("预算", "generate", "16:9");
    await engine.storyboard(p, "分镜", false);
    store.settings.providers.find((x) => x.id === "video")!.pricePerSecond =
      undefined;
    await engine.plan(p, "test", 6000, false);
    await expect(engine.start(p)).rejects.toThrow(/单价/);
  });
  it("翻译预览通过 Gateway 真实协议取结果，取消不落盘，确认不再次请求", async () => {
    store.settings.assignments.translate = "openai";
    const p = await store.create("翻译确认", "edit", "16:9");
    const operations = new OperationService(store, engine);
    try {
      let preview = await operations.prepare(p, "add-cue", {
        text: "测试原文",
        startMs: 0,
        durationMs: 1000,
      });
      const q = await operations.confirm(p, preview.id);
      const before = textRequests;
      preview = await operations.prepare(q, "translate", { language: "en" });
      expect(textRequests).toBe(before + 1);
      expect(
        preview.after.cues.some((c) => c.text === "A translated line"),
      ).toBe(true);
      expect(q.cues).toHaveLength(1);
      await operations.discard(q.id, preview.id);
      expect(
        JSON.parse(
          await fs.readFile(path.join(q.directory, "project.json"), "utf8"),
        ).cues,
      ).toHaveLength(1);
      preview = await operations.prepare(q, "translate", { language: "en" });
      const next = await operations.confirm(q, preview.id);
      expect(textRequests).toBe(before + 2);
      expect(next.cues).toHaveLength(2);
    } finally {
      await operations.dispose();
    }
  });
  it("请求错误中的密钥被脱敏", async () => {
    await ai.setKey("openai", "secret-fixture-key");
    expect(
      ai.safeError(new Error("upstream secret-fixture-key")),
    ).not.toContain("secret-fixture-key");
  });
  it("语音转写接口可提取音轨并绑定时间线字幕", async () => {
    const p = await store.create("语音转写", "edit", "9:16");
    const sample = path.join(root, "with-audio.mp4");
    await run(binaries.ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=160x90:r=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      sample,
    ]);
    await engine.imported(p, sample, "with-audio.mp4");
    store.settings.dataScope.allowAudio = true;
    await engine.transcribe(p);
    expect(p.cues.some((c) => c.text === "这封信我一直留着")).toBe(true);
    expect(p.analysis?.utterances).toHaveLength(1);
  });
});

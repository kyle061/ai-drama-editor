// Explicit local supplier fixture, real HTTP/FFmpeg/Go, no real model account.
import { it, expect } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server/main";
import { binaries, run } from "../src/server/media";
import { withProviderPermissions } from "../src/core/permissions";
import type { AppSettings, Project } from "../src/core/types";
import type { OperationPreview } from "../src/core/edl";

it("editor AI combines real ASR and edit preview, cancellation, single undo, cache and burn-in MP4", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "auto-assistant-fixture-"),
  );
  let mode = "edit";
  let speech = 0,
    planning = 0;
  const supplier = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/audio/transcriptions") {
      speech++;
      res.end(
        JSON.stringify({
          language: "en",
          segments: [
            { start: 0.2, end: 1, text: "First fixture." },
            { start: 1.7, end: 2.5, text: "Second fixture." },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v1/chat/completions") {
      planning++;
      const input = JSON.parse(JSON.parse(raw).messages[1].content);
      if (mode !== "edit") {
        if (mode === "hold") {
          res.on("close", () => {});
          return;
        }
        res.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: mode === "truncated" ? "length" : "stop",
                message: {
                  content:
                    mode === "truncated"
                      ? '{"keep":['
                      : "```json\n" +
                        JSON.stringify({
                          summary: "Explicit full no-change proposal",
                          keep: input.clips
                            .slice()
                            .sort(
                              (
                                a: { timelineInMs: number },
                                b: { timelineInMs: number },
                              ) => a.timelineInMs - b.timelineInMs,
                            )
                            .map(
                              (c: {
                                id: string;
                                sourceInMs: number;
                                sourceOutMs: number;
                              }) => ({
                                clipId: c.id,
                                sourceInMs: c.sourceInMs,
                                sourceOutMs: c.sourceOutMs,
                                reason: "Keep complete phrase",
                              }),
                            ),
                          conflict: "",
                        }) +
                        "\n```",
                },
              },
            ],
          }),
        );
        return;
      }
      expect(input.transcripts[0].segments).toHaveLength(2);
      expect(raw).not.toContain(directory);
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  keep: [
                    {
                      clipId: input.clips[1].id,
                      sourceInMs: 1500,
                      sourceOutMs: 3000,
                    },
                    {
                      clipId: input.clips[0].id,
                      sourceInMs: 0,
                      sourceOutMs: 1100,
                    },
                  ],
                  conflict: "",
                }),
              },
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end("{}");
  });
  await new Promise<void>((r) => supplier.listen(0, "127.0.0.1", r));
  const service = await startServer({
    port: 0,
    directory: path.join(directory, "workspace"),
  });
  const token = (
    await (
      await fetch(service.url + "/api/session", {
        headers: { "X-Jingxu-Client": "desktop-v1" },
      })
    ).json()
  ).token;
  async function call<T>(route: string, body?: unknown): Promise<T> {
    const res = await fetch(service.url + "/api" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const v = await res.json();
    if (!res.ok) throw Error(v.error);
    return v as T;
  }
  try {
    const boot = await call<{ settings: AppSettings }>("/bootstrap");
    let settings = boot.settings;
    const provider = {
      ...settings.providers[0],
      id: "fixture-assistant",
      name: "Explicit fixture",
      kind: "local" as const,
      baseUrl: `http://127.0.0.1:${(supplier.address() as { port: number }).port}/v1`,
      model: "explicit-fixture-model",
      enabled: true,
    };
    settings = {
      ...settings,
      providers: [...settings.providers, provider],
      assignments: {
        ...settings.assignments,
        plan: provider.id,
        transcribe: provider.id,
      },
      dataScope: withProviderPermissions(settings.dataScope, {
        [provider.id]: {
          text: true,
          audio: true,
          frames: false,
          video: false,
        },
      }),
      budgetLimit: null,
    };
    await call("/settings", settings);
    const source = path.join(directory, "explicit-test-video.mp4");
    await run(binaries.ffmpeg, [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=16000",
      "-t",
      "3",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      source,
    ]);
    let p = await call<Project>("/projects", {
      name: "Explicit combined AI fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + p.id;
    const upload = await fetch(
      service.url + "/api" + route + "/upload?name=explicit-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: await fs.readFile(source),
      },
    );
    expect(upload.ok).toBe(true);
    p = await call<Project>(route + "/confirm-operation", {
      previewId: (await upload.json()).id,
    });
    let preview = await call<OperationPreview>(route + "/edit", {
      label: "Explicit fixture split",
      commands: [
        {
          type: "split",
          clipId: p.clips[0].id,
          atMs: 1500,
          rightId: "assistant-right",
        },
      ],
    });
    p = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    const saved = await fs.readFile(
      path.join(p.directory, "project.json"),
      "utf8",
    );
    const body = {
      autoCut: true,
      subtitles: true,
      goal: "Explicit test: reorder complete phrases",
      durationMs: 2600,
      language: "en",
    };
    await call("/settings", { ...settings, budgetLimit: 1 });
    await expect(call(route + "/ai-edit", body)).rejects.toThrow("预算");
    expect([speech, planning]).toEqual([0, 0]);
    await call("/settings", settings);
    preview = await call<OperationPreview>(route + "/ai-edit", body);
    expect(preview.kind).toBe("operation-preview");
    expect(preview.after.cues.length).toBe(2);
    expect(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    ).toBe(saved);
    await call(route + "/discard-operation", { previewId: preview.id });
    expect(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    ).toBe(saved);
    preview = await call<OperationPreview>(route + "/ai-edit", body);
    p = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    expect(p.clips.find((c) => c.id === "assistant-right")?.timelineInMs).toBe(
      0,
    );
    expect(p.cues).toHaveLength(2);
    expect([speech, planning]).toEqual([1, 2]);
    const history = p.history.length;
    expect(
      (
        await call<Project>(route + "/confirm-operation", {
          previewId: preview.id,
        })
      ).history,
    ).toHaveLength(history);
    preview = await call<OperationPreview>(route + "/undo", {});
    p = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    expect(p.cues).toHaveLength(0);
    expect(p.clips[0].sourceOutMs).toBe(1500);
    preview = await call<OperationPreview>(route + "/redo", {});
    p = await call<Project>(route + "/confirm-operation", {
      previewId: preview.id,
    });
    expect(p.cues).toHaveLength(2);
    await call(route + "/export", { subtitleMode: "burn-in" });
    for (let i = 0; i < 500; i++) {
      p = await call<Project>(route);
      if (p.jobs.at(-1)?.state === "completed") break;
      if (p.jobs.at(-1)?.state === "failed") throw Error(p.jobs.at(-1)?.error);
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(p.jobs.at(-1)?.state).toBe("completed");
    const exported = p.deliverables.at(-1)!;
    const download = await fetch(
      service.url + "/api" + route + "/download?id=" + exported.id,
      { headers: { Authorization: "Bearer " + token } },
    );
    expect(download.ok).toBe(true);
    expect((await download.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect([speech, planning]).toEqual([1, 2]);
    const beforeReport = await fs.readFile(
      path.join(p.directory, "project.json"),
      "utf8",
    );
    mode = "same";
    const unchangedBody = { ...body, subtitles: false, durationMs: 60000 };
    const streamed = await fetch(service.url + "/api" + route + "/ai-edit", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      body: JSON.stringify(unchangedBody),
    });
    const events = (await streamed.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(
      events.filter((e) => e.type === "progress").map((e) => e.stage),
    ).toEqual(["checking", "planning", "validating", "ready"]);
    const report = events.find((e) => e.type === "result")
      .preview as OperationPreview;
    expect(report.readOnly).toBe(true);
    expect(report.assistantReport?.summary).toBe(
      "Explicit full no-change proposal",
    );
    expect(report.assistantReport?.clips).toHaveLength(2);
    await expect(
      call(route + "/confirm-operation", { previewId: report.id }),
    ).rejects.toThrow("无需改动");
    await call(route + "/discard-operation", { previewId: report.id });
    expect(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    ).toBe(beforeReport);
    mode = "truncated";
    const truncated = await fetch(service.url + "/api" + route + "/ai-edit", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      body: JSON.stringify(unchangedBody),
    });
    const failed = (await truncated.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(failed.at(-1).code).toBe("incomplete_response");
    expect(failed.some((e) => e.type === "result")).toBe(false);
    expect(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    ).toBe(beforeReport);
    expect([speech, planning]).toEqual([1, 4]);
    mode = "hold";
    const controller = new AbortController();
    const waiting = await fetch(service.url + "/api" + route + "/ai-edit", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      body: JSON.stringify(unchangedBody),
      signal: controller.signal,
    });
    const reader = waiting.body!.getReader();
    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => {});
    for (let i = 0; i < 100; i++) {
      try {
        await call(route + "/ai-edit", { ...unchangedBody, autoCut: false });
      } catch (e) {
        if (e instanceof Error && !e.message.includes("另一项操作")) {
          expect(e.message).toContain("请选择");
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 30));
      if (i === 99)
        throw new Error("cancelled request did not release project");
    }
    expect(
      await fs.readFile(path.join(p.directory, "project.json"), "utf8"),
    ).toBe(beforeReport);
  } finally {
    service.engine.shutdown();
    await new Promise<void>((r) => service.server.close(() => r()));
    await new Promise<void>((r) => supplier.close(() => r()));
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 120000);

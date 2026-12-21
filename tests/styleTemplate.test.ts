import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import { startServer } from "../src/server/main";
import type { StyleTemplate } from "../src/core/types";
import { createProjectData } from "../src/core/content";
import { buildEditPlan } from "../src/core/planner";

const run = promisify(execFile);

describe("reference style templates", () => {
  it("extracts real cuts and persists records across a server restart", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "style-template-"));
    const uiDir = path.join(directory, "ui");
    await fs.mkdir(uiDir);
    await fs.writeFile(path.join(uiDir, "index.html"), "<main />");
    const source = path.join(directory, "reference.mp4");
    await run(ffmpegStatic as string, [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=160x90:d=1",
      "-f", "lavfi", "-i", "color=c=blue:s=160x90:d=1", "-f", "lavfi", "-i", "sine=f=440:r=8000:d=2",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a", "-t", "2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source,
    ]);
    let service = await startServer({ port: 0, directory, uiDir });
    const session = async () => (await (await fetch(service.url + "/api/session", { headers: { "X-Jingxu-Client": "desktop-v1" } })).json()).token as string;
    let token = await session();
    const response = await fetch(service.url + "/api/templates/analyze?name=fixture.mp4", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" }, body: await fs.readFile(source),
    });
    const analyzedBody = await response.json();
    expect(response.ok, JSON.stringify(analyzedBody)).toBe(true);
    const template = analyzedBody as StyleTemplate;
    expect(template.durationMs).toBeGreaterThan(0);
    expect(template.cutPointsMs.every((point) => Number.isFinite(point))).toBe(true);
    expect(template.avgCutDurationMs).toBeGreaterThan(0);
    expect(template.bpm === null || Number.isFinite(template.bpm)).toBe(true);
    expect(["none", "cinema", "suspense", "warm", "cool", "bw"]).toContain(template.recommendedFilter);
    expect(["none", "fade", "flash"]).toContain(template.recommendedTransition);
    const listed = await (await fetch(service.url + "/api/templates", { headers: { Authorization: "Bearer " + token } })).json() as StyleTemplate[];
    expect(listed.map((item) => item.id)).toContain(template.id);
    await new Promise<void>((resolve) => service.server.close(() => resolve()));
    service = await startServer({ port: 0, directory, uiDir });
    token = await session();
    const persisted = await (await fetch(service.url + "/api/templates", { headers: { Authorization: "Bearer " + token } })).json() as StyleTemplate[];
    expect(persisted[0].id).toBe(template.id);
    const removed = await fetch(service.url + "/api/templates/" + template.id, { method: "DELETE", headers: { Authorization: "Bearer " + token } });
    expect(removed.ok).toBe(true);
    await new Promise<void>((resolve) => service.server.close(() => resolve()));
  }, 120_000);

  it("rejects invalid reference bytes with a client error", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "style-template-invalid-"));
    const uiDir = path.join(directory, "ui");
    await fs.mkdir(uiDir);
    await fs.writeFile(path.join(uiDir, "index.html"), "<main />");
    const service = await startServer({ port: 0, directory, uiDir });
    const token = (await (await fetch(service.url + "/api/session", { headers: { "X-Jingxu-Client": "desktop-v1" } })).json()).token as string;
    const response = await fetch(service.url + "/api/templates/analyze?name=broken.mp4", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" }, body: Buffer.from("not a video"),
    });
    expect(response.status).toBe(400);
    await new Promise<void>((resolve) => service.server.close(() => resolve()));
  });

  it("does not emit template commands for locked or must-keep clips", () => {
    const project = createProjectData({ name: "fixture", mode: "edit", aspect: "16:9", directory: "/tmp", now: new Date().toISOString() });
    const clip = (id: string, locked: boolean, mustKeep: boolean) => ({ id, assetId: "asset", track: "video" as const, timelineInMs: id === "locked" ? 0 : 1000, sourceInMs: 0, sourceOutMs: 1000, locked, mustKeep, volume: 1, cropX: 0, cropY: 0, audioStatus: "native" as const });
    project.clips = [clip("locked", true, false), clip("must-keep", false, true), clip("free", false, false)];
    const template: StyleTemplate = { id: "template_fixture", name: "fixture", sourceName: "fixture.mp4", durationMs: 2000, cutPointsMs: [1000], avgCutDurationMs: 1000, pace: "fast", bpm: 60, beatPointsMs: [1000], recommendedFilter: "cinema", recommendedTransition: "fade", createdAt: new Date().toISOString() };
    const plan = buildEditPlan(project, { goal: "套用模版", targetDurationMs: 3000, languages: ["en"], budgetLimit: null, styleTemplate: template });
    const styleStep = plan.steps.find((step) => step.action === "套用参考模版风格");
    expect(styleStep?.touches).toEqual(["free"]);
    expect(styleStep?.commands.every((command) => "clipId" in command && command.clipId === "free")).toBe(true);
  });
});

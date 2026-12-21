import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import http from "node:http";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import { MAX_STYLE_TEMPLATE_UPLOAD_BYTES, startServer } from "../src/server/main";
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
    const unauthenticated = await fetch(service.url + "/api/templates/analyze", { method: "POST", body: Buffer.from("not a video") });
    expect(unauthenticated.status).toBe(401);
    const token = (await (await fetch(service.url + "/api/session", { headers: { "X-Jingxu-Client": "desktop-v1" } })).json()).token as string;
    const response = await fetch(service.url + "/api/templates/analyze?name=broken.mp4", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" }, body: Buffer.from("not a video"),
    });
    expect(response.status).toBe(400);
    const oversized = await new Promise<number>((resolve, reject) => {
      const target = new URL(service.url + "/api/templates/analyze?name=oversized.mp4");
      const request = http.request({ hostname: target.hostname, port: target.port, path: target.pathname + target.search, method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream", "Content-Length": String(MAX_STYLE_TEMPLATE_UPLOAD_BYTES + 1) } }, (result) => { result.resume(); result.once("end", () => resolve(result.statusCode || 0)); });
      request.once("error", reject);
      request.write("x");
      request.end();
    });
    expect(oversized).toBe(413);
    const longVideo = path.join(directory, "long.mp4");
    await run(ffmpegStatic as string, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=16x16:r=1", "-t", "301", "-c:v", "libx264", "-pix_fmt", "yuv420p", longVideo]);
    const tooLong = await fetch(service.url + "/api/templates/analyze?name=long.mp4", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" }, body: await fs.readFile(longVideo),
    });
    expect(tooLong.status).toBe(400);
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

  it("clamps template transitions to short clip durations", () => {
    const project = createProjectData({ name: "fixture", mode: "edit", aspect: "16:9", directory: "/tmp", now: new Date().toISOString() });
    project.clips = [{ id: "short", assetId: "asset", track: "video", timelineInMs: 0, sourceInMs: 0, sourceOutMs: 60, speed: 1, locked: false, mustKeep: false, volume: 1, cropX: 0, cropY: 0, audioStatus: "native" }];
    const plan = buildEditPlan(project, { goal: "套用模版", targetDurationMs: 1000, languages: ["en"], budgetLimit: null, styleTemplate: { id: "template_short", name: "short", sourceName: "short.mp4", durationMs: 1000, cutPointsMs: [], avgCutDurationMs: 1000, pace: "fast", bpm: null, beatPointsMs: [], recommendedFilter: "none", recommendedTransition: "fade", createdAt: new Date().toISOString() } });
    const styleStep = plan.steps.find((step) => step.action === "套用参考模版风格");
    expect(styleStep?.commands.some((command) => command.type === "setTransition")).toBeFalsy();
  });

  it("estimates tempo from real rhythmic audio onsets", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "style-template-rhythm-"));
    const uiDir = path.join(directory, "ui");
    await fs.mkdir(uiDir);
    await fs.writeFile(path.join(uiDir, "index.html"), "<main />");
    const source = path.join(directory, "rhythm.mp4");
    await run(ffmpegStatic as string, [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=160x90:r=25:d=4",
      "-f", "lavfi", "-i", "aevalsrc=if(lt(mod(t\\,0.5)\\,0.04)\\,0.9*sin(2*PI*880*t)\\,0):s=8000:d=4",
      "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source,
    ]);
    const service = await startServer({ port: 0, directory, uiDir });
    const token = (await (await fetch(service.url + "/api/session", { headers: { "X-Jingxu-Client": "desktop-v1" } })).json()).token as string;
    const response = await fetch(service.url + "/api/templates/analyze?name=rhythm.mp4", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" }, body: await fs.readFile(source),
    });
    const template = await response.json() as StyleTemplate;
    expect(response.ok).toBe(true);
    expect(template.bpm).toBeGreaterThanOrEqual(110);
    expect(template.bpm).toBeLessThanOrEqual(130);
    expect(template.beatPointsMs.length).toBeGreaterThan(0);
    await new Promise<void>((resolve) => service.server.close(() => resolve()));
  }, 120_000);
});

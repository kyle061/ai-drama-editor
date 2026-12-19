import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "../src/server/main.js";

function wavFixture(durationMs = 120) {
  const sampleRate = 8_000;
  const samples = Math.floor(sampleRate * durationMs / 1000);
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

describe("motion route authentication and streaming upload", () => {
  let directory: string;
  let service: Awaited<ReturnType<typeof startServer>>;
  let token: string;

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipforge-motion-auth-"));
    service = await startServer({ port: 0, directory });
    const session = await fetch(service.url + "/api/session", {
      headers: { "X-Jingxu-Client": "desktop-v1" },
    });
    token = (await session.json()).token;
  }, 120_000);

  afterAll(async () => {
    if (service) await new Promise<void>((resolve) => service.server.close(() => resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  });

  it("rejects unauthenticated motion mutations without changing disk state", async () => {
    const before = await fs.readdir(path.join(directory, "motion-workspace")).catch(() => []);
    const create = await fetch(service.url + "/__motion/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "unauthenticated" }),
    });
    const remove = await fetch(service.url + "/__motion/projects/missing", { method: "DELETE" });
    expect(create.status).toBe(401);
    expect(remove.status).toBe(401);
    const after = await fs.readdir(path.join(directory, "motion-workspace")).catch(() => []);
    expect(after).toEqual(before);
  });

  it("rejects local path imports in web mode, including traversal and system files", async () => {
    for (const filePath of ["/etc/passwd", "../outside.mp4"]) {
      const response = await fetch(service.url + "/__motion/import-media", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ filePath }),
      });
      expect(response.status).toBe(403);
    }
  });

  it("streams binary uploads and enforces the 64MB cap", async () => {
    const oversized = await fetch(service.url + "/__motion/upload-media", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/octet-stream",
        "X-Motion-File-Name": "too-large.wav",
      },
      body: Buffer.alloc(64 * 1024 * 1024 + 1),
    });
    expect(oversized.status).toBe(413);

    const upload = await fetch(service.url + "/__motion/upload-media", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/octet-stream",
        "X-Motion-File-Name": "stream.wav",
      },
      body: wavFixture(130),
    });
    expect(upload.status).toBe(200);
    const result = await upload.json();
    expect(result.asset?.name).toBe("stream.wav");
    expect(result.asset?.url).toMatch(/^\/__motion\/media\//);
    const media = await fetch(service.url + result.asset.url, {
      headers: { Cookie: "jingxu=" + token },
    });
    expect(media.status).toBe(200);

    const chineseUpload = await fetch(service.url + "/__motion/upload-media", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/octet-stream",
        "X-Motion-File-Name": encodeURIComponent("测试音频.wav"),
      },
      body: wavFixture(140),
    });
    expect(chineseUpload.status).toBe(200);
    expect((await chineseUpload.json()).asset?.name).toBe("测试音频.wav");
  });
});


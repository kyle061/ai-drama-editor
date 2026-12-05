import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { startServer } from "../src/server/main";
// @ts-expect-error Desktop acceptance script is also used by the native package test.
import { verifyMotionAssistantPackage, motionAssistantClient } from "../scripts/verify-motion-assistant-package.mjs";

async function open(directory: string) {
  const app = await startServer({ port: 0, directory, localMotionAssistant: true });
  const response = await fetch(app.url + "/api/session", { headers: { "X-Jingxu-Client": "desktop-v1" } });
  const { token } = await response.json();
  return { ...app, base: app.url, token: String(token) };
}

test("installed Go command uses the current ClipForge project and its existing save and undo path", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipforge-assistant-"));
  const app = await open(directory);
  try {
    await expect(verifyMotionAssistantPackage(app)).resolves.toEqual({ changes: 2, rollback: true, revocation: true });
  } finally {
    await new Promise<void>((done) => app.server.close(() => done()));
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 30000);

test("an already connected client follows ClipForge across a restart", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "clipforge-assistant-reopen-"));
  const app = await open(directory);
  const reply = await fetch(app.url + "/api/motion-assistant", {
    method: "POST",
    headers: { Authorization: "Bearer " + app.token, "Content-Type": "application/json" },
    body: JSON.stringify({ projectId: "proj_default", action: "authorize", name: "持续连接助手" }),
  });
  expect(reply.status).toBe(200);
  const config = (await reply.json()).sampleClientConfig.mcpServers.ClipForge;
  const client = await motionAssistantClient(config);
  expect(await client.call("get_edit_context")).toMatchObject({ projectId: "proj_default" });
  await new Promise<void>((done) => app.server.close(() => done()));
  const reopened = await open(directory);
  try {
    expect(await client.call("get_edit_context")).toMatchObject({ projectId: "proj_default" });
  } finally {
    await client.close();
    await new Promise<void>((done) => reopened.server.close(() => done()));
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 30000);

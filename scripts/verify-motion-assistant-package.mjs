import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { createInterface } from "node:readline";
import { once } from "node:events";

export async function motionAssistantClient({ command, args }, protocolVersion = "2025-11-25") {
  const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let nextId = 0;
  let childError;
  child.once("error", (error) => { childError = error; });
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const request = async (method, params) => {
    const id = ++nextId;
    send({ id, method, params });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("ClipForge MCP timed out")), 45000);
    });
    const line = await Promise.race([reader.next(), timeout]).finally(() => clearTimeout(timer));
    assert(!line.done, childError?.message || "ClipForge MCP closed before replying");
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.equal(reply.jsonrpc, "2.0");
    assert.equal(reply.error, undefined, reply.error?.message);
    return reply.result;
  };
  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null || childError) return;
    const stopped = once(child, "close");
    child.stdin.end();
    await stopped;
  };
  try {
    const handshake = await request("initialize", {
      protocolVersion, clientInfo: { name: "ClipForge verification", version: "1.0" }, capabilities: {},
    });
    assert.equal(handshake.protocolVersion, protocolVersion);
    assert.equal(handshake.serverInfo.name, "ClipForge");
    send({ method: "notifications/initialized" });
    return {
      close,
      tools: () => request("tools/list"),
      async call(name, args = {}) {
        const result = await request("tools/call", { name, arguments: args });
        const text = result.content[0].text;
        return result.isError ? { error: text } : JSON.parse(text);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function verifyMotionAssistantPackage({ base, token }) {
  async function invoke(route, data, headers = {}) {
    const response = await fetch(base + route, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
        Authorization: "Bearer " + token,
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const result = await response.json();
    assert(response.ok, result.error || route);
    return result;
  }
  const timeline = {
    title: "外部助手夹具", durationSec: 5,
    motionTrack: [
      { id: "intro", start: 0, end: 2, component: "TitleHook", props: { title: "原始标题", badge: "" } },
      { id: "pip", start: 2, end: 4, component: "PipOverlay", props: { title: "画中画", mediaSrc: "/__motion/media/private.mp4" } },
    ],
    subtitleTrack: [{ id: "first", start: 1, end: 2, text: "原始字幕" }],
  };
  const project = await invoke("/__motion/projects", { title: timeline.title, timeline });
  const { id: projectId } = project.project;
  const configRoute = "/api/motion-assistant";
  const configUrl = configRoute + "?projectId=" + encodeURIComponent(projectId);
  assert.equal((await fetch(base + configUrl)).status, 401);
  assert.equal((await invoke(configUrl)).grant, null);
  const authorized = await invoke(configRoute, { projectId, action: "authorize", name: "剪辑协作者" });
  const config = authorized.sampleClientConfig.mcpServers.ClipForge;
  const [mode, endpointFile, scope, grantId] = config.args;
  assert.equal(mode, "--motion-mcp");
  assert.equal(scope, projectId);
  const endpoint = JSON.parse(await fs.readFile(endpointFile, "utf8"));
  assert(!JSON.stringify(authorized).includes(endpoint.token));
  if (process.platform !== "win32") assert.equal((await fs.stat(endpointFile)).mode & 0o077, 0);
  const denied = await motionAssistantClient({ command: config.command, args: [mode, endpointFile, scope, ""] });
  const client = await motionAssistantClient(config, "2025-03-26");
  try {
    assert.match((await denied.call("get_edit_context")).error, /未获得|撤销/);
    const tools = await client.tools();
    assert.deepEqual(tools.tools.map(({ name }) => name), ["get_edit_context", "preview_edits", "apply_edits"]);
    const read = await client.call("get_edit_context");
    assert.equal(read.projectId, projectId);
    assert(!JSON.stringify(read).includes("private.mp4"));
    const original = await invoke("/__motion/timeline");
    const ops = [
      { op: "patchClip", id: "intro", props: { title: "已保存的片头", accentColor: "#30d158" } },
      { op: "patchSubtitle", id: "first", text: "剪辑协作者已改字幕" },
    ];
    const edit = { timelineTag: read.timelineTag, batch: { baseRevision: read.revision, reason: "片头和字幕检查", ops } };
    const suppliedPath = { ...edit, batch: { ...edit.batch, ops: [{ op: "patchClip", id: "pip", props: { mediaSrc: "https://example.org/movie.mp4" } }] } };
    assert.match((await client.call("apply_edits", suppliedPath)).error, /当前工程素材/);
    const preview = await client.call("preview_edits", edit);
    assert.equal(preview.changes.length, 2);
    assert.equal((await invoke("/__motion/timeline")).tag, original.tag);
    await invoke("/__motion/timeline", { timeline: { ...original.timeline, lockedTracks: { subtitle: true } } });
    assert.match((await client.call("apply_edits", edit)).error, /变化/);
    const locked = await client.call("get_edit_context");
    assert.match((await client.call("apply_edits", { ...edit, timelineTag: locked.timelineTag })).error, /锁定/);
    await invoke("/__motion/timeline", { timeline: original.timeline });
    const current = await client.call("get_edit_context");
    const saved = await client.call("apply_edits", { ...edit, timelineTag: current.timelineTag });
    assert.equal(saved.assistant, "剪辑协作者");
    assert.equal(saved.changes.length, 2);
    const stored = await invoke("/__motion/timeline?follow=1");
    assert.equal(stored.externalEdit.id, saved.id);
    assert.equal(stored.timeline.motionTrack[0].props.title, "已保存的片头");
    assert.equal(stored.timeline.subtitleTrack[0].text, "剪辑协作者已改字幕");
    assert.equal((await fetch(base + "/__motion/timeline", {
      method: "POST", headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json", "If-Match": current.timelineTag,
      },
      body: JSON.stringify({ timeline: original.timeline }),
    })).status, 409);
    assert.match((await client.call("apply_edits", edit)).error, /变化/);
    await invoke("/__motion/projects", { title: "不共享的工程", timeline: { title: "不共享的工程", durationSec: 3 } });
    assert.match((await client.call("get_edit_context")).error, /当前打开的工程/);
    await invoke("/__motion/projects/switch", { id: projectId });
    assert.equal((await client.call("get_edit_context")).motionTrack[0].props.title, "已保存的片头");
    const audit = await invoke("/__motion/mep/audit");
    assert.equal(audit.receipts[0].externalAssistant.name, "剪辑协作者");
    const rollback = await invoke("/__motion/mep/rollback", { projectId, timelineTag: stored.tag, id: saved.id });
    assert.deepEqual(rollback.timeline, original.timeline);
    const revoked = await invoke(configRoute, { projectId, action: "revoke" });
    assert.equal(revoked.grant, null);
    assert.equal(revoked.backupName, "剪辑协作者");
    assert(!JSON.stringify(revoked).includes(grantId));
    assert.match((await client.call("get_edit_context")).error, /撤销/);
    const restored = await invoke(configRoute, { projectId, action: "restore" });
    assert.notEqual(restored.sampleClientConfig.mcpServers.ClipForge.args[3], grantId);
    assert.match((await client.call("get_edit_context")).error, /撤销/);
    return { changes: saved.changes.length, rollback: true, revocation: true };
  } finally {
    await Promise.all([client.close(), denied.close()]);
  }
}

// Actual App/Go/Python/FFmpeg, explicitly simulated multimodal supplier.
import http from "node:http";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
export async function verifyEditorConversationPackage({
  call,
  context,
  source,
  restart,
}) {
  let requests = 0,
    expectedFrames = 8,
    historySeen = false;
  const digests = [];
  const supplier = http.createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const c of req) raw += c;
      assert.equal(req.url, "/v1/chat/completions");
      requests++;
      const body = JSON.parse(raw),
        parts = body.messages[1].content;
      assert(Array.isArray(parts));
      const input = JSON.parse(parts[0].text),
        images = parts.filter((p) => p.type === "image_url");
      assert.equal(images.length, expectedFrames);
      for (const part of images) {
        const data = Buffer.from(part.image_url.url.split(",")[1], "base64");
        assert.equal(data.subarray(0, 2).toString("hex"), "ffd8");
        digests.push(createHash("sha256").update(data).digest("hex"));
      }
      let proposal = null;
      if (requests === 2) {
        assert.equal(
          input.history[0].assistant,
          "明确标注的画面分析夹具：收到8张真实抽帧，未接收音频。",
        );
        historySeen = true;
        const clip = input.currentProject.clips[0];
        proposal = {
          summary: "明确标注的对话剪辑夹具，保留前后两段",
          keep: [
            {
              clipId: clip.id,
              sourceInMs: 0,
              sourceOutMs: 1000,
              reason: "首段",
            },
            {
              clipId: clip.id,
              sourceInMs: 2000,
              sourceOutMs: 3000,
              reason: "尾段",
            },
          ],
          conflict: "",
        };
      }
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  message:
                    requests === 1
                      ? "明确标注的画面分析夹具：收到8张真实抽帧，未接收音频。"
                      : "明确标注的对话剪辑夹具，等待整体预览确认。",
                  proposal,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 31, completion_tokens: 23 },
        }),
      );
    } catch (error) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: String(error) }));
    }
  });
  await new Promise((r) => supplier.listen(0, "127.0.0.1", r));
  const original = (await call("/bootstrap")).settings;
  const sleep = () => new Promise((r) => setTimeout(r, 40));
  async function wait(id, state) {
    for (let n = 0; n < 1500; n++) {
      const t = await call("/production/tasks/" + id);
      if (t.state === state) return t;
      if (t.state === "paused" || t.state === "failed")
        throw new Error(t.error);
      await sleep();
    }
    throw new Error("Conversation task timed out");
  }
  async function control(t, action) {
    return call("/production/tasks/" + t.id + "/control", {
      action,
      revision: t.revision,
    });
  }
  try {
    const provider = {
      ...original.providers[0],
      id: "conversation-fixture",
      kind: "local",
      name: "明确本地画面分析夹具",
      baseUrl: `http://127.0.0.1:${supplier.address().port}/v1`,
      model: "fixture-vision",
      enabled: true,
    };
    const settings = {
      ...original,
      providers: [...original.providers, provider],
      assignments: { ...original.assignments, plan: provider.id },
      budgetLimit: null,
      dataScope: {
        ...original.dataScope,
        providerPermissions: {
          ...original.dataScope.providerPermissions,
          [provider.id]: {
            text: true,
            audio: false,
            frames: true,
            video: false,
          },
        },
      },
    };
    await call("/settings", settings);
    let p = await call("/projects", {
      name: "对话与抽帧 · 明确验收夹具",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + p.id;
    const upload = await fetch(
      context().base +
        "/api" +
        route +
        "/upload?name=explicit-conversation-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + context().token },
        body: source,
      },
    );
    const imported = await upload.json();
    assert(upload.ok, imported.error);
    p = await call(route + "/confirm-operation", { previewId: imported.id });
    const before = JSON.stringify(p.clips);
    const request = {
      projectId: p.id,
      providerId: provider.id,
      providerModel: provider.model,
      inspectFrames: true,
      input: {
        autoCut: true,
        subtitles: false,
        goal: "明确夹具：只分析画面，不编辑",
        durationMs: 2000,
        language: "",
      },
    };
    // Missing frame authorization and budget both block before any supplier send.
    const denied = {
      ...settings,
      dataScope: {
        ...settings.dataScope,
        providerPermissions: {
          ...settings.dataScope.providerPermissions,
          [provider.id]: {
            text: true,
            audio: false,
            frames: false,
            video: false,
          },
        },
      },
    };
    await call("/settings", denied);
    let blocked = await call("/production/editor-conversation", {
      ...request,
      requestId: "chat_" + randomUUID(),
    });
    await control(blocked, "start");
    for (let n = 0; n < 500; n++) {
      blocked = await call("/production/tasks/" + blocked.id);
      if (blocked.state === "paused") break;
      await sleep();
    }
    assert.equal(blocked.state, "paused");
    assert.equal(requests, 0);
    await control(blocked, "cancel");
    await call("/settings", { ...settings, budgetLimit: 1 });
    blocked = await call("/production/editor-conversation", {
      ...request,
      requestId: "chat_" + randomUUID(),
    });
    await control(blocked, "start");
    for (let n = 0; n < 500; n++) {
      blocked = await call("/production/tasks/" + blocked.id);
      if (blocked.state === "paused") break;
      await sleep();
    }
    assert.equal(blocked.state, "paused");
    assert.match(blocked.error, /预算/);
    assert.equal(requests, 0);
    await control(blocked, "cancel");
    await call("/settings", settings);
    let first = await call("/production/editor-conversation", {
      ...request,
      requestId: "chat_" + randomUUID(),
    });
    await control(first, "start");
    first = await wait(first.id, "succeeded");
    assert.equal(JSON.stringify((await call(route)).clips), before);
    const result = first.steps[1].output;
    assert.equal(result.evidence.frames.length, 8);
    assert.equal(result.evidence.audioAnalyzed, false);
    assert.deepEqual(
      result.evidence.frames.map((f) => f.sha256),
      digests,
    );
    await assert.rejects(
      call(route + "/saved-ai-edit", { taskId: first.id }),
      /只读/,
    );
    if (restart) await restart();
    const recovered = await call("/production/tasks/" + first.id);
    assert.equal(recovered.steps[1].output.message, result.message);
    assert.equal(requests, 1);
    let second = await call("/production/editor-conversation", {
      ...request,
      requestId: "chat_" + randomUUID(),
      parentTaskId: first.id,
      input: { ...request.input, goal: "明确夹具：保留开头与结尾两段" },
    });
    await control(second, "start");
    second = await wait(second.id, "succeeded");
    assert(historySeen);
    let preview = await call(route + "/saved-ai-edit", { taskId: second.id });
    await call(route + "/discard-operation", { previewId: preview.id });
    assert.equal(JSON.stringify((await call(route)).clips), before);
    preview = await call(route + "/saved-ai-edit", { taskId: second.id });
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.clips.length, 2);
    assert.equal(p.history.at(-1).assistantTaskId, second.id);
    assert(
      p.history
        .at(-1)
        .operations.some(
          (o) =>
            o.type === "split_clip" ||
            o.type === "split" ||
            o.action === "split" ||
            JSON.stringify(o).includes("split"),
        ),
    );
    await call(route + "/confirm-operation", { previewId: preview.id });
    preview = await call(route + "/undo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.clips.length, 1);
    preview = await call(route + "/redo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.clips.length, 2);
    assert.equal(requests, 2);
    await call(route + "/export", { subtitleMode: "sidecar" });
    for (let n = 0; n < 3000; n++) {
      p = await call(route);
      if (p.jobs.at(-1).state === "completed") break;
      assert.notEqual(p.jobs.at(-1).state, "failed", p.jobs.at(-1).error);
      await sleep();
    }
    assert.equal(p.jobs.at(-1).state, "completed");
    const r = await fetch(
      context().base +
        "/api" +
        route +
        "/download?id=" +
        p.deliverables.at(-1).id,
      { headers: { Authorization: "Bearer " + context().token } },
    );
    assert(r.ok);
    const video = Buffer.from(await r.arrayBuffer());
    assert.equal(video.subarray(4, 8).toString(), "ftyp");
    return {
      result: "PASS",
      projectId: p.id,
      conversationHistory: true,
      actualFrameEvidence: true,
      readOnlyUnchanged: true,
      grantAndBudgetBlocked: true,
      noModelReplay: true,
      cancelConfirmUndoRedo: true,
      exported: true,
      requests,
      bytes: video.length,
      sha256: createHash("sha256").update(video).digest("hex"),
    };
  } finally {
    await call("/settings", original);
    supplier.closeAllConnections();
    await new Promise((r) => supplier.close(r));
  }
}

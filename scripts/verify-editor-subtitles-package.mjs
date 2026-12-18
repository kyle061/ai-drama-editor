// Real App, Go, Python, cache and FFmpeg; explicitly simulated ASR/text supplier.
import http from "node:http";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { verifyOperationExecution } from "./verify-operation-execution-package.mjs";
export async function verifyEditorSubtitlesPackage({
  call,
  context,
  source,
  restart,
}) {
  const original = (await call("/bootstrap")).settings;
  let asrCalls = 0,
    planCalls = 0;
  const supplier = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks);
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/v1/audio/transcriptions") {
        asrCalls++;
        assert(raw.includes(Buffer.from("RIFF")));
        assert(raw.includes(Buffer.from("verbose_json")));
        res.end(
          JSON.stringify({
            language: "zh",
            segments: [
              { start: 0.1, end: 0.8, text: "明确标注的首句识别夹具" },
              { start: 2.1, end: 2.8, text: "明确标注的尾句识别夹具" },
            ],
          }),
        );
        return;
      }
      assert.equal(req.url, "/v1/chat/completions");
      planCalls++;
      const body = JSON.parse(raw),
        input = JSON.parse(body.messages[1].content);
      assert(
        input.currentProject.transcripts[0].segments[1].text.includes(
          "识别夹具",
        ),
      );
      const clip = input.currentProject.clips[0];
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  message: "明确夹具：使用实际ASR时间戳，等待整体确认。",
                  proposal: {
                    summary: "保留前后两句夹具及字幕",
                    keep: [
                      { clipId: clip.id, sourceInMs: 0, sourceOutMs: 1000 },
                      { clipId: clip.id, sourceInMs: 2000, sourceOutMs: 3000 },
                    ],
                    conflict: "",
                  },
                }),
              },
            },
          ],
          usage: { prompt_tokens: 41, completion_tokens: 29 },
        }),
      );
    } catch (error) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: String(error) }));
    }
  });
  await new Promise((r) => supplier.listen(0, "127.0.0.1", r));
  const delay = () => new Promise((r) => setTimeout(r, 40));
  try {
    const address = `http://127.0.0.1:${supplier.address().port}/v1`;
    const plan = {
      ...original.providers[0],
      id: "subtitle-text-fixture",
      name: "明确文字夹具",
      kind: "local",
      baseUrl: address,
      model: "fixture-text",
      enabled: true,
    };
    const speech = {
      ...plan,
      id: "subtitle-asr-fixture",
      name: "明确ASR夹具",
      model: "fixture-asr",
    };
    const settings = {
      ...original,
      providers: [...original.providers, plan, speech],
      assignments: {
        ...original.assignments,
        plan: plan.id,
        transcribe: speech.id,
      },
      budgetLimit: null,
      dataScope: {
        ...original.dataScope,
        providerPermissions: {
          ...original.dataScope.providerPermissions,
          [plan.id]: { text: true, audio: false, frames: false, video: false },
          [speech.id]: {
            text: false,
            audio: true,
            frames: false,
            video: false,
          },
        },
      },
    };
    await call("/settings", settings);
    let p = await call("/projects", {
      name: "对话字幕组合 · 明确模拟供应商",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + p.id;
    const response = await fetch(
      context().base +
        "/api" +
        route +
        "/upload?name=explicit-subtitle-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + context().token },
        body: source,
      },
    );
    const upload = await response.json();
    assert(response.ok, upload.error);
    p = await call(route + "/confirm-operation", { previewId: upload.id });
    const baseline = JSON.stringify({ clips: p.clips, cues: p.cues });
    const request = {
      projectId: p.id,
      requestId: "subtitles_" + randomUUID(),
      providerId: plan.id,
      providerModel: plan.model,
      inspectFrames: false,
      transcription: { providerId: speech.id, providerModel: speech.model },
      input: {
        autoCut: true,
        subtitles: true,
        goal: "明确模拟验收：保留前后两句，并生成字幕",
        durationMs: 2000,
        language: "zh",
      },
    };
    const control = (t, action) =>
      call("/production/tasks/" + t.id + "/control", {
        revision: t.revision,
        action,
      });
    // Reject withdrawn audio grants and budgets before sending either model.
    for (const denied of [
      {
        ...settings,
        dataScope: {
          ...settings.dataScope,
          providerPermissions: {
            ...settings.dataScope.providerPermissions,
            [speech.id]: {
              text: false,
              audio: false,
              frames: false,
              video: false,
            },
          },
        },
      },
      { ...settings, budgetLimit: 1 },
    ]) {
      await call("/settings", denied);
      let t = await call("/production/editor-conversation", {
        ...request,
        requestId: "blocked_" + randomUUID(),
      });
      await control(t, "start");
      for (let i = 0; i < 1000; i++) {
        t = await call("/production/tasks/" + t.id);
        if (t.state === "paused") break;
        await delay();
      }
      assert.equal(t.state, "paused");
      assert.equal(asrCalls + planCalls, 0);
      await control(t, "cancel");
    }
    await call("/settings", settings);
    let task = await call("/production/editor-conversation", request);
    await control(task, "start");
    for (let i = 0; i < 1500; i++) {
      task = await call("/production/tasks/" + task.id);
      if (task.state === "succeeded") break;
      if (["paused", "failed"].includes(task.state)) throw Error(task.error);
      await delay();
    }
    assert.equal(task.state, "succeeded");
    assert.equal(asrCalls, 1);
    assert.equal(planCalls, 1);
    p = await call(route);
    assert.equal(JSON.stringify({ clips: p.clips, cues: p.cues }), baseline);
    if (restart) await restart();
    let preview = await call(route + "/saved-ai-edit", { taskId: task.id });
    assert.equal(preview.after.cues.length, 2);
    await call(route + "/discard-operation", { previewId: preview.id });
    preview = await call(route + "/saved-ai-edit", { taskId: task.id });
    const execution = await verifyOperationExecution({ call, route, preview });
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    const revision = p.mutationGeneration;
    assert.equal(p.clips.length, 2);
    assert.equal(p.cues.length, 2);
    assert.equal(p.cues[1].offsetInClipMs, 100);
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.mutationGeneration, revision);
    preview = await call(route + "/undo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.cues.length, 0);
    assert.equal(p.clips.length, 1);
    preview = await call(route + "/redo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.cues.length, 2);
    await call(route + "/export", { subtitleMode: "burn-in" });
    for (let i = 0; i < 2000; i++) {
      p = await call(route);
      if (p.jobs.at(-1).state === "completed") break;
      assert.notEqual(p.jobs.at(-1).state, "failed", p.jobs.at(-1).error);
      await delay();
    }
    assert.equal(p.jobs.at(-1).state, "completed");
    assert.equal(asrCalls + planCalls, 2);
    const download = await fetch(
      context().base +
        "/api" +
        route +
        "/download?id=" +
        p.deliverables.at(-1).id,
      { headers: { Authorization: "Bearer " + context().token } },
    );
    assert(download.ok);
    const bytes = Buffer.from(await download.arrayBuffer());
    assert.equal(bytes.subarray(4, 8).toString(), "ftyp");
    return {
      result: "PASS",
      fixture: "simulated supplier; real media and execution",
      projectId: p.id,
      asrCalls,
      planCalls,
      requests: asrCalls + planCalls,
      grantAndBudgetBlocked: true,
      combinedAtomicConfirm: true,
      cancelUndoRedo: true,
      noReplay: true,
      exported: true,
      execution,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  } finally {
    await call("/settings", original);
    supplier.closeAllConnections();
    await new Promise((r) => supplier.close(r));
  }
}

export async function verifyBatchEditingPackage({ call, context, source }) {
  let p = await call("/projects", {
    name: "MEP ops转换 · 真实批次验收",
    mode: "edit",
    aspect: "16:9",
  });
  const route = "/projects/" + p.id;
  const upload = await fetch(
    context().base + "/api" + route + "/upload?name=batch-fixture.mp4",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + context().token },
      body: source,
    },
  );
  const imported = await upload.json();
  assert(upload.ok, imported.error);
  p = await call(route + "/confirm-operation", { previewId: imported.id });
  const baseline = JSON.stringify(p.clips),
    ctx = await call(route + "/batch-context");
  assert(!JSON.stringify(ctx).includes("/imports/"));
  const id = p.clips[0].id,
    ops = [
      { op: "cut", clip: id, at: 1 },
      { op: "cut", clip: id + "-cut1", at: 2 },
      { op: "remove", clip: id + "-cut1", ripple: true },
      { op: "move", clip: id + "-cut1-cut1", at: 0 },
      { op: "move", clip: id, at: 1 },
      { op: "set", clip: id + "-cut1-cut1", field: "volume", value: 0.5 },
    ];
  let preview = await call(route + "/batch-edit", { base: ctx.base, ops });
  assert.equal(preview.operations.length, ops.length);
  assert.equal(JSON.stringify((await call(route)).clips), baseline);
  const takeover = await verifyOperationExecution({
    call,
    route,
    preview,
    cancel: true,
  });
  preview = await call(route + "/batch-edit", { base: ctx.base, ops });
  const execution = await verifyOperationExecution({ call, route, preview });
  p = await call(route + "/confirm-operation", { previewId: preview.id });
  assert.equal(p.clips.length, 2);
  assert.equal(p.clips[1].volume, 0.5);
  await assert.rejects(
    call(route + "/batch-edit", { base: ctx.base, ops }),
    /版本已变化/,
  );
  const latest = await call(route + "/batch-context");
  await assert.rejects(
    call(route + "/batch-edit", {
      base: latest.base,
      ops: [{ op: "file", path: "pages/title.html", text: "<script/>" }],
    }),
    /不支持|无效/,
  );
  preview = await call(route + "/undo", {});
  p = await call(route + "/confirm-operation", { previewId: preview.id });
  assert.equal(JSON.stringify(p.clips), baseline);
  preview = await call(route + "/redo", {});
  p = await call(route + "/confirm-operation", { previewId: preview.id });
  assert.equal(p.clips.length, 2);
  return {
    result: "PASS",
    projectId: p.id,
    operations: ops.length,
    atomicCancelConfirmUndoRedo: true,
    staleRejected: true,
    scriptRejected: true,
    modelRequests: 0,
    execution: {
      ...execution,
      takeoverRolledBack: takeover.takeoverRolledBack,
    },
  };
}

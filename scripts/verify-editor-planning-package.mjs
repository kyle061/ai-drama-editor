// Explicit local model fixture only. Exercise the real App/Go/Python and MP4.
import http from "node:http";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyEditorPlanningPackage({
  call,
  context,
  source,
  restart,
  verifySourceChange,
}) {
  let mode = "edit",
    requests = 0;
  const supplier = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404);
      res.end();
      return;
    }
    requests++;
    if (mode === "hold") return;
    res.setHeader("Content-Type", "application/json");
    if (mode === "fail") {
      res.writeHead(429);
      res.end('{"error":"Explicit fixture failure"}');
      return;
    }
    const input = JSON.parse(JSON.parse(raw).messages[1].content);
    const keep = input.clips.map((c) => ({
      clipId: c.id,
      sourceInMs: c.sourceInMs,
      sourceOutMs: mode === "same" ? c.sourceOutMs : 2000,
      reason: "Explicit fixture: preserve the selected source range",
    }));
    res.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: mode === "truncated" ? "length" : "stop",
            message: {
              content:
                mode === "truncated"
                  ? '{"keep":['
                  : JSON.stringify({
                      summary: "Explicit saved editing proposal",
                      keep,
                      conflict: "",
                    }),
            },
          },
        ],
        usage: { prompt_tokens: 13, completion_tokens: 21 },
      }),
    );
  });
  await new Promise((resolve) => supplier.listen(0, "127.0.0.1", resolve));
  const original = (await call("/bootstrap")).settings;
  let project, savedTaskId;
  const delay = () => new Promise((resolve) => setTimeout(resolve, 30));
  async function wait(task, state) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const value = await call("/production/tasks/" + task.id);
      if (value.state === state) return value;
      if (["failed", "cancelled"].includes(value.state))
        throw new Error(value.error || value.state);
      await delay();
    }
    throw new Error("Saved editor task did not reach " + state);
  }
  async function control(task, action, extra = {}) {
    return call("/production/tasks/" + task.id + "/control", {
      action,
      revision: task.revision,
      ...extra,
    });
  }
  async function projectFile(route) {
    const { base, token } = context();
    const response = await fetch(base + "/api" + route + "/project-file", {
      headers: { Authorization: "Bearer " + token },
    });
    assert(response.ok);
    return response.text();
  }
  try {
    assert.equal((await call("/production/editor-planning")).enabled, true);
    const provider = {
      ...original.providers[0],
      id: "explicit-saved-fixture",
      name: "Explicit local saved-task fixture",
      kind: "local",
      baseUrl: `http://127.0.0.1:${supplier.address().port}/v1`,
      model: "explicit-saved-model",
      enabled: true,
    };
    const alternative = {
      ...provider,
      id: "explicit-saved-alternative",
      model: "explicit-alternative-model",
    };
    const grants = { text: true, audio: false, frames: false, video: false };
    const settings = {
      ...original,
      providers: [...original.providers, provider, alternative],
      budgetLimit: null,
      assignments: { ...original.assignments, plan: provider.id },
      dataScope: {
        ...original.dataScope,
        providerPermissions: {
          ...original.dataScope.providerPermissions,
          [provider.id]: grants,
          [alternative.id]: grants,
        },
      },
    };
    await call("/settings", settings);
    project = await call("/projects", {
      name: "Saved editing task · explicit fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + project.id;
    const { base, token } = context();
    const upload = await fetch(
      base + "/api" + route + "/upload?name=explicit-saved-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: source,
      },
    );
    const imported = await upload.json();
    assert(upload.ok, imported.error);
    project = await call(route + "/confirm-operation", {
      previewId: imported.id,
    });
    const before = await projectFile(route);
    const input = {
      autoCut: true,
      subtitles: false,
      goal: "Explicit saved-task fixture: shorten to two seconds",
      durationMs: 2000,
      language: "en",
    };
    const request = {
      projectId: project.id,
      requestId: "editor_" + randomUUID(),
      providerId: provider.id,
      providerModel: provider.model,
      input,
    };
    await assert.rejects(
      call("/production/editor-planning", { ...request, unexpected: true }),
      /unknown|未知|字段/,
    );
    let task = await call("/production/editor-planning", request);
    assert.equal(
      (await call("/production/editor-planning", request)).id,
      task.id,
    );
    savedTaskId = task.id;
    await call("/settings", { ...settings, budgetLimit: 1 });
    task = await wait(await control(task, "start"), "paused");
    assert.equal(
      requests,
      0,
      "Unknown cost must not send a model request with a budget limit",
    );
    await assert.rejects(control(task, "resume"), /重试|中断/);
    await call("/settings", settings);
    mode = "fail";
    task = await wait(await control(task, "retry"), "paused");
    assert.equal(requests, 1);
    mode = "edit";
    task = await wait(
      await control(task, "retry", {
        providerId: alternative.id,
        providerModel: alternative.model,
      }),
      "succeeded",
    );
    assert.equal(requests, 2);
    assert.equal(
      task.steps[0].attempts.length,
      1,
      "Completed local step must not repeat",
    );
    assert.equal(task.steps[1].output.usage.inputTokens, 13);
    assert.equal(task.steps[1].output.model, alternative.model);
    assert.equal(task.steps[1].output.costUSD, null);
    assert.equal(
      await projectFile(route),
      before,
      "Planning must not write the Project",
    );
    if (restart) await restart();
    const overview = await call("/production?projectId=" + project.id);
    assert.equal(
      overview.tasks.find((t) => t.id === task.id).state,
      "succeeded",
    );
    const privateRoute = await fetch(
      context().base + "/api/production/tasks/" + task.id + "/prepare-editor",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + context().token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ projectId: project.id }),
      },
    );
    assert.equal(
      privateRoute.ok,
      false,
      "Private detached endpoint must not be publicly forwarded",
    );
    let preview = await call(route + "/saved-ai-edit", { taskId: task.id });
    assert.equal(preview.kind, "operation-preview");
    assert.equal(
      preview.assistantReport.summary,
      "Explicit saved editing proposal",
    );
    await call(route + "/discard-operation", { previewId: preview.id });
    assert.equal(await projectFile(route), before);
    preview = await call(route + "/saved-ai-edit", { taskId: task.id });
    if (verifySourceChange) await verifySourceChange({ route, preview });
    await call(route + "/discard-operation", { previewId: preview.id });
    project = await call(route + "/saved-ai-edit", { taskId: task.id, execute: true });
    const confirmed = await projectFile(route);
    assert.equal(project.clips[0].sourceOutMs, 2000);
    assert.equal(project.history.at(-1).assistantTaskId, task.id);
    await call(route + "/saved-ai-edit", { taskId: task.id, execute: true });
    assert.equal(
      await projectFile(route),
      confirmed,
      "Repeated automatic execution must be idempotent",
    );
    assert.equal(
      requests,
      2,
      "Restart/review/cancel/confirm must not resend a model request",
    );
    preview = await call(route + "/undo", {});
    project = await call(route + "/confirm-operation", {
      previewId: preview.id,
    });
    assert.equal(project.clips[0].sourceOutMs, 3000);
    preview = await call(route + "/redo", {});
    project = await call(route + "/confirm-operation", {
      previewId: preview.id,
    });
    assert.equal(project.clips[0].sourceOutMs, 2000);
    await assert.rejects(
      call(route + "/saved-ai-edit", { taskId: task.id }),
      /工程已变化/,
    );
    await call(route + "/export", { subtitleMode: "sidecar" });
    const deadline = Date.now() + 180000;
    do {
      project = await call(route);
      assert.notEqual(
        project.jobs.at(-1).state,
        "failed",
        project.jobs.at(-1).error,
      );
      if (project.jobs.at(-1).state === "completed") break;
      await delay();
    } while (Date.now() < deadline);
    assert.equal(project.jobs.at(-1).state, "completed");
    const download = await fetch(
      context().base +
        "/api" +
        route +
        "/download?id=" +
        project.deliverables.at(-1).id,
      { headers: { Authorization: "Bearer " + context().token } },
    );
    assert(download.ok);
    const video = Buffer.from(await download.arrayBuffer());
    assert(video.length > 1000 && video.subarray(4, 8).toString() === "ftyp");
    mode = "same";
    let readOnly = await call("/production/editor-planning", {
      ...request,
      requestId: "editor_" + randomUUID(),
    });
    readOnly = await wait(await control(readOnly, "start"), "succeeded");
    preview = await call(route + "/saved-ai-edit", { taskId: readOnly.id });
    assert.equal(preview.readOnly, true);
    await assert.rejects(
      call(route + "/confirm-operation", { previewId: preview.id }),
      /无需改动/,
    );
    await call(route + "/discard-operation", { previewId: preview.id });
    const beforeReadOnly = await projectFile(route);
    await call(route + "/saved-ai-edit", { taskId: readOnly.id, execute: true });
    assert.equal(await projectFile(route), beforeReadOnly);
    assert.equal(await call(route + "/pending-operation"), null);
    mode = "truncated";
    let incomplete = await call("/production/editor-planning", {
      ...request,
      requestId: "editor_" + randomUUID(),
    });
    incomplete = await wait(await control(incomplete, "start"), "paused");
    assert.match(incomplete.error, /截断/);
    await control(incomplete, "cancel");
    mode = "hold";
    let held = await call("/production/editor-planning", {
      ...request,
      requestId: "editor_" + randomUUID(),
    });
    const previousCount = requests;
    await control(held, "start");
    const sentDeadline = Date.now() + 10000;
    while (requests === previousCount && Date.now() < sentDeadline)
      await delay();
    assert.equal(requests, previousCount + 1);
    held = await call("/production/tasks/" + held.id);
    held = await control(held, "pause");
    held = await wait(held, "paused");
    // Cancellation completion is asynchronous; wait for its persisted retry marker.
    const pausedDeadline = Date.now() + 10000;
    while (
      !held.steps.some((s) => s.requiresRetry) &&
      Date.now() < pausedDeadline
    ) {
      await delay();
      held = await call("/production/tasks/" + held.id);
    }
    assert(held.steps.some((s) => s.requiresRetry));
    if (restart) await restart();
    held = await call("/production/tasks/" + held.id);
    await assert.rejects(control(held, "resume"), /重试|中断/);
    await control(held, "cancel");
    assert.equal(
      requests,
      previousCount + 1,
      "Interrupted task must not replay",
    );
    return {
      result: "PASS",
      supplier: "explicit local text fixture; not real model quality",
      testEnabled: true,
      planningRequests: requests,
      restartVerified: !!restart,
      savedTaskId,
      projectId: project.id,
      originalProjectUnchanged: true,
      noModelReplay: true,
      budgetBlocked: true,
      manualProviderRetry: true,
      cancelConfirmUndoRedo: true,
      exported: true,
      readOnlyAndTruncation: true,
      pauseWithoutReplay: true,
    };
  } finally {
    await call("/settings", original);
    supplier.closeAllConnections();
    await new Promise((resolve) => supplier.close(resolve));
  }
}

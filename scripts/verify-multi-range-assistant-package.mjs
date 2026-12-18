// Real installed API/Go/FFmpeg; local ASR/text responses are explicit fixtures.
import http from "node:http";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function verifyMultiRangeAssistantPackage({
  call,
  context,
  source,
  restart,
}) {
  let planning = 0,
    speech = 0;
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
            { start: 0.2, end: 0.8, text: "First complete fixture phrase." },
            { start: 1.2, end: 1.8, text: "Middle complete fixture phrase." },
            { start: 2.2, end: 2.8, text: "Last complete fixture phrase." },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v1/chat/completions") {
      planning++;
      const input = JSON.parse(JSON.parse(raw).messages[1].content);
      assert.equal(
        input.clips.length,
        1,
        "Fixture must start from ONE unsplit source clip",
      );
      assert.equal(
        (input.transcripts?.[0]?.segments || input.captions).length,
        3,
      );
      const id = input.clips[0].id;
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary:
                    "Explicit fixture: remove middle, split one source and place last before first",
                  keep: [
                    {
                      clipId: id,
                      sourceInMs: 2000,
                      sourceOutMs: 3000,
                      reason: "Last complete phrase first",
                    },
                    {
                      clipId: id,
                      sourceInMs: 0,
                      sourceOutMs: 1000,
                      reason: "First complete phrase second",
                    },
                  ],
                  conflict: "",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 19, completion_tokens: 27 },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end("{}");
  });
  await new Promise((r) => supplier.listen(0, "127.0.0.1", r));
  const original = (await call("/bootstrap")).settings;
  const delay = () => new Promise((r) => setTimeout(r, 30));
  const download = async (route) => {
    const { base, token } = context();
    const r = await fetch(base + "/api" + route, {
      headers: { Authorization: "Bearer " + token },
    });
    assert(r.ok);
    return Buffer.from(await r.arrayBuffer());
  };
  try {
    const provider = {
      ...original.providers[0],
      id: "explicit-multi-range",
      name: "Explicit multi-range acceptance fixture",
      kind: "local",
      baseUrl: `http://127.0.0.1:${supplier.address().port}/v1`,
      model: "explicit-multi-range-model",
      enabled: true,
    };
    await call("/settings", {
      ...original,
      providers: [...original.providers, provider],
      assignments: {
        ...original.assignments,
        plan: provider.id,
        transcribe: provider.id,
      },
      budgetLimit: null,
      dataScope: {
        ...original.dataScope,
        providerPermissions: {
          ...original.dataScope.providerPermissions,
          [provider.id]: {
            text: true,
            audio: true,
            frames: false,
            video: false,
          },
        },
      },
    });
    let p = await call("/projects", {
      name: "Single-source automatic cuts · explicit fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + p.id;
    async function upload(name, bytes) {
      const { base, token } = context();
      const r = await fetch(
        base + "/api" + route + "/upload?name=" + encodeURIComponent(name),
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: bytes,
        },
      );
      const value = await r.json();
      assert(r.ok, value.error);
      return call(route + "/confirm-operation", { previewId: value.id });
    }
    p = await upload("explicit-multi-range.mp4", source);
    assert.equal(p.clips.length, 1);
    const before = (await download(route + "/project-file")).toString();
    const input = {
      autoCut: true,
      subtitles: true,
      goal: "Explicit fixture: remove middle complete phrase and reorder last/first",
      durationMs: 2000,
      language: "en",
    };
    let preview = await call(route + "/ai-edit", input);
    assert.equal(preview.after.clips.length, 2);
    assert(preview.operations.some((op) => op.operationType === "split"));
    assert.equal(preview.after.cues.length, 2);
    await call(route + "/discard-operation", { previewId: preview.id });
    assert.equal((await download(route + "/project-file")).toString(), before);
    // Preparing again is a separate explicit operator action after cancellation.
    // ASR cache is reused; this second text send is counted separately.
    preview = await call(route + "/ai-edit", input);
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    const ordered = () =>
      p.clips.slice().sort((a, b) => a.timelineInMs - b.timelineInMs);
    assert.equal(ordered()[0].sourceInMs, 2000);
    assert.equal(ordered()[0].timelineInMs, 0);
    assert.equal(ordered()[1].sourceOutMs, 1000);
    assert.equal(ordered()[1].timelineInMs, 1000);
    assert.equal(
      p.history.at(-1).operations.filter((op) => op.operationType === "split")
        .length,
      1,
    );
    assert(
      p.cues.every(
        (c) =>
          !c.text.startsWith("Middle") &&
          c.offsetInClipMs === 200 &&
          c.durationMs === 600,
      ),
    );
    preview = await call(route + "/undo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.clips.length, 1);
    assert.equal(p.cues.length, 0);
    preview = await call(route + "/redo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.clips.length, 2);
    assert.equal(p.cues.length, 2);
    await call(route + "/export", { subtitleMode: "burn-in" });
    const end = Date.now() + 180000;
    do {
      p = await call(route);
      assert.notEqual(p.jobs.at(-1).state, "failed", p.jobs.at(-1).error);
      if (p.jobs.at(-1).state === "completed") break;
      await delay();
    } while (Date.now() < end);
    assert.equal(p.jobs.at(-1).state, "completed");
    const video = await download(
      route + "/download?id=" + p.deliverables.at(-1).id,
    );
    assert(video.length > 1000 && video.subarray(4, 8).toString() === "ftyp");
    // Persistent multi-range plan: existing timestamped subtitles, no new ASR.
    preview = await call(route + "/undo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    p = await upload(
      "explicit-three-phrases.srt",
      Buffer.from(
        "1\n00:00:00,200 --> 00:00:00,800\nFirst complete fixture phrase.\n\n2\n00:00:01,200 --> 00:00:01,800\nMiddle complete fixture phrase.\n\n3\n00:00:02,200 --> 00:00:02,800\nLast complete fixture phrase.\n",
      ),
    );
    const baseline = (await download(route + "/project-file")).toString();
    let task = await call("/production/editor-planning", {
      projectId: p.id,
      requestId: "ranges_" + randomUUID(),
      providerId: provider.id,
      providerModel: provider.model,
      input: { ...input, subtitles: false },
    });
    task = await call("/production/tasks/" + task.id + "/control", {
      action: "start",
      revision: task.revision,
    });
    const limit = Date.now() + 30000;
    do {
      task = await call("/production/tasks/" + task.id);
      if (task.state === "succeeded") break;
      assert(!["paused", "failed"].includes(task.state), task.error);
      await delay();
    } while (Date.now() < limit);
    assert.equal(task.state, "succeeded");
    assert.equal(
      (await download(route + "/project-file")).toString(),
      baseline,
    );
    if (restart) await restart();
    const savedReport = task.steps.find((s) => s.nodeId === "plan").output
      .report;
    preview = await call(route + "/saved-ai-edit", { taskId: task.id });
    assert.deepEqual(preview.assistantReport, savedReport);
    await call(route + "/discard-operation", { previewId: preview.id });
    preview = await call(route + "/saved-ai-edit", { taskId: task.id });
    assert.deepEqual(preview.assistantReport, savedReport);
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.clips.length, 2);
    assert.equal(p.cues.length, 2);
    assert.equal(p.history.at(-1).assistantTaskId, task.id);
    assert.equal(planning, 3);
    assert.equal(speech, 1);
    return {
      result: "PASS",
      supplier: "explicit local text/ASR fixture; not real content quality",
      singleSource: true,
      splitAtomicRecords: true,
      automaticCaptions: true,
      persistedReuse: true,
      noModelReplay: true,
      cancelConfirmUndoRedo: true,
      exported: true,
      planningRequests: planning,
      transcriptionRequests: speech,
      restartVerified: !!restart,
    };
  } finally {
    await call("/settings", original);
    supplier.closeAllConnections();
    await new Promise((r) => supplier.close(r));
  }
}

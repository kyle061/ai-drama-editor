// Packaging acceptance only: explicit local text/ASR fixture, real installed API.
import http from "node:http";
import assert from "node:assert/strict";
export async function verifyEditorAssistantPackage({
  call,
  base,
  token,
  source,
}) {
  let mode = "edit";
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
            { start: 0.2, end: 1, text: "First fixture." },
            { start: 1.7, end: 2.5, text: "Second fixture." },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v1/chat/completions") {
      planning++;
      const value = JSON.parse(JSON.parse(raw).messages[1].content);
      if (mode !== "edit") {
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
                          summary: "Explicit package full no-change proposal",
                          keep: value.clips
                            .slice()
                            .sort((a, b) => a.timelineInMs - b.timelineInMs)
                            .map((c) => ({
                              clipId: c.id,
                              sourceInMs: c.sourceInMs,
                              sourceOutMs: c.sourceOutMs,
                              reason: "Preserve complete phrase",
                            })),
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
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  keep: [
                    {
                      clipId: value.clips[1].id,
                      sourceInMs: 1500,
                      sourceOutMs: 3000,
                    },
                    {
                      clipId: value.clips[0].id,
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
  await new Promise((r) => supplier.listen(0, "127.0.0.1", r));
  const original = (await call("/bootstrap")).settings;
  try {
    const id = "explicit-integrated-fixture";
    const provider = {
      ...original.providers[0],
      id,
      name: "Explicit package fixture",
      kind: "local",
      baseUrl: `http://127.0.0.1:${supplier.address().port}/v1`,
      model: "explicit-local-model",
      enabled: true,
    };
    const grants = {
      ...(original.dataScope.providerPermissions || {}),
      [id]: { text: true, audio: true, frames: false, video: false },
    };
    const settings = {
      ...original,
      providers: [...original.providers, provider],
      assignments: { ...original.assignments, plan: id, transcribe: id },
      budgetLimit: null,
      dataScope: { ...original.dataScope, providerPermissions: grants },
    };
    await call("/settings", settings);
    let p = await call("/projects", {
      name: "Integrated editor · explicit fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + p.id;
    const response = await fetch(
      base + "/api" + route + "/upload?name=explicit-test-fixture.mp4",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: source,
      },
    );
    const uploaded = await response.json();
    assert(response.ok, uploaded.error);
    p = await call(route + "/confirm-operation", { previewId: uploaded.id });
    let preview = await call(route + "/edit", {
      label: "Explicit split fixture",
      commands: [
        {
          type: "split",
          clipId: p.clips[0].id,
          atMs: 1500,
          rightId: "integrated-right",
        },
      ],
    });
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    const prior = JSON.stringify(p);
    const input = {
      goal: "Explicit fixture: reorder full phrases",
      autoCut: true,
      subtitles: true,
      durationMs: 2600,
      language: "en",
    };
    await call("/settings", { ...settings, budgetLimit: 1 });
    await assert.rejects(call(route + "/ai-edit", input), /预算/);
    assert.equal(speech, 0);
    assert.equal(planning, 0);
    await call("/settings", settings);
    preview = await call(route + "/ai-edit", input);
    assert.equal(preview.kind, "operation-preview");
    assert.equal(preview.after.cues.length, 2);
    await call(route + "/discard-operation", { previewId: preview.id });
    assert.equal(JSON.stringify(await call(route)), prior);
    preview = await call(route + "/ai-edit", input);
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.cues.length, 2);
    assert.equal(
      p.clips.find((c) => c.id === "integrated-right").timelineInMs,
      0,
    );
    preview = await call(route + "/undo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.cues.length, 0);
    preview = await call(route + "/redo", {});
    p = await call(route + "/confirm-operation", { previewId: preview.id });
    assert.equal(p.cues.length, 2);
    await call(route + "/export", { subtitleMode: "burn-in" });
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      p = await call(route);
      const job = p.jobs.at(-1);
      assert.notEqual(job.state, "failed", job.error);
      if (job.state === "completed") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(p.jobs.at(-1).state, "completed");
    const item = p.deliverables.at(-1);
    const download = await fetch(
      base + "/api" + route + "/download?id=" + item.id,
      { headers: { Authorization: "Bearer " + token } },
    );
    assert.equal(download.status, 200);
    assert((await download.arrayBuffer()).byteLength > 1000);
    assert.equal(speech, 1);
    assert.equal(planning, 2);
    const priorReport = JSON.stringify(p);
    mode = "same";
    preview = await call(route + "/ai-edit", {
      ...input,
      subtitles: false,
      durationMs: 60000,
    });
    assert.equal(preview.readOnly, true);
    assert.equal(
      preview.assistantReport.summary,
      "Explicit package full no-change proposal",
    );
    assert.equal(preview.assistantReport.clips.length, 2);
    await assert.rejects(
      call(route + "/confirm-operation", { previewId: preview.id }),
      /无需改动/,
    );
    await call(route + "/discard-operation", { previewId: preview.id });
    mode = "truncated";
    const streamed = await fetch(base + "/api" + route + "/ai-edit", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      body: JSON.stringify({ ...input, subtitles: false, durationMs: 60000 }),
    });
    const events = (await streamed.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(events[0].stage, "checking");
    assert.equal(events.at(-1).code, "incomplete_response");
    assert(!events.some((item) => item.type === "result"));
    assert.equal(JSON.stringify(await call(route)), priorReport);
    assert.equal(planning, 4);
    return {
      fullPlanReport: true,
      truncatedResponseRejected: true,
      result: "PASS",
      supplier: "explicit local ASR/text fixture; not real supplier quality",
      planningRequests: planning,
      transcriptionRequests: speech,
      cancelConfirmUndoRedo: true,
      exported: true,
    };
  } finally {
    await call("/settings", original);
    await new Promise((r) => supplier.close(r));
  }
}

// Real installed-process handoff acceptance, using explicit local plan/tone fixtures.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import ffprobe from "ffprobe-static";

export async function verifyScriptNarrationPackage({
  call,
  base,
  token,
  projectId,
  directory,
}) {
  const narration =
    "Explicit package fixture narration. This tone is not real speech quality.";
  const waveFile = path.join(directory, "explicit-script-voice-fixture.wav");
  execFileSync(ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1",
    "-ac",
    "1",
    "-ar",
    "16000",
    "-c:a",
    "pcm_s16le",
    "-y",
    waveFile,
  ]);
  const wav = await fs.readFile(waveFile);
  let textRequests = 0,
    voiceRequests = 0,
    transcriptionRequests = 0,
    supplierError;
  const supplier = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      if (req.url === "/v1/audio/transcriptions") {
        transcriptionRequests++;
        assert(raw.includes("verbose_json") && raw.includes("WAVE"));
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            language: "en",
            segments: [{ start: 0.125, end: 0.875, text: "Caption fixture." }],
          }),
        );
        return;
      }
      const body = JSON.parse(raw);
      if (req.url === "/v1/audio/speech") {
        voiceRequests++;
        assert.equal(body.input, narration);
        assert.equal(body.voice, "fixture_voice");
        res.setHeader("Content-Type", "audio/wav");
        res.end(wav);
      } else if (req.url === "/v1/chat/completions") {
        textRequests++;
        const isBoard = body.messages[0].content.includes("分镜师");
        const result = isBoard
          ? {
              summary: "Explicit local fixture storyboard",
              shots: [
                {
                  segmentId: "s1",
                  description: "Green image fixture",
                  narration,
                  durationMs: 10000,
                },
              ],
            }
          : {
              title: "Explicit package fixture",
              summary: "Local plan and tone acceptance only",
              narration,
              segments: [
                {
                  id: "s1",
                  text: narration,
                  visual: "Green image fixture",
                  durationMs: 10000,
                },
              ],
            };
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(result) } }],
            usage: { prompt_tokens: 12, completion_tokens: 20 },
          }),
        );
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    } catch (e) {
      supplierError = e;
      res.statusCode = 500;
      res.end("{}");
    }
  });
  await new Promise((resolve, reject) => {
    supplier.once("error", reject);
    supplier.listen(0, "127.0.0.1", resolve);
  });
  try {
    const { settings } = await call("/bootstrap");
    const providerId = "package_script_voice_fixture";
    settings.providers.push({
      id: providerId,
      kind: "local",
      name: "Explicit local plan and tone fixture",
      baseUrl: `http://127.0.0.1:${supplier.address().port}/v1`,
      model: "explicit-fixture-model",
      enabled: true,
      timeoutMs: 10000,
      concurrency: 1,
      supportsSpeech: true,
    });
    settings.dataScope.providerPermissions = {
      ...settings.dataScope.providerPermissions,
      [providerId]: { text: true, audio: true, frames: false, video: false },
    };
    settings.budgetLimit = null;
    await call("/settings", settings);
    const projectBefore = await call(`/projects/${projectId}`);
    let source = await call("/production/agents", {
      projectId,
      requestId: "package-script-source",
      article: "The original article must not be used as the voice input.",
      goal: "Explicit package acceptance",
      mode: "copilot",
      providerId,
      targetSeconds: 10,
    });
    async function control(task, action) {
      return call(`/production/tasks/${task.id}/control`, {
        action,
        revision: task.revision,
        nodeId: "review",
      });
    }
    async function wait(task, state) {
      const end = Date.now() + 120000;
      while (Date.now() < end) {
        task = await call(`/production/tasks/${task.id}`);
        if (task.state === state) return task;
        assert(
          !["failed", "paused", "cancelled"].includes(task.state),
          task.error,
        );
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail("Script narration fixture timed out");
    }
    source = await wait(await control(source, "start"), "waiting_approval");
    source = await wait(await control(source, "approve"), "succeeded");
    const route = `/production/tasks/${source.id}/narration`;
    const request = {
      revision: source.revision,
      nodeId: "script",
      requestId: "package-script-voice",
      providerId,
      voice: "fixture_voice",
      speed: 1,
    };
    let derived = await call(route, request);
    assert.equal(derived.state, "pending");
    assert.equal(voiceRequests, 0);
    assert.equal(derived.input.agent.article, narration);
    assert.equal(derived.input.agent.scriptSource.taskId, source.id);
    assert.equal(
      derived.input.agent.scriptSource.textSha256,
      createHash("sha256").update(narration).digest("hex"),
    );
    assert.equal((await call(route, request)).id, derived.id);
    derived = await wait(await control(derived, "start"), "waiting_approval");
    derived = await wait(await control(derived, "approve"), "succeeded");
    if (supplierError) throw supplierError;
    assert.equal(textRequests, 2);
    assert.equal(voiceRequests, 1);
    const audioURL = base + `/api/production/tasks/${derived.id}/audio/voice`;
    const headers = { Authorization: "Bearer " + token };
    assert.equal((await fetch(audioURL)).status, 401);
    const audioResponse = await fetch(audioURL, { headers });
    assert.equal(audioResponse.status, 200);
    const audio = Buffer.from(await audioResponse.arrayBuffer());
    assert.deepEqual(audio, wav);
    async function upload() {
      const response = await fetch(
        base +
          `/api/projects/${projectId}/upload?name=explicit-reviewed-script-tone.wav&audioRole=narration`,
        { method: "POST", headers, body: audio },
      );
      const preview = await response.json();
      assert(response.ok, preview.error);
      return preview;
    }
    let preview = await upload();
    await call(`/projects/${projectId}/discard-operation`, {
      previewId: preview.id,
    });
    assert.deepEqual(await call(`/projects/${projectId}`), projectBefore);
    preview = await upload();
    const project = await call(`/projects/${projectId}/confirm-operation`, {
      previewId: preview.id,
    });
    assert.equal(project.clips.length, projectBefore.clips.length + 1);
    // Isolated acceptance workspace: explicitly install the new template while
    // the first compatible release still keeps it disabled for user workspaces.
    const overview = await call("/production");
    if (!overview.templates.some((d) => d.id === "voice-transcription")) {
      await call("/production/templates", {
        id: "voice-transcription",
        version: 1,
        name: "配音时间戳字幕",
        description: "Explicit package ASR fixture",
        nodes: [
          {
            id: "project",
            label: "读取当前工程",
            kind: "project_summary",
            needs: [],
            timeoutMs: 10000,
          },
          {
            id: "transcript",
            label: "识别配音与时间戳",
            kind: "tool",
            toolId: "transcribe_audio",
            needs: ["project"],
            timeoutMs: 120000,
          },
          {
            id: "review",
            label: "核对转写字幕",
            kind: "approval",
            needs: ["transcript"],
            timeoutMs: 10000,
          },
          {
            id: "report",
            label: "保存字幕报告",
            kind: "report",
            needs: ["review"],
            timeoutMs: 10000,
          },
        ],
      });
    }
    const asset = project.assets.find(
      (a) => a.contentSha256 === derived.steps[1].output.result.sha256,
    );
    assert(asset, "Imported voice asset missing");
    let transcription = await call(
      `/production/tasks/${derived.id}/transcription`,
      {
        revision: derived.revision,
        nodeId: "voice",
        assetId: asset.id,
        providerId,
        language: "en",
        requestId: "package-voice-transcript",
      },
    );
    assert.equal(transcription.state, "pending");
    assert.equal(transcriptionRequests, 0);
    transcription = await wait(
      await control(transcription, "start"),
      "waiting_approval",
    );
    assert.equal(transcriptionRequests, 1);
    transcription = await wait(
      await control(transcription, "approve"),
      "succeeded",
    );
    assert.equal(transcription.input.agent.voiceSource.taskId, derived.id);
    const captionsRoute = `/projects/${projectId}/production-captions`;
    const captionBody = { taskId: transcription.id, nodeId: "transcript" };
    let captionPreview = await call(captionsRoute, captionBody);
    assert.equal(captionPreview.after.cues.length, project.cues.length + 1);
    await call(`/projects/${projectId}/discard-operation`, {
      previewId: captionPreview.id,
    });
    assert.deepEqual(await call(`/projects/${projectId}`), project);
    captionPreview = await call(captionsRoute, captionBody);
    const captioned = await call(`/projects/${projectId}/confirm-operation`, {
      previewId: captionPreview.id,
    });
    assert(
      captioned.cues.some(
        (c) => c.text === "Caption fixture." && c.durationMs === 750,
      ),
    );
    assert.equal(transcriptionRequests, 1);
    const options = await call(
      `/production/tasks/${transcription.id}/assembly?projectId=${projectId}&nodeId=transcript`,
    );
    assert.equal(options.durationMs, 1000);
    assert.equal(options.planningTaskId, source.id);
    const image = captioned.assets.find(
      (a) => a.kind === "image" && a.status === "ready",
    );
    assert(image, "Assembly needs the reviewed imported PNG fixture");
    const assemblyBody = {
      taskId: transcription.id,
      nodeId: "transcript",
      revision: options.taskRevision,
      projectSha256: options.projectSha256,
      shots: options.shots.map((s) => ({
        segmentId: s.segmentId,
        assetId: image.id,
        durationMs: s.durationMs,
      })),
    };
    const assemblyRoute = `/projects/${projectId}/production-assembly`;
    let assemblyPreview = await call(assemblyRoute, assemblyBody);
    assert.equal(
      assemblyPreview.after.clips.filter((c) => c.track === "video").length,
      1,
    );
    await call(`/projects/${projectId}/discard-operation`, {
      previewId: assemblyPreview.id,
    });
    assert.deepEqual(await call(`/projects/${projectId}`), captioned);
    assemblyPreview = await call(assemblyRoute, assemblyBody);
    const assembled = await call(`/projects/${projectId}/confirm-operation`, {
      previewId: assemblyPreview.id,
    });
    assert.deepEqual(assembled.cues, captioned.cues);
    assert.equal(
      assembled.clips.find((c) => c.track === "video").sourceOutMs,
      1000,
    );
    let historyPreview = await call(`/projects/${projectId}/undo`, {});
    const undone = await call(`/projects/${projectId}/confirm-operation`, {
      previewId: historyPreview.id,
    });
    assert.deepEqual(undone.clips, captioned.clips);
    historyPreview = await call(`/projects/${projectId}/redo`, {});
    const redone = await call(`/projects/${projectId}/confirm-operation`, {
      previewId: historyPreview.id,
    });
    assert.deepEqual(redone.clips, assembled.clips);
    assert.deepEqual(redone.cues, captioned.cues);
    await call(`/projects/${projectId}/export`, { subtitleMode: "burn-in" });
    let exported = await call(`/projects/${projectId}`);
    for (let i = 0; i < 1200; i++) {
      assert.notEqual(
        exported.jobs.at(-1)?.state,
        "failed",
        exported.jobs.at(-1)?.error,
      );
      if (
        exported.jobs.at(-1)?.state === "completed" &&
        exported.deliverables.length > projectBefore.deliverables.length
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
      exported = await call(`/projects/${projectId}`);
    }
    assert.equal(exported.jobs.at(-1)?.state, "completed");
    assert(exported.deliverables.length > projectBefore.deliverables.length);
    const download = await fetch(
      base +
        `/api/projects/${projectId}/download?id=` +
        encodeURIComponent(exported.deliverables.at(-1).id),
      { headers },
    );
    assert.equal(download.status, 200);
    const mp4 = Buffer.from(await download.arrayBuffer());
    const output = path.join(directory, "explicit-script-narration-export.mp4");
    await fs.writeFile(output, mp4);
    const info = JSON.parse(
      execFileSync(
        ffprobe.path,
        ["-v", "error", "-show_streams", "-show_format", "-of", "json", output],
        { encoding: "utf8" },
      ),
    );
    assert(info.streams.some((s) => s.codec_type === "audio"));
    assert(info.streams.some((s) => s.codec_name === "h264"));
    assert(Math.abs(+info.format.duration - 1) < 0.15);
    const sourceAfter = await call(`/production/tasks/${source.id}`);
    assert.equal(sourceAfter.revision, source.revision);
    assert.equal(textRequests, 2);
    assert.equal(voiceRequests, 1);
    assert.equal(transcriptionRequests, 1);
    return {
      supplier:
        "explicit local plan, tone and ASR fixtures; not real supplier quality",
      projectId,
      sourceTaskId: source.id,
      voiceTaskId: derived.id,
      transcriptionTaskId: transcription.id,
      transcriptionRequests,
      assembly:
        "reviewed storyboard + real narration duration + preserved captions; cancel/confirm/undo/redo PASS",
      sourceTextSHA256: derived.input.agent.scriptSource.textSha256,
      planningRequests: textRequests,
      voiceRequests,
      exportDurationSeconds: +info.format.duration,
      codec: "h264",
      result: "PASS",
    };
  } finally {
    supplier.closeAllConnections();
    await new Promise((resolve) => supplier.close(resolve));
  }
}

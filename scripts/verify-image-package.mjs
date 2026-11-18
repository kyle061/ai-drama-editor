// Installed-package acceptance with an explicitly local PNG supplier fixture.
// No real Key, image quality claim, or application business logic lives here.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import ffmpeg from "ffmpeg-static";
import ffprobe from "ffprobe-static";

export async function verifyImagePackage({ call, base, token, directory }) {
  const png = execFileSync(ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=green:s=1024x1024",
    "-frames:v",
    "1",
    "-f",
    "image2pipe",
    "-c:v",
    "png",
    "pipe:1",
  ]);
  let imageRequests = 0,
    modelRequests = 0,
    available = false,
    supplierError;
  const supplier = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/v1/models") {
        modelRequests++;
        response.end(
          JSON.stringify({
            data: available
              ? [{ id: "gpt-image-2" }]
              : [{ id: "explicit-text-fixture" }],
          }),
        );
      } else if (request.url === "/v1/images/generations") {
        imageRequests++;
        const body = JSON.parse(Buffer.concat(chunks).toString());
        assert.equal(body.model, "gpt-image-2");
        assert.equal(body.size, "1024x1024");
        assert.equal(body.n, 1);
        response.end(
          JSON.stringify({
            data: [{ b64_json: png.toString("base64") }],
            usage: { input_tokens: 12, output_tokens: 20 },
          }),
        );
      } else {
        response.statusCode = 404;
        response.end("{}");
      }
    } catch (error) {
      supplierError = error;
      response.statusCode = 500;
      response.end("{}");
    }
  });
  await new Promise((resolve, reject) => {
    supplier.once("error", reject);
    supplier.listen(0, "127.0.0.1", resolve);
  });
  try {
    const bootstrap = await call("/bootstrap");
    assert(Object.values(bootstrap.hasKeys).every((value) => !value));
    const settings = structuredClone(bootstrap.settings);
    const providerId = "package_image_fixture";
    settings.providers.push({
      id: providerId,
      kind: "local",
      name: "Explicit local PNG fixture",
      baseUrl: "http://127.0.0.1:" + supplier.address().port + "/v1",
      model: "explicit-text-fixture",
      timeoutMs: 10000,
      concurrency: 1,
      enabled: true,
      supportsImageGeneration: true,
    });
    settings.dataScope.providerPermissions = {
      ...settings.dataScope.providerPermissions,
      [providerId]: { text: true, audio: false, frames: false, video: false },
    };
    settings.budgetLimit = 1;
    await call("/settings", settings);
    const definitions = await call("/production");
    assert(
      definitions.templates.some(
        (template) => template.id === "gpt-image" && template.version === 1,
      ),
      "Default GPT image template missing from installed package",
    );
    let project = await call("/projects", {
      name: "Installed package · explicit local PNG fixture",
      mode: "edit",
      aspect: "16:9",
    });
    const route = "/projects/" + project.id;
    let task = await call("/production/agents", {
      projectId: project.id,
      workflowId: "gpt-image",
      version: 1,
      requestId: "package-image-fixture",
      article: "Explicit local green PNG for package acceptance only",
      goal: "Not real GPT image quality",
      providerId,
      targetSeconds: 10,
      mode: "copilot",
    });
    async function waitTask(state) {
      const until = Date.now() + 120000;
      while (Date.now() < until) {
        task = await call("/production/tasks/" + task.id);
        if (task.state === state) return;
        assert(!["failed", "cancelled"].includes(task.state), task.error);
        if (task.state === "paused" && state !== "paused")
          assert.fail(task.error);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail("Image package task timed out");
    }
    async function control(action) {
      task = await call("/production/tasks/" + task.id + "/control", {
        action,
        revision: task.revision,
        nodeId: "review",
      });
    }
    await control("start");
    await waitTask("paused");
    assert.match(task.error, /预算/);
    assert.equal(imageRequests, 0);
    assert.equal(modelRequests, 0);
    settings.budgetLimit = null;
    await call("/settings", settings);
    await control("retry");
    await waitTask("paused");
    assert.match(task.error, /模型列表/);
    assert.equal(imageRequests, 0);
    assert.equal(modelRequests, 1);
    available = true;
    await control("retry");
    await waitTask("waiting_approval");
    if (supplierError) throw supplierError;
    assert.equal(imageRequests, 1);
    assert.equal((await call(route)).clips.length, 0);
    const imageRoute =
      base + "/api/production/tasks/" + task.id + "/image/image";
    assert.equal((await fetch(imageRoute)).status, 401);
    const headers = { Authorization: "Bearer " + token };
    const response = await fetch(imageRoute, { headers });
    assert.equal(response.status, 200);
    const saved = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(saved, png);
    assert.equal(
      (await fetch(imageRoute, { headers: { ...headers, Range: "bytes=0-7" } }))
        .status,
      206,
    );
    await control("approve");
    await waitTask("succeeded");
    const output =
      task.steps.find((step) => step.nodeId === "image")?.output ||
      task.steps[1].output;
    assert.equal(output.result.width, 1024);
    assert.equal(output.result.height, 1024);
    assert.equal(output.costUSD, null);
    async function upload() {
      const response = await fetch(
        base + "/api" + route + "/upload?name=explicit-generated-fixture.png",
        { method: "POST", headers, body: saved },
      );
      const preview = await response.json();
      assert(response.ok, preview.error);
      assert.equal(preview.kind, "operation-preview");
      return preview;
    }
    let preview = await upload();
    await call(route + "/discard-operation", { previewId: preview.id });
    assert.equal((await call(route)).clips.length, 0);
    preview = await upload();
    project = await call(route + "/confirm-operation", {
      previewId: preview.id,
    });
    assert.equal(project.assets[0].kind, "image");
    assert.equal(project.clips.length, 1);
    await call(route + "/export", {});
    const until = Date.now() + 120000;
    while (Date.now() < until) {
      project = await call(route);
      assert.notEqual(
        project.jobs.at(-1)?.state,
        "failed",
        project.jobs.at(-1)?.error,
      );
      if (
        project.jobs.at(-1)?.state === "completed" &&
        project.deliverables.length
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(project.jobs.at(-1).state, "completed");
    const download = await fetch(
      base +
        "/api" +
        route +
        "/download?id=" +
        encodeURIComponent(project.deliverables.at(-1).id),
      { headers },
    );
    assert.equal(download.status, 200);
    const mp4 = Buffer.from(await download.arrayBuffer());
    const filename = path.join(directory, "explicit-image-export.mp4");
    await fs.writeFile(filename, mp4);
    const info = JSON.parse(
      execFileSync(
        ffprobe.path,
        [
          "-v",
          "error",
          "-show_format",
          "-show_streams",
          "-of",
          "json",
          filename,
        ],
        { encoding: "utf8" },
      ),
    );
    const video = info.streams.find((stream) => stream.codec_type === "video");
    assert.deepEqual(
      [video.codec_name, video.width, video.height],
      ["h264", 1920, 1080],
    );
    assert(Math.abs(+info.format.duration - 5) < 0.15);
    assert.deepEqual(
      Buffer.from(await (await fetch(imageRoute, { headers })).arrayBuffer()),
      png,
    );
    assert.equal(imageRequests, 1);
    return {
      supplier: "explicit-local-PNG-fixture; not real GPT quality",
      generationRequests: imageRequests,
      modelRequests,
      imageSHA256: createHash("sha256").update(png).digest("hex"),
      width: 1024,
      height: 1024,
      exportCodec: video.codec_name,
      exportDurationSeconds: +info.format.duration,
      exportSHA256: createHash("sha256").update(mp4).digest("hex"),
      result: "PASS",
    };
  } finally {
    supplier.closeAllConnections();
    await new Promise((resolve) => supplier.close(resolve));
  }
}

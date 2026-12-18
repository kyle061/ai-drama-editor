import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyRetakeReviewPackage({ base, log, directory, ffmpeg, call }, motion) {
  const { activeProjectId: originalId } = await motion("projects");
  const original = await motion("timeline");
  const source = path.join(directory, "retake-review.mp4");
  execFileSync(ffmpeg, [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", "color=c=red:s=320x180:r=24:d=2",
    "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=24:d=2",
    "-f", "lavfi", "-i", "color=c=green:s=320x180:r=24:d=2",
    "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:d=2",
    "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:d=2",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:d=2",
    "-filter_complex", "[0:v][3:a][1:v][4:a][2:v][5:a]concat=n=3:v=1:a=1[v][a]",
    "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source,
  ]);
  const asset = await motion("upload-media", {
    name: "口播重说验收.mp4", dataBase64: (await fs.readFile(source)).toString("base64"),
  });
  const title = "口播重说验收";
  const clipId = "recorded-take";
  const captions = [
    { id: "first", start: .5, end: 1.75, text: "这期作品的下载量已经破千。" },
    { id: "last", start: 2.25, end: 3.5, text: "这期作品的下载量已经破万。",
      words: [{ start: 2.25, end: 3, text: "这期作品的下载量已经" }, { start: 3, end: 3.5, text: "破万" }] },
    { id: "unrelated", start: 4.5, end: 5.5, text: "下次我们继续核对导出尺寸。" },
  ];
  const { project } = await motion("projects", { title, timeline: {
    title, width: 1280, height: 720, fps: 24, durationSec: 6,
    subtitleTrack: captions,
    mediaTrack: [{ id: clipId, start: 0, end: 6, src: asset.url, type: "video" }],
    audioTracks: [{ id: "linked-take", start: 0, end: 6, src: asset.url, linkedMediaId: clipId, role: "voice" }],
    motionTrack: [{ id: "keyword", start: 4.5, end: 5.5, component: "HighlightQuote", props: { quote: "下一步" } }],
  } });
  const baseline = await motion("timeline");
  const result = await evaluateInstalledWorkbench({ base, log }, async ({ title, clipId, projectId, tag, wrong, corrected }) => {
    const until = async (probe, message) => {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const found = await probe();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(message + " · " + [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent).join(" · "));
    };
    const button = (selector, text) => [...document.querySelectorAll(selector)]
      .find((node) => !node.disabled && node.textContent.trim() === text);
    const read = () => fetch("/__motion/timeline", { cache: "no-store" }).then((response) => response.json());
    const home = () => document.querySelector(".motion-project-home");
    if (!home()) (await until(() => document.querySelector('[aria-label="返回项目列表"]'), "缺少项目列表")).click();
    (await until(() => document.querySelector(`button.motion-home-recent[title="${CSS.escape(title)}"]:not(:disabled)`),
      "缺少口播工程")).click();
    (await until(() => document.querySelector(`[data-ai-target="clip-${clipId}"]`), "没有口播片段")).click();
    (await until(() => button(".motion-inspector [role=tab]", "属性"), "缺少属性")).click();
    (await until(() => button(".motion-inspector button", "找停顿和口误"), "缺少片段快捷入口")).click();
    const composer = await until(() => document.querySelector('[aria-label="导演指令"]'), "缺少导演输入");
    if (composer.value !== "查找选中片段内的停顿和口误") throw new Error("快捷指令没有限定片段");
    const send = () => until(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "不能发送导演指令");
    (await send()).click();
    const review = await until(() => [...document.querySelectorAll(".director-mep-card")].find((node) =>
      node.querySelector("summary")?.textContent.trim() === "停顿和口误"), "没有口误报告");
    if (!review.textContent.includes(wrong) || !review.textContent.includes(corrected)) throw new Error("报告缺少前后措辞");
    if ((await read()).tag !== tag) throw new Error("分析修改了工程");
    (await until(() => button(".director-mep-card button", `保留最后一遍「${corrected}」`), "缺少保留句定位")).click();
    await until(() => Number(document.querySelector('[aria-label="播放进度"]')?.value) === 2.25, "末次口播未定位");
    (await until(() => review.querySelector('input[aria-label="选择重说 1"]:not(:disabled)'), "缺少可剪候选")).click();
    if (composer.value !== "剪掉第 1 处口播候选") throw new Error("选择没有写入导演指令");
    (await send()).click();
    const saved = await until(async () => {
      const current = await read();
      return current.timeline.durationSec === 4.75 && current;
    }, "选择没有直接保存");
    const output = await window.autoStudioDesktop.renderProjectMp4({ projectId, timelineTag: saved.tag },
      { resolution: "720p", fps: 24, burnInSubtitles: true });
    (await until(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "没有撤销入口")).click();
    await until(async () => (await read()).tag === tag, "撤销未恢复原时间线");
    return { output, timeline: saved.timeline };
  }, { title, clipId, projectId: project.id, tag: baseline.tag, wrong: captions[0].text, corrected: captions[1].text });

  const { output, timeline } = result;
  assert(output?.ok && output.quality?.decodable && output.quality.hasAudio, JSON.stringify(output));
  assert.equal(timeline.mediaTrack[0].end, .5);
  assert.equal(timeline.mediaTrack[1].sourceStart, 1.75);
  assert.deepEqual(timeline.subtitleTrack.map(({ id, start, end }) => [id, start, end]),
    [["last", 1, 2.25], ["unrelated", 3.25, 4.25]]);
  assert.equal(timeline.subtitleTrack[0].words[1].start, 1.75);
  assert.equal(timeline.motionTrack[0].start, 3.25);
  assert.deepEqual(timeline.audioTracks.map(({ linkedMediaId }) => linkedMediaId), timeline.mediaTrack.map(({ id }) => id));
  assert.equal(output.frames, 114);
  const rgb = (at) => [...execFileSync(ffmpeg, ["-v", "error", "-ss", String(at), "-i", output.outputPath,
    "-vf", "crop=2:2:0:0", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]).subarray(0, 3)];
  assert(rgb(.25)[0] > 220 && rgb(1.5)[2] > 220 && rgb(3.5)[1] > 90);
  const audio = execFileSync(ffmpeg, ["-v", "error", "-ss", "1.4", "-i", output.outputPath,
    "-t", "0.25", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"]);
  let crossings = 0;
  for (let byte = 4; byte < audio.length; byte += 4) {
    if (audio.readFloatLE(byte - 4) < 0 && audio.readFloatLE(byte) >= 0) crossings++;
  }
  assert(Math.abs(crossings * 4 - 880) < 25, `Retained audio frequency: ${crossings * 4}`);

  let speechRequests = 0;
  const fixture = http.createServer(async (req, res) => {
    if (req.url !== "/v1/audio/transcriptions") return res.writeHead(404).end();
    for await (const _ of req) { /* Consume the uploaded WAV. */ }
    speechRequests++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ language: "zh", segments: captions.map(({ start, end, text }) => ({ start, end, text })) }));
  });
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  const settings = (await call("/bootstrap")).settings;
  try {
    const provider = {
      id: "retake-review-fixture", kind: "local", name: "口播识别测试服务", model: "explicit-asr-fixture",
      baseUrl: `http://127.0.0.1:${fixture.address().port}/v1`, enabled: true, concurrency: 1, timeoutMs: 10000,
    };
    await call("/settings", {
      ...settings, providers: [...settings.providers, provider], budgetLimit: null,
      assignments: { ...settings.assignments, transcribe: provider.id },
      dataScope: { ...settings.dataScope, providerPermissions: {
        ...settings.dataScope.providerPermissions, [provider.id]: { audio: true, text: false, frames: false, video: false },
      } },
    });
    const empty = await motion("timeline", { timeline: { ...baseline.timeline, subtitleTrack: [] } });
    const report = await motion("director-chat", { prompt: "查找选中片段内的停顿和口误", scope: "clip", targetClipId: clipId });
    assert(report.ok && report.noOp, report.summary);
    assert.equal(report.pauseReview.batch.ops[0].cuts[0].retake.text, captions[0].text);
    assert.equal(report.pauseReview.batch.ops[0].cuts[0].retake.cueId, undefined);
    assert.equal(speechRequests, 1);
    assert.equal((await motion("timeline")).tag, empty.tag);
  } finally {
    await call("/settings", settings);
    await new Promise((resolve) => fixture.close(resolve));
    await motion("projects/switch", { id: originalId });
  }
  assert.equal((await motion("timeline")).tag, original.tag);
  return { selectedRetakes: 1, keptLast: true, wordTiming: true, undo: true, outputFrames: output.frames, speechRequests };
}

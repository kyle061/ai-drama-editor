import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyFirstDeliveryPackage({ base, log, directory, ffmpeg, ffprobe, call, fetchMotion }, motion) {
  const source = execFileSync(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "color=c=navy:s=180x320:r=30:d=3.5",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:d=3.5",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
  ]);
  const settings = (await call("/bootstrap")).settings;
  const initial = await motion("timeline");
  const { activeProjectId: initialId } = await motion("projects");
  let calls = 0;
  const asr = http.createServer(async (request, response) => {
    if (request.url !== "/v1/audio/transcriptions") return response.writeHead(404).end();
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (!Buffer.concat(chunks).includes(Buffer.from("RIFF"))) return response.writeHead(400).end();
    calls++;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ language: "zh", segments: [
      { start: 0.25, end: 1.15, text: "从这里开始。" },
      { start: 1.30, end: 2.4, text: "作品的下载量破万了。" },
    ], words: [
      { start: .25, end: .43, word: "从" }, { start: .45, end: .67, word: "这里" }, { start: .68, end: 1.15, word: "开始。"},
      { start: 1.3, end: 1.5, word: "作品的" }, { start: 1.55, end: 1.85, word: "下载量" },
      { start: 1.90, end: 2.08, word: "破" }, { start: 2.08, end: 2.26, word: "万" }, { start: 2.28, end: 2.4, word: "了。" },
    ] }));
  });
  await new Promise((resolve) => asr.listen(0, "127.0.0.1", resolve));
  try {
    const provider = { id: "first-delivery-fixture", name: "首条成片识别验证", kind: "local", model: "explicit-asr-fixture",
      enabled: true, timeoutMs: 10000, concurrency: 1, baseUrl: `http://127.0.0.1:${asr.address().port}/v1` };
    await call("/settings", {
      ...settings, providers: [...settings.providers, provider], budgetLimit: null,
      assignments: { ...settings.assignments, transcribe: provider.id },
      dataScope: { ...settings.dataScope, providerPermissions: {
        ...settings.dataScope.providerPermissions, [provider.id]: { audio: true, text: false, frames: false, video: false },
      } },
    });
    const result = await evaluateInstalledWorkbench({ base, log }, async ({ bytes, initialTitle }) => {
      const until = async (probe, error, timeout = 15000) => {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
          const found = await probe();
          if (found) return found;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(error + " · " + [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent).join(" · "));
      };
      const button = (root, name) => [...(root?.querySelectorAll("button:not(:disabled)") ?? [])].find((item) => item.textContent.trim() === name);
      const click = async (find, error, timeout) => (await until(find, error, timeout)).click();
      const read = (route) => fetch("/__motion/" + route, { cache: "no-store" }).then((response) => response.json());
      const setInput = (input, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const back = () => click(() => document.querySelector('[aria-label="返回项目列表"]'), "缺少项目首页入口");
      await back();
      await click(() => document.querySelector('button[aria-label^="预览模板 口播爆款"]'), "首页缺少口播模板");
      const template = await until(() => document.querySelector('dialog[open][aria-label="从模板新建"]'), "模板规格卡没有打开");
      if (!template.textContent.includes("1080 × 1920")) throw new Error("口播模板缺少竖屏规格");
      const title = "首条口播交付";
      setInput(template.querySelector("input[required]"), title);
      await click(() => button(template, "创建工程"), "模板无法创建独立工程");
      await until(() => document.querySelector('input[aria-label="工程名称"]')?.value === title, "未进入口播工程");
      const original = await read("timeline");
      const { activeProjectId: projectId } = await read("projects");
      if (original.timeline.mediaTrack.length !== 0) throw new Error("模板带有示例视频");
      const library = await until(() => document.querySelector(".media-library-panel"), "素材库没有打开");
      const name = "工作台验收口播.mp4";
      const data = Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([data], name, { type: "video/mp4" }));
      library.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
      await until(() => library.textContent.includes(name), "素材拖入后未登记");
      await click(() => button(document.querySelector(".motion-inspector"), "AI 助手"), "没有打开导演助手");
      const prompt = await until(() => document.querySelector('input[aria-label="导演指令"]'), "没有导演输入框");
      setInput(prompt, `用素材里的「${name}」按这套模板做成我的视频`);
      await click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "无法发送成片指令");
      await click(() => button(document.querySelector(".director-chat-log"), "播放成片"), "缺少可播放的实际成片", 50000);
      const player = await until(() => document.querySelector('dialog[open][aria-label="播放成片"] video'), "播放器没有打开");
      await until(() => player.readyState >= 2 && player.currentTime > 0.15, "成片未播放");
      player.pause();
      player.currentTime = 1.8;
      await until(() => !player.seeking && Math.abs(player.currentTime - 1.8) < 0.02 && player.readyState >= 2, "成片无法定位播放");
      const file = document.querySelector(".director-chat-log .director-mep-card strong")?.textContent;
      const delivery = { playback: player.currentSrc, seconds: player.duration, width: player.videoWidth, height: player.videoHeight };
      await click(() => player.closest("dialog")?.querySelector('button[aria-label="关闭弹窗"]'), "无法返回剪辑台");
      if (document.querySelector('dialog[aria-label="播放成片"] video')) throw new Error("成片仍在后台播放");
      const saved = await read("timeline");
      const playhead = await until(() => document.querySelector('input[aria-label="播放进度"]'), "缺少监看进度");
      const stamp = () => document.querySelector("[data-motion-milestone-stamp]");
      setInput(playhead, "2.25");
      await until(() => stamp() && getComputedStyle(stamp()).opacity === "0", "计数期间提前盖章");
      setInput(playhead, "3.05");
      await until(() => stamp()?.textContent === "破万" && getComputedStyle(stamp()).opacity === "1" &&
        stamp().parentElement.textContent.includes("10,000+"), "计数完成后没有盖章");
      await click(() => document.querySelector('button[aria-label="撤销"]:not(:disabled)'), "成片编辑不能撤销");
      await until(async () => (await read("timeline")).tag === original.tag, "一次撤销未恢复空模板");
      await back();
      await click(() => document.querySelector(`button.motion-home-recent[title="${CSS.escape(initialTitle)}"]:not(:disabled)`), "缺少初始工程");
      return { projectId, file, delivery, timeline: saved.timeline };
    }, { bytes: source.toString("base64"), initialTitle: initial.timeline.title });

    assert.equal(calls, 1);
    assert.deepEqual(result.timeline.subtitleTrack.map(({ text }) => text), ["从这里开始。", "作品的下载量破万了。"]);
    assert.equal(result.timeline.motionTrack.find(({ component }) => component === "DataCounter").wordAnchor.phrase, "破万");
    assert.equal(result.timeline.audioTracks.find(({ role }) => role === "voice").linkedMediaId, result.timeline.mediaTrack[0].id);
    assert.deepEqual([result.delivery.width, result.delivery.height], [1080, 1920]);
    assert(result.delivery.seconds > 3.4 && result.delivery.seconds < 3.7);
    const localPath = path.join(directory, "userData", "workspace", "motion-workspace", "projects", result.projectId, "exports", result.file);
    const disk = await fs.readFile(localPath);
    const snippet = await fetchMotion(result.delivery.playback, { headers: { Connection: "close", Range: "bytes=0-511" } });
    assert.equal(snippet.status, 206);
    assert.deepEqual(Buffer.from(await snippet.arrayBuffer()), disk.subarray(0, 512));
    const received = await fetchMotion(result.delivery.playback, { headers: { Connection: "close" } });
    assert.equal(received.status, 200);
    const sha = (input) => createHash("sha256").update(input).digest("hex");
    assert.equal(sha(Buffer.from(await received.arrayBuffer())), sha(disk));
    const fromAnotherOrigin = await fetchMotion(result.delivery.playback, {
      headers: { Connection: "close", Origin: "https://outside.invalid" },
    });
    assert(!fromAnotherOrigin.ok);
    await fromAnotherOrigin.arrayBuffer();
    const streams = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_streams", "-of", "json", localPath])).streams;
    assert.equal(streams.find((stream) => stream.codec_type === "video")?.codec_name, "h264");
    assert.equal(streams.find((stream) => stream.codec_type === "audio")?.codec_name, "aac");
    const redPixels = (seconds) => {
      const pixels = execFileSync(ffmpeg, ["-v", "error", "-ss", seconds, "-i", localPath, "-frames:v", "1",
        "-vf", "scale=432:-1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]);
      let red = 0;
      for (let i = 0; i < pixels.length; i += 3) {
        if (pixels[i] > 120 && pixels[i] > 1.45 * pixels[i + 1] && pixels[i] > 1.4 * pixels[i + 2]) red++;
      }
      return red;
    };
    assert(redPixels("2.25") < 5 && redPixels("3.05") > 20, "Milestone stamp did not land in the exported MP4");
    await call("/settings", settings);
    if ((await motion("projects")).activeProjectId !== initialId) await motion("projects/switch", { id: initialId });
    return { speechRequests: calls, savedAndExported: true, renderedPlayback: true, seek: true, originalMp4Bytes: true,
      milestoneStamp: true, undo: true };
  } finally {
    await new Promise((resolve) => asr.close(resolve));
  }
}

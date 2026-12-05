import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyTechIntroPackage({ base, log, ffmpeg, ffprobe, originalTitle, originalTag }, motion) {
  const source = execFileSync(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180:r=24:d=0.125",
    "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=24:d=1.875",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "frag_keyframe+empty_moov",
    "-f", "mp4", "pipe:1",
  ]);
  const asset = await motion("upload-media", { name: "片头验收原片.mp4", dataBase64: source.toString("base64") });
  const title = "轨道观察";
  const { project } = await motion("projects", { title, timeline: {
    title, width: 1280, height: 720, fps: 24, durationSec: 1.5,
    mediaTrack: [{ id: "scene", type: "video", src: asset.url, start: 0, end: 1.5, sourceStart: 0.25 }],
    audioTracks: [{ id: "voice", role: "voice", linkedMediaId: "scene", src: asset.url, start: 0, end: 1.5, sourceStart: 0.25 }],
    subtitleTrack: [{ id: "line", start: 0.25, end: 1.25, text: "观察到了什么",
      words: [{ text: "观察", start: 0.25, end: 0.75 }] }],
  } });
  const original = await motion("timeline");
  const result = await evaluateInstalledWorkbench({ base, log }, async ({ title, id, tag, originalTitle, originalTag }) => {
    const until = async (probe, message) => {
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const found = await probe();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(message + " · " + [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent).join(" · "));
    };
    const read = async () => (await fetch("/__motion/timeline", { cache: "no-store" })).json();
    const libraryButton = (name) => [...document.querySelectorAll(".motion-library button:not(:disabled)")]
      .find((node) => node.textContent.trim() === name);
    const open = async (name) => {
      (await until(() => document.querySelector('[aria-label="返回项目列表"]'), "无法打开项目列表")).click();
      (await until(() => document.querySelector(`button.motion-home-recent[title="${CSS.escape(name)}"]:not(:disabled)`),
        "找不到 " + name)).click();
      await until(() => document.querySelector('[aria-label="工程名称"]')?.value === name, "工程未切换");
    };
    const setInput = (input, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await open(title);
    (await until(() => libraryButton("动效"), "动效入口不可用")).click();
    (await until(() => libraryButton("插入片头"), "缺少片头按钮")).click();
    const inserted = await until(async () => {
      const saved = await read();
      return saved.timeline.motionTrack[0]?.component === "TitleHook" && saved;
    }, "片头未保存");
    const playhead = await until(() => document.querySelector('input[aria-label="播放进度"]'), "缺少播放进度");
    const dot = () => document.querySelector(".motion-stage-frame .motion-intro-orb i");
    setInput(playhead, 0.75);
    const firstPosition = await until(() => dot()?.style.left, "点阵未显示");
    setInput(playhead, 1.25);
    await until(() => dot()?.style.left && dot().style.left !== firstPosition, "监看中的点阵没有转动");
    if (document.querySelector('.motion-stage-frame [data-motion-text="title"]')?.textContent !== title) {
      throw new Error("片头标题与工程不符");
    }

    (await until(() => [...document.querySelectorAll('.motion-inspector [role="tab"]')]
      .find((node) => node.textContent.trim() === "属性"), "缺少属性标签")).click();
    const color = await until(() => [...document.querySelectorAll(".motion-inspector label")]
      .find((label) => label.textContent.trim() === "光点颜色")?.querySelector("input"), "缺少片头配色");
    setInput(color, "#f472b6");
    const recolored = await until(async () => {
      const saved = await read();
      return saved.timeline.motionTrack[0]?.props.accentColor === "#f472b6" && saved;
    }, "配色未保存");
    await until(() => document.querySelector(".motion-stage-frame .motion-intro-lines")?.style.color === "rgb(244, 114, 182)",
      "片头配色未同步到监看");

    const target = { projectId: id, timelineTag: recolored.tag };
    const rendered = await window.autoStudioDesktop.renderProjectMp4(target, { resolution: "720p", fps: 24 });
    const repeated = await window.autoStudioDesktop.renderProjectMp4(target, { resolution: "720p", fps: 24 });
    const undo = () => until(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "缺少撤销入口");
    (await undo()).click();
    await until(async () => (await read()).tag === inserted.tag, "撤销配色未恢复");
    (await undo()).click();
    await until(async () => (await read()).tag === tag, "撤销片头未恢复原声画");
    await open(originalTitle);
    await until(async () => (await read()).tag === originalTag, "原工程版本变化");
    return { rendered, repeated, timeline: inserted.timeline };
  }, { title, id: project.id, tag: original.tag, originalTitle, originalTag });

  const { timeline, rendered, repeated } = result;
  assert.deepEqual([timeline.motionTrack[0].start, timeline.motionTrack[0].end, timeline.durationSec], [0, 3, 4.5]);
  for (const track of ["mediaTrack", "audioTracks"]) {
    assert.deepEqual([timeline[track][0].start, timeline[track][0].end, timeline[track][0].sourceStart], [3, 4.5, 0.25]);
  }
  assert.deepEqual(timeline.subtitleTrack[0].words[0], { text: "观察", start: 3.25, end: 3.75 });
  assert(rendered?.ok && rendered.quality?.decodable && rendered.quality.hasAudio, JSON.stringify(rendered));
  assert(repeated?.ok && repeated.quality?.decodable && repeated.frameWork?.reused >= 72, JSON.stringify(repeated));
  const probe = JSON.parse(execFileSync(ffprobe, [
    "-v", "error", "-show_streams", "-of", "json", rendered.outputPath,
  ], { encoding: "utf8" }));
  const video = probe.streams.find(({ codec_type }) => codec_type === "video");
  assert.deepEqual([video.codec_name, video.width, video.height, video.r_frame_rate, Number(video.nb_frames)],
    ["h264", 1280, 720, "24/1", 108]);
  assert.equal(probe.streams.find(({ codec_type }) => codec_type === "audio").codec_name, "aac");

  const rgb = (frame, crop = "", file = rendered.outputPath) => execFileSync(ffmpeg, [
    "-v", "error", "-i", file, "-vf", `select=eq(n\\,${frame})${crop}`,
    "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
  ], { maxBuffer: 4 * 1024 * 1024 });
  let pink = 0;
  const picture = rgb(23);
  for (let i = 0; i < picture.length; i += 3) {
    if (picture[i] > 110 && picture[i] - picture[i + 1] > 35 && picture[i + 2] > 75) pink++;
  }
  assert(pink > 250, "Visible dot color was not rendered");
  const corner = ",crop=2:2:0:0";
  for (const { outputPath } of [rendered, repeated]) {
    const lastIntro = rgb(71, corner, outputPath);
    const firstSource = rgb(72, corner, outputPath);
    assert(lastIntro[2] < 90, `Last intro frame: ${[...lastIntro.subarray(0, 3)]}`);
    assert(firstSource[2] > 180 && firstSource[0] < 50,
      `First source frame must be blue at the source in-point: ${[...firstSource.subarray(0, 3)]}`);
  }
  const rms = (time) => {
    const audio = execFileSync(ffmpeg, ["-v", "error", "-ss", String(time), "-i", rendered.outputPath,
      "-t", "0.2", "-vn", "-ac", "1", "-f", "f32le", "pipe:1"]);
    let sum = 0;
    for (let i = 0; i < audio.length; i += 4) sum += audio.readFloatLE(i) ** 2;
    return Math.sqrt(sum / (audio.length / 4));
  };
  assert(rms(2.5) < 0.003 && rms(3.2) > 0.04, "The original sound did not start after the intro");
  return { frames: 108, firstSourceFrame: 72, repeatedIntroFrames: repeated.frameWork.reused, previewAnimated: true, customColorEncoded: true, linkedAudio: true, undo: true };
}

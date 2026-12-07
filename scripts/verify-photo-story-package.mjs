import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

const photos = [
  ["red", [255, 0, 0]],
  ["blue", [0, 0, 255]],
  ["lime", [0, 255, 0]],
  ["yellow", [255, 255, 0]],
  ["magenta", [255, 0, 255]],
];
const cutFrames = [0, 44, 92, 140, 188];

export async function verifyPhotoStoryPackage({ base, log, ffmpeg, ffprobe }, motion) {
  const { activeProjectId: sourceId } = await motion("projects");
  const source = await motion("timeline");
  const pictures = photos.map(([color], index) => ({
    name: `画廊验收-${index + 1}.png`,
    bytes: execFileSync(ffmpeg, [
      "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=${index % 2 ? "180x320" : "320x180"}`,
      "-vf", "drawbox=x=6:y=6:w=24:h=24:color=white:t=fill",
      "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "pipe:1",
    ]).toString("base64"),
  }));
  const music = {
    name: "画廊验收-节拍.wav",
    bytes: execFileSync(ffmpeg, [
      "-v", "error", "-f", "lavfi", "-i",
      "aevalsrc=if(gte(t\\,0.35)*lt(mod(t-0.35\\,0.5)\\,0.045)\\,0.64*sin(2*PI*1700*t)\\,0):s=16000:d=10.01",
      "-c:a", "pcm_s16le", "-f", "wav", "pipe:1",
    ]).toString("base64"),
  };
  const { project } = await motion("projects", {
    title: "画廊验收的初始工程",
    timeline: { title: "画廊验收的初始工程", width: 1920, height: 1080, fps: 24, durationSec: 4 },
  });
  const parent = await motion("timeline");

  const fixture = await evaluateInstalledWorkbench({ base, log }, async ({ pictures, music, title, sourceTitle }) => {
    const until = async (check, message) => {
      for (let attempt = 0; attempt < 150; attempt++) {
        const found = await check();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const feedback = [...document.querySelectorAll('[role="alert"]')].map((entry) => entry.textContent);
      throw new Error([message, ...feedback].join(" · "));
    };
    const click = async (check, message) => (await until(check, message)).click();
    const back = () => click(() => document.querySelector('[aria-label="返回项目列表"]'), "没有返回项目列表入口");
    const open = async (projectTitle) => {
      await back();
      await click(() => document.querySelector(`button.motion-home-recent[title="${CSS.escape(projectTitle)}"]:not(:disabled)`),
        "最近项目没有显示 " + projectTitle);
      await until(() => document.querySelector('[aria-label="工程名称"]')?.value === projectTitle, "工程没有打开");
    };
    const upload = (field, files, mime) => {
      const transfer = new DataTransfer();
      for (const file of files) {
        transfer.items.add(new File([Uint8Array.from(atob(file.bytes), (char) => char.charCodeAt(0))], file.name, { type: mime }));
      }
      field.files = transfer.files;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const input = (field, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const button = (root, label) => [...(root?.querySelectorAll("button") ?? [])].find((item) => item.textContent.trim() === label && !item.disabled);
    const read = async (route) => (await fetch("/__motion/" + route, { cache: "no-store" })).json();
    await open(title);
    await back();
    await click(() => document.querySelector('button[aria-label^="预览模板 旅拍照片卡点"]:not(:disabled)'), "首页没有五图模板");
    const template = await until(() => document.querySelector('dialog[open][aria-label="从模板新建"]'), "五图模板无法预览");
    await click(() => button(template, "用五张照片制作"), "首页模板没有五图制作入口");
    const dialog = await until(() => document.querySelector('dialog[open][aria-label="五图卡点"]'), "照片表单没有打开");
    const field = (label) => [...dialog.querySelectorAll("label")].find((item) => item.textContent.trim() === label).querySelector("input");
    upload(dialog.querySelector('[aria-label="导入照片"]'), pictures, "image/png");
    await until(() => [...dialog.querySelectorAll('select[aria-label$="张照片"]')].filter((item) => item.value).length === 5,
      "连续导入五张照片失败");
    upload(dialog.querySelector('[aria-label="导入配乐"]'), [music], "audio/wav");
    await until(() => dialog.querySelector('[aria-label="背景音乐"]')?.selectedOptions[0]?.textContent === music.name, "没有选中实测节拍配乐");
    input(field("片头标题"), "山里的光");
    input(field("片尾文字（可选）"), "穿过山谷");
    const aspect = dialog.querySelector('[aria-label="成片画幅"]');
    aspect.value = "16:9";
    aspect.dispatchEvent(new Event("change", { bubbles: true }));
    await click(() => button(dialog, "生成卡点工程"), "无法生成五图卡点工程");
    await until(() => !dialog.isConnected && document.querySelector('[aria-label="工程名称"]')?.value === "山里的光", "五图卡点没有打开新工程");
    const { tag, timeline } = await read("timeline");
    const { activeProjectId } = await read("projects");

    const playhead = document.querySelector('[aria-label="播放进度"]');
    const gallery = () => document.querySelector(".motion-stage-frame [data-photo-gallery]");
    for (const [index, photo] of timeline.mediaTrack.entries()) {
      input(playhead, (photo.start + photo.end) / 2);
      await until(() => {
        const panel = gallery()?.querySelector('img[data-clipforge-media]');
        return panel?.alt === pictures[index].name && panel.naturalWidth > 0;
      }, "监看没有显示第 " + (index + 1) + " 张照片");
      for (const side of [-1, 1]) {
        const adjacent = timeline.mediaTrack[index + side];
        if (!adjacent) continue;
        await until(() => {
          const panel = gallery()?.querySelector(`[data-photo-gallery-side="${side}"] img`);
          return panel?.getAttribute("src") === adjacent.src && panel.naturalWidth > 0;
        }, "画廊侧墙使用了错误的邻近照片");
      }
    }
    await until(() => document.querySelector(".motion-stage-frame")?.textContent.includes("穿过山谷"), "第五镜没有显示片尾");
    await open(sourceTitle);
    return { tag, timeline, projectId: activeProjectId };
  }, { pictures, music, title: parent.timeline.title, sourceTitle: source.timeline.title });

  assert.notEqual(fixture.projectId, project.id);
  assert.deepEqual(fixture.timeline.mediaTrack.map((clip) => clip.label), pictures.map((picture) => picture.name));
  assert(fixture.timeline.mediaTrack.every((clip) => clip.photoMotion === "gallery"));
  assert.deepEqual(fixture.timeline.mediaTrack.map((clip) => Math.round(clip.start * 24)), cutFrames);
  assert.deepEqual([fixture.timeline.fps, fixture.timeline.durationSec, fixture.timeline.beatGrid.bpm], [24, 10, 120]);
  const ending = fixture.timeline.motionTrack.at(-1);
  assert.deepEqual([ending.start, ending.end, ending.props.holdUntilEnd], [188 / 24, 10, true]);
  const savedParent = await motion("exports/timeline?projectId=" + encodeURIComponent(project.id));
  assert.equal(savedParent.tag, parent.tag);

  await motion("projects/switch", { id: fixture.projectId });
  const outputs = [];
  for (const [aspect, width, height] of [["16:9", 1280, 720], ["9:16", 720, 1280]]) {
    const result = await evaluateInstalledWorkbench({ base, log }, ({ target, aspect }) =>
      window.autoStudioDesktop.renderProjectMp4(target, { aspect, resolution: "720p" }),
    { target: { projectId: fixture.projectId, timelineTag: fixture.tag }, aspect });
    assert(result?.ok && result.quality?.decodable, JSON.stringify(result));
    const probe = JSON.parse(execFileSync(ffprobe, [
      "-v", "error", "-show_streams", "-of", "json", result.outputPath,
    ], { encoding: "utf8" }));
    const video = probe.streams.find((stream) => stream.codec_type === "video");
    const audio = probe.streams.find((stream) => stream.codec_type === "audio");
    assert.deepEqual([video.codec_name, video.width, video.height, Number(video.nb_frames), audio.codec_name],
      ["h264", width, height, 240, "aac"]);
    const edge = 24;
    const bytesPerFrame = edge * edge * 3;
    const sampleY = Math.round(height * (aspect === "16:9" ? 0.34 : 0.42));
    const pixels = execFileSync(ffmpeg, [
      "-v", "error", "-i", result.outputPath, "-vf", `crop=${edge}:${edge}:${width / 2 - edge / 2}:${sampleY}`,
      "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ], { maxBuffer: 2 * 1024 * 1024 });
    assert.equal(pixels.length / bytesPerFrame, 240);
    for (const [index, start] of cutFrames.entries()) {
      const end = cutFrames[index + 1] ?? 240;
      const rgb = photos[index][1];
      for (const frame of [start, end - 1]) {
        const offset = frame * bytesPerFrame;
        let matches = 0;
        for (let pixel = offset; pixel < offset + bytesPerFrame; pixel += 3) {
          if (rgb.every((channel, i) => Math.abs(pixels[pixel + i] - channel) < 62)) matches++;
        }
        assert(matches >= edge * edge / 2, `${aspect} frame ${frame} did not show photo ${index + 1} (${matches} pixels)`);
      }
    }
    const endingPixels = execFileSync(ffmpeg, [
      "-v", "error", "-i", result.outputPath, "-vf", `select=eq(n\\,239),crop=iw/2:ih/4:iw/4:ih*3/8`,
      "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ]);
    let whiteText = 0;
    for (let i = 0; i < endingPixels.length; i += 3) {
      if (endingPixels[i] > 170 && endingPixels[i + 1] > 170 && endingPixels[i + 2] > 170) whiteText++;
    }
    assert(whiteText > 60, `${aspect} ending text was not visible on the last frame (${whiteText} pixels)`);
    outputs.push({ width, height, frames: 240, endingTextOnLastFrame: true });
  }
  await motion("projects/switch", { id: sourceId });
  assert.equal((await motion("projects")).activeProjectId, sourceId);
  assert.equal((await motion("timeline")).tag, source.tag);
  return { cutFrames, finalText: "穿过山谷", outputs };
}

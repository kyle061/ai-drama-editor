import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyBeatCutsPackage({ base, log, ffmpeg }, motion) {
  const original = await motion("timeline");
  const { activeProjectId } = await motion("projects");
  const upload = async (name, args) => motion("upload-media", {
    name, dataBase64: execFileSync(ffmpeg, ["-v", "error", ...args, "pipe:1"]).toString("base64"),
  });
  const red = await upload("卡点-红.mp4", [
    "-f", "lavfi", "-i", "color=c=red:s=320x180:d=4:r=24",
    "-f", "lavfi", "-i", "sine=frequency=370:duration=4",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-movflags", "frag_keyframe+empty_moov", "-f", "mp4",
  ]);
  const blue = await upload("卡点-蓝.mp4", [
    "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=4:r=24",
    "-f", "lavfi", "-i", "sine=frequency=740:duration=4",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-movflags", "frag_keyframe+empty_moov", "-f", "mp4",
  ]);
  const percussion = (name, phase, frequency) => upload(name, [
    "-f", "lavfi", "-i",
    `aevalsrc=if(gte(t\\,${phase})*lt(mod(t-${phase}\\,0.5)\\,0.045)\\,0.64*sin(2*PI*${frequency}*t)\\,0):s=16000:d=4.5`,
    "-c:a", "pcm_s16le", "-f", "wav",
  ]);
  const first = await percussion("配乐 A.wav", 0.5, 950);
  const second = await percussion("配乐 B.wav", 0.35, 1700);
  const title = "双配乐卡点验收";
  const mediaTrack = [
    { id: "beat-red", type: "video", src: red.url, start: 0, end: 2.15, sourceStart: 0 },
    { id: "beat-blue", type: "video", src: blue.url, start: 2.15, end: 4, sourceStart: 0.4 },
  ];
  const { project } = await motion("projects", { title, timeline: {
    title, durationSec: 4, width: 1280, height: 720, fps: 24, audioDucking: false,
    mediaTrack,
    subtitleTrack: [{ id: "beat-phrase", start: 1.3, end: 1.6, text: "保留对白" }],
    audioTracks: [
      ...mediaTrack.map(({ id, src, start, end, sourceStart }) => ({
        id: id + "-voice", src, role: "voice", linkedMediaId: id, start, end, sourceStart, volume: 0.7,
      })),
      { id: "beat-music-a", label: "配乐 A", src: first.url, role: "bgm", start: .25, end: 3.75, sourceStart: .3, volume: .12 },
      { id: "beat-music-b", label: "配乐 B", src: second.url, role: "bgm", start: .25, end: 3.75, sourceStart: .3, volume: .18 },
    ],
  } });
  const before = await motion("timeline");
  const defaultPlan = await motion("director-chat", { scope: "whole", prompt: "按音乐节拍切画面" });
  assert.equal(defaultPlan.beatGrid.audioId, "beat-music-a");
  assert.equal(Math.round(defaultPlan.batch.ops[0].cuts[0].atSec * 24), 47);

  const result = await evaluateInstalledWorkbench({ base, log }, async ({ title, sourceTitle, projectId, beforeTag }) => {
    const until = async (check, message) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = await check();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const errors = [...document.querySelectorAll('[role="alert"]')].map((item) => item.textContent);
      throw new Error([message, ...errors].join(" · "));
    };
    const byName = (root, name) => [...(root?.querySelectorAll("button") ?? [])]
      .find((button) => button.textContent.trim() === name && !button.disabled);
    const click = async (check, message) => (await until(check, message)).click();
    const read = async () => (await fetch("/__motion/timeline", { cache: "no-store" })).json();
    const open = async (name) => {
      await click(() => document.querySelector('[aria-label="返回项目列表"]'), "没有返回项目列表入口");
      await click(() => document.querySelector(`button.motion-home-recent[title="${CSS.escape(name)}"]:not(:disabled)`), "最近项目没有列出 " + name);
      await until(() => document.querySelector('[aria-label="工程名称"]')?.value === name, "未打开指定工程");
    };
    const selectMusic = () => click(() => document.querySelector('[aria-label="选中音频 配乐 B"]'), "找不到第二条配乐");
    const send = () => click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "导演指令无法发送");
    const inspector = () => document.querySelector(".motion-inspector");
    const applied = (message) => until(async () => {
      const saved = await read();
      return saved.timeline.beatGrid?.audioId === "beat-music-b" &&
        Math.round(saved.timeline.mediaTrack[0].end * 24) === 55 && saved;
    }, message);
    await open(title);
    await selectMusic();
    await click(() => byName(inspector(), "按节拍切画面"), "配乐属性缺少卡点");
    await send();
    const directed = await applied("导演没有按第二条配乐保存切点");
    await until(() => document.querySelector(".director-panel")?.textContent.includes("配乐 B」的实测节拍对齐"), "导演回执没有说明使用的配乐");
    await click(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "卡点无法撤销");
    await until(async () => (await read()).tag === beforeTag, "撤销没有恢复原始切点");
    await selectMusic();
    await click(() => byName(document, "节拍卡点"), "时间线缺少节拍卡点");
    const toolbar = await applied("时间线卡点没有按第二条配乐保存");
    if (toolbar.tag !== directed.tag) throw new Error("配乐属性和时间线卡点保存了不同结果");
    const marker = () => document.querySelector('.pro-ruler span[title^="音乐节拍"]')?.title;
    const secondMusicMarker = await until(marker, "时间线没有显示实测节拍");
    const exported = await window.autoStudioDesktop.renderProjectMp4({ projectId, timelineTag: toolbar.tag }, { resolution: "720p" });
    const lockResponse = await fetch("/__motion/timeline", {
      method: "POST",
      headers: { "Content-Type": "application/json", "If-Match": toolbar.tag },
      body: JSON.stringify({
        reason: "准备只读节拍验收",
        timeline: { ...toolbar.timeline, lockedTracks: { ...toolbar.timeline.lockedTracks, media: true } },
      }),
    });
    if (!lockResponse.ok) throw new Error("无法保存只读节拍验收工程：" + await lockResponse.text());
    const locked = await lockResponse.json();
    await until(() => document.querySelector('[title="解锁视频素材轨"]'), "工作台没有读到已保存的轨道锁定");
    await click(() => document.querySelector('[aria-label="选中音频 配乐 A"]'), "找不到第一条配乐");
    await click(() => byName(inspector(), "按节拍切画面"), "配乐属性缺少节拍检测");
    await send();
    await until(() => document.querySelector(".director-panel")?.textContent.includes("已检测配乐「配乐 A」的节拍"),
      "锁定的工程没有返回只读节拍");
    await until(() => marker() && marker() !== secondMusicMarker, "只读检测没有更新节拍标记");
    if ((await read()).tag !== locked.tag) throw new Error("只读节拍检测改写了工程");
    await open(sourceTitle);
    return { timeline: toolbar.timeline, exported };
  }, { title, sourceTitle: original.timeline.title, projectId: project.id, beforeTag: before.tag });

  const { timeline, exported } = result;
  assert.equal(timeline.mediaTrack[1].start, 55 / 24);
  assert.deepEqual(timeline.subtitleTrack, before.timeline.subtitleTrack);
  assert.deepEqual(timeline.audioTracks.slice(2), before.timeline.audioTracks.slice(2));
  assert.equal(timeline.audioTracks[0].end, 55 / 24);
  assert.equal(timeline.audioTracks[1].sourceStart, timeline.mediaTrack[1].sourceStart);
  assert(exported.ok && exported.quality?.decodable && exported.quality.hasAudio && exported.frames === 96, JSON.stringify(exported));
  const pixel = (frame) => [...execFileSync(ffmpeg, [
    "-v", "error", "-i", exported.outputPath, "-vf", `select=eq(n\\,${frame}),crop=2:2:640:360`,
    "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
  ]).subarray(0, 3)];
  const redPixel = pixel(54);
  const bluePixel = pixel(55);
  assert(redPixel[0] > 200 && redPixel[2] < 30 && bluePixel[2] > 200 && bluePixel[0] < 30);
  const verifyVoice = (at, expected, other) => {
    const pcm = execFileSync(ffmpeg, [
      "-v", "error", "-ss", String(at), "-i", exported.outputPath, "-t", "0.1",
      "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1",
    ]);
    const amplitude = (frequency) => {
      let real = 0;
      let imaginary = 0;
      for (let i = 0; i < pcm.length / 2; i++) {
        const signal = pcm.readInt16LE(i * 2);
        const phase = 2 * Math.PI * frequency * i / 16000;
        real += signal * Math.cos(phase);
        imaginary += signal * Math.sin(phase);
      }
      return Math.hypot(real, imaginary);
    };
    const measured = amplitude(expected);
    assert(measured > 100000 && measured > 5 * amplitude(other), `Incorrect original audio near ${at} seconds`);
  };
  verifyVoice(2.17, 370, 740);
  verifyVoice(2.31, 740, 370);
  assert.equal((await motion("projects")).activeProjectId, activeProjectId);
  assert.equal((await motion("timeline")).tag, original.tag);
  return { defaultCutFrame: 47, selectedCutFrame: 55, linkedAudio: true, readOnlyGrid: true };
}

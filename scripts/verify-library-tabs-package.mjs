import assert from "node:assert/strict";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyLibraryTabsPackage(context, source) {
  const result = await evaluateInstalledWorkbench(context, async (source) => {
    const audioRequests = [];
    const until = async (check, description) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const value = await check();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const feedback = [...document.querySelectorAll('[role="alert"], .director-panel [role="status"]')]
        .map((item) => item.textContent);
      throw new Error([description, ...feedback, ...audioRequests].join(" · "));
    };
    const current = async () => (await fetch("/__motion/timeline", { cache: "no-store" })).json();
    const click = async (find, description) => (await until(find, description)).click();
    const home = () => document.querySelector(".motion-project-home");
    const button = (root, name) => [...(root?.querySelectorAll("button") ?? [])]
      .find((item) => item.textContent.trim() === name && !item.disabled);
    const pane = () => document.querySelector(".motion-library");
    const tabs = () => pane()?.querySelector('[role="tablist"][aria-label="素材分类"]');
    const tab = (name) => click(() => button(tabs(), name), `找不到${name}入口`);
    const back = () => click(() => document.querySelector('[aria-label="返回项目列表"]'), "找不到项目列表");
    const input = (element, text) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(element, text);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const drop = async (draggable, lane, at) => {
      const ruler = await until(() => [...document.querySelectorAll(".pro-ruler > span")].find((item) =>
        /^00:0[125]$/.test(item.textContent.trim()) && parseFloat(item.style.left) > 0), "没有找到时间刻度");
      const perSec = parseFloat(ruler.style.left) / Number(ruler.textContent.trim().split(":")[1]);
      const x = (await until(lane, "找不到拖放轨道")).getBoundingClientRect().left + perSec * at;
      const dataTransfer = new DataTransfer();
      draggable.dispatchEvent(new DragEvent("dragstart", { dataTransfer, bubbles: true, cancelable: true }));
      if (!dataTransfer.types.length) throw new Error("素材未提供拖放数据");
      await until(lane, "找不到拖放轨道").then((target) => {
        target.dispatchEvent(new DragEvent("dragover", { clientX: x, dataTransfer, bubbles: true, cancelable: true }));
        target.dispatchEvent(new DragEvent("drop", { clientX: x, dataTransfer, bubbles: true, cancelable: true }));
      });
      draggable.dispatchEvent(new DragEvent("dragend", { dataTransfer, bubbles: true }));
    };
    await back();
    await click(() => button(home(), "新建空白工程"), "无法创建素材验收工程");
    await until(tabs, "找不到素材分类");
    const names = [...tabs().querySelectorAll('[role="tab"]')].map((item) => item.textContent.trim());
    const tools = [...pane().querySelectorAll('[role="tablist"][aria-label="剪辑工具"] [role="tab"]')]
      .map((item) => item.textContent.trim());
    const newProject = (await (await fetch("/__motion/projects", { cache: "no-store" })).json()).activeProjectId;
    if (newProject === source.id) throw new Error("素材操作没有使用独立工程");
    await click(() => pane()?.querySelector('[aria-label="列表"]'), "缺少素材列表");
    const search = await until(() => pane()?.querySelector('[aria-label="搜索素材库"]'), "找不到素材搜索");
    input(search, "首页视频");
    const media = await until(() => {
      const cards = [...pane().querySelectorAll(".media-asset-card")];
      return cards.length === 1 && cards[0].textContent.includes("首页视频.mp4") && cards[0];
    }, "列表没有按素材名筛选");
    if (!media.textContent.includes("未使用") || !/\b\d+(?:\.\d+)?s\b/.test(media.textContent)) {
      throw new Error("列表没有显示素材状态或时长");
    }
    await drop(media, () => document.querySelector('[data-ai-target="timeline-media-lane"]'), 0.5);
    const first = await until(async () => {
      const saved = await current();
      return saved.timeline.mediaTrack.length === 1 && saved;
    }, "筛选后的素材没有拖入时间线");
    const [video] = first.timeline.mediaTrack;
    const [voice] = first.timeline.audioTracks;
    if (Math.abs(video.start - 0.5) > 0.04 || voice?.linkedMediaId !== video.id) throw new Error("视频入轨时间或关联原声错误");
    await until(() => media.textContent.includes("已使用"), "入轨后素材状态没有更新");
    const inspector = () => document.querySelector(".motion-inspector");
    await click(() => document.querySelector(`[data-ai-target="clip-${CSS.escape(video.id)}"]`), "视频片段不可选择");
    await click(() => button(inspector(), "属性"), "找不到视频属性");
    await click(() => button(inspector(), "生成字幕"), "无字幕片段缺少生成入口");
    const captionDialog = await until(() => document.querySelector('dialog[open][aria-label="AI 字幕生成"]'), "片段字幕窗口没有打开");
    if (captionDialog.querySelector('[aria-label="选择转写素材"]')?.value !== `media:${video.id}`) {
      throw new Error("字幕生成未预选所选视频");
    }
    captionDialog.querySelector('[aria-label="关闭弹窗"]').click();
    if ((await current()).tag !== first.tag) throw new Error("打开字幕生成改写了工程");

    await click(() => button(inspector(), "加标题动画"), "视频属性缺少标题动画入口");
    const titlePrompt = await until(() => {
      const field = document.querySelector('[aria-label="导演指令"]');
      return field?.value === "给选中片段加标题动画" && field;
    }, "标题动画没有填入导演指令");
    input(titlePrompt, '给选中片段加标题动画「水面采样」');
    await click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "标题指令不可发送");
    const titleSaved = await until(async () => {
      const saved = await current();
      return saved.timeline.motionTrack.some(({ props }) => props.title === "水面采样") && saved;
    }, "标题动画未保存");
    const title = titleSaved.timeline.motionTrack.find(({ props }) => props.title === "水面采样");
    if (title.start !== video.start || title.end > video.end || !title.props.techLines) {
      throw new Error("标题动画没有按所选视频的边界保存");
    }
    await until(() => document.querySelector(".motion-stage-frame h1")?.textContent === "水面采样" &&
      document.querySelector(".motion-stage-frame .motion-intro-lines"), "监看未显示科技线条标题");
    await until(() => document.querySelector('[aria-label="导演指令"]')?.value === "", "工作台没有接收标题保存回执");
    const renderedTitle = await window.autoStudioDesktop.renderProjectMp4({ projectId: newProject, timelineTag: titleSaved.tag },
      { resolution: "720p", includeAudio: false });
    if (!renderedTitle.ok || !renderedTitle.quality?.decodable) throw new Error("标题工程的 MP4 无法完整解码");
    await click(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "标题动画不能撤销");
    await until(async () => (await current()).tag === first.tag, "撤销标题时没有恢复工程");
    await tab("音频");
    await until(() => pane().textContent.includes("推荐配乐"), "音频缺少配乐入口");

    const overlayLane = () => document.querySelector('.pro-lane[aria-label="画布图层时间线"]');
    await tab("文本");
    const text = await until(() => pane().querySelector('[aria-label="添加自由文字图层"]'), "找不到可拖动的文本");
    await drop(text, overlayLane, 1);
    await until(async () => (await current()).timeline.canvasOverlays?.length === 1, "没有添加文本图层");
    await tab("贴纸");
    const stickerSearch = await until(() => pane().querySelector('[aria-label="搜索贴纸"]'), "找不到贴纸搜索");
    const categories = () => pane().querySelector('[aria-label="贴纸分类"]');
    await click(() => button(categories(), "庆祝"), "找不到庆祝贴纸分类");
    input(stickerSearch, "爱心");
    await until(() => pane().querySelector('[aria-label="添加爱心"]') && !pane().querySelector('[aria-label="添加彩带"]'),
      "庆祝贴纸没有按关键词筛选");
    await click(() => button(categories(), "科技"), "找不到科技贴纸分类");
    input(stickerSearch, "");
    const sticker = await until(() => pane().querySelector('[aria-label="添加勾选贴纸"]'), "找不到可拖动的贴纸");
    await drop(sticker, overlayLane, 2);
    const placedOverlays = await until(async () => {
      const saved = await current();
      return saved.timeline.canvasOverlays?.length === 2 && saved;
    }, "没有添加贴纸");
    if (placedOverlays.timeline.canvasOverlays.some((item, index) =>
      item.type !== ["text", "sticker"][index] || Math.abs(item.start - (index + 1)) > 0.04)) {
      throw new Error("文本和贴纸没有按拖放位置入轨");
    }
    await until(() => document.querySelector(".motion-stage-frame")?.textContent.includes("✓"), "贴纸未在监看画面显示");
    await click(() => button(document.querySelector(".motion-inspector"), "属性"), "找不到图层属性入口");
    for (const [label, value] of [["入场动画", "slide-up"], ["退场动画", "fade"]]) {
      const select = await until(() => [...document.querySelectorAll('[aria-label="画布图层属性"] label')]
        .find((item) => item.firstChild?.textContent.trim() === label)?.querySelector("select"), `缺少${label}选择`);
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await until(async () => Object.values((await current()).timeline.canvasOverlays[1].animationPhases ?? {}).includes(value),
        `没有保存${label}`);
    }
    const overlays = await current();
    const { entrance, exit, loop } = overlays.timeline.canvasOverlays[1].animationPhases;
    if (entrance !== "slide-up" || exit !== "fade" || loop !== "breathe") throw new Error("图层动画阶段不能组合");
    await tab("音效");
    const effect = await until(() => [...pane().querySelectorAll(".sound-effect-card")]
      .find((item) => item.textContent.includes("清脆提示")), "找不到独立音效卡片");
    await drop(effect, () => document.querySelector('[data-ai-target="timeline-audio-lane"]'), 4);
    const withSound = await until(async () => {
      const saved = await current();
      return saved.timeline.audioTracks.some(({ role }) => role === "sfx") && saved;
    }, "没有把音效拖入音频轨");
    const sfx = withSound.timeline.audioTracks.find(({ role }) => role === "sfx");
    if (Math.abs(sfx.start - 4) > 0.04) throw new Error("音效位置不对");
    const audio = new Uint8Array(await (await fetch(sfx.src)).arrayBuffer());
    if (String.fromCharCode(...audio.slice(0, 4)) !== "RIFF") throw new Error("音效素材无法读取");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true }));
    await until(async () => (await current()).tag === overlays.tag, "撤回音效时没有保留文本和贴纸");

    await tab("音频");
    await click(() => button(pane(), "自动裁剪并应用"), "找不到配乐应用按钮");
    const music = await until(async () => (await current()).timeline.audioTracks.find(({ role }) => role === "bgm"),
      "配乐没有加入时间线");
    const realFetch = window.fetch;
    let releaseSave;
    const saveAcknowledged = new Promise((resolve) => { releaseSave = resolve; });
    let releaseDirector;
    const directorAcknowledged = new Promise((resolve) => { releaseDirector = resolve; });
    let ducked;
    let balance;
    window.fetch = async (url, options) => {
      const response = await realFetch(url, options);
      if (url === "/__motion/timeline" && options?.method === "POST" && JSON.parse(options.body).timeline.audioDucking === false) {
        audioRequests.push(`timeline POST ${response.status}`);
        await saveAcknowledged;
      }
      if (url === "/__motion/director-chat") {
        const input = JSON.parse(options.body);
        const result = await response.clone().json();
        audioRequests.push(`director-chat ${response.status} (${input.scope}, audioDucking=${input.timeline.audioDucking}): ${result.summary ?? result.error ?? ""}`);
      }
      if (url === "/__motion/mep/apply") {
        const result = await response.clone().json();
        audioRequests.push(`mep/apply ${response.status}: ${result.preview?.error ?? result.error ?? ""}`);
        await directorAcknowledged;
      }
      return response;
    };
    try {
      await click(() => pane().querySelector('.motion-bgm-ducking input:checked'), "找不到自动避让开关");
      await until(async () => (await current()).timeline.audioDucking === false, "关闭避让没有保存");
      await click(() => document.querySelector(`[data-ai-target="clip-${CSS.escape(music.id)}"] button.clip-label`), "配乐片段不可选择");
      await click(() => button(document.querySelector(".motion-inspector"), "避让人声"), "配乐属性缺少避让入口");
      await until(() => document.querySelector('[aria-label="导演指令"]')?.value === "降低对白期间的配乐",
        "配乐属性没有填写导演指令");
      await click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "配乐避让指令不可发送");
      await until(() => document.querySelector('.director-panel [role="status"]')?.textContent.includes("正在校验并保存改动"),
        "导演没有开始保存避让改动");
      releaseSave();
      ducked = await until(async () => {
        const saved = await current();
        return saved.timeline.audioDucking === true && saved;
      }, "发送后人声避让没有直接保存");
      const menu = document.querySelector(".motion-project-menu");
      menu.querySelector("summary").click();
      await click(() => button(menu, "统一响度"), "更多菜单缺少统一响度");
      balance = await until(() => document.querySelector('dialog[open][aria-label="统一响度"]'), "统一响度窗口未打开");
      await until(() => balance.querySelector('[role="status"]')?.textContent.includes("等待导演改动保存"), "统一响度没有等待导演保存");
    } finally {
      releaseSave();
      releaseDirector();
      window.fetch = realFetch;
    }
    await until(() => balance.querySelector('[role="status"]')?.textContent.includes("已测量当前音轨"), "窗口没有自动测量音轨");
    if ((await current()).tag !== ducked.tag) throw new Error("测量响度改写了工程");
    balance.querySelector('[aria-label="关闭弹窗"]').click();
    await click(() => button(inspector(), "属性"), "找不到配乐属性");
    await click(() => button(inspector(), "按节拍切画面"), "配乐缺少卡点入口");
    await until(() => document.querySelector('[aria-label="导演指令"]')?.value === "按音乐节拍切画面",
      "配乐属性没有填写卡点指令");
    if ((await current()).tag !== ducked.tag) throw new Error("预填卡点指令改写了工程");

    await tab("贴纸");
    await click(() => document.querySelector('[aria-label="锁定画布图层轨"]'), "找不到画布锁定");
    await until(() => pane().querySelector('[aria-label="添加勾选贴纸"]')?.disabled, "锁轨后仍可添加贴纸");
    await until(async () => (await current()).timeline.lockedTracks?.overlay === true, "锁定没有保存");
    await back();
    await click(() => home()?.querySelector(`button.motion-home-recent[title="${CSS.escape(source.title)}"]:not(:disabled)`),
      "找不到原工程");
    await until(async () => (await current()).tag === source.tag && !home(), "原工程没有保留");
    return { names, tools, mediaUsed: true, placedText: true, placedSticker: true, cueAudio: true,
      captionsFromClip: true, titleFromClip: true, beatPrefill: true, duckingFromClip: true, loudnessFromMenu: true,
      stickerSearch: true, overlayPhases: true, undo: true, lock: true };
  }, source);
  assert.deepEqual(result, { names: ["素材", "音频", "音效", "贴纸", "文本"], tools: ["模板", "动效", "字幕"],
    mediaUsed: true, placedText: true, placedSticker: true, cueAudio: true,
    captionsFromClip: true, titleFromClip: true, beatPrefill: true, duckingFromClip: true,
    loudnessFromMenu: true, stickerSearch: true, overlayPhases: true, undo: true, lock: true });
  return result;
}

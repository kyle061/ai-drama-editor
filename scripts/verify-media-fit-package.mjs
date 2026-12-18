import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyMediaFitPackage(context, motion, source) {
  const photo = execFileSync(context.ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "color=red:size=320x180",
    "-vf", "drawbox=x=0:y=0:w=80:h=180:color=blue:t=fill", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1",
  ]);
  const asset = await motion("upload-media", { name: "Canvas fit.png", dataBase64: photo.toString("base64") });
  const blue = execFileSync(context.ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "color=blue:size=320x180", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1",
  ]);
  const replacement = await motion("upload-media", { name: "Canvas replacement.png", dataBase64: blue.toString("base64") });
  const title = "Installed canvas fit fixture";
  const created = await motion("projects", { title, timeline: {
    title, width: 360, height: 640, fps: 15, durationSec: 2, aspectFitMode: "contain",
    mediaTrack: [0, 1].map((start) => ({ id: `shot-${start}`, type: "image", src: asset.url, start, end: start + 1 })),
  } });

  const preview = await evaluateInstalledWorkbench(context, async ({ title, source, projectId, replacement }) => {
    const until = async (check, description) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const value = await check();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      throw new Error(description);
    };
    const click = async (selector) => (await until(() => document.querySelector(selector), selector)).click();
    const read = () => fetch("/__motion/timeline", { cache: "no-store" }).then((response) => response.json());
    const field = () => document.querySelector('[aria-label="画布填充"]');
    const stageFit = () => document.querySelector(".motion-stage-frame img[data-clipforge-media]")?.style.objectFit;
    const open = async (title) => {
      await click('[aria-label="返回项目列表"]');
      await click(`button.motion-home-recent[title="${CSS.escape(title)}"]:not(:disabled)`);
      await until(() => document.querySelector('[aria-label="工程名称"]')?.value === title, `无法打开 ${title}`);
    };
    const selectShot = async (index) => {
      await click(`[data-ai-target="clip-shot-${index}"]`);
      const properties = [...document.querySelectorAll('.motion-inspector [role="tab"]')]
        .find((tab) => tab.textContent.trim() === "属性");
      properties.click();
      return until(field, "选中片段的填充属性没有显示");
    };

    await open(title);
    const mediaTab = await until(() => [...document.querySelectorAll('[role="tablist"][aria-label="素材分类"] [role="tab"]')]
      .find((item) => item.textContent.trim() === "素材"), "找不到素材分类");
    mediaTab.click();
    await click('[aria-label="刷新素材状态"]');
    await selectShot(0);
    await click(".motion-project-menu summary");
    const fill = await until(() => [...document.querySelectorAll('.motion-project-menu[open] button:not(:disabled)')]
      .find((item) => item.textContent.trim() === "画面铺满画布"), "更多菜单缺少铺满入口");
    fill.click();
    const saved = await until(async () => {
      const state = await read();
      const { aspectFitMode, mediaTrack } = state.timeline;
      return aspectFitMode === "contain" && mediaTrack[0]?.aspectFitMode === "cover" &&
        !mediaTrack[1]?.aspectFitMode && state;
    }, "铺满画布没有只保存到所选片段");
    await until(() => field()?.value === "cover", "菜单铺满没有同步片段属性");
    await until(() => stageFit() === "cover", "第一镜没有铺满预览");
    await selectShot(1);
    await until(() => field()?.value === "" && stageFit() === "contain", "相邻镜头没有继承工程填充");
    await click('[aria-label="撤销"]:not(:disabled)');
    await until(async () => !(await read()).timeline.mediaTrack[0].aspectFitMode, "撤销没有恢复第一镜的默认填充");
    await click('[aria-label="重做"]:not(:disabled)');
    await until(async () => (await read()).tag === saved.tag, "重做没有恢复片段填充");

    await open(source);
    await open(title);
    await selectShot(0);
    await until(() => field()?.value === "cover", "重打开工程没有读回片段填充");
    await click('[title="锁定视频素材轨"]');
    await until(() => field()?.disabled, "锁定画面轨后仍可修改填充");
    await until(async () => (await read()).timeline.lockedTracks?.media, "锁定没有落盘");
    await click('[title="解锁视频素材轨"]');
    const reopened = await until(async () => {
      const state = await read();
      return !state.timeline.lockedTracks?.media && state.timeline.mediaTrack[0].aspectFitMode === "cover" && state;
    }, "解锁后没有保留片段填充");

    const exportButton = [...document.querySelectorAll(".titlebar button")].find((button) => button.textContent.trim() === "导出");
    exportButton.click();
    const dialog = await until(() => document.querySelector('dialog[open][aria-label="导出与检查"]'), "导出窗口没有打开");
    const exportFit = dialog.querySelector('[aria-label="导出画幅填充"]');
    const exportMedia = () => dialog.querySelector(".motion-export-preview img[data-clipforge-media]");
    if (exportFit.value !== "" || exportMedia()?.style.objectFit !== "cover") throw new Error("导出默认没有沿用所选片段的填充");
    const designer = dialog.querySelector(".motion-cover-designer");
    designer.open = true;
    const coverPixel = async () => {
      const button = await until(() => [...designer.querySelectorAll("button")].find((item) =>
        !item.disabled && item.textContent.trim() === "预览当前帧封面"), "找不到当前帧封面入口");
      button.click();
      const image = await until(() => {
        const current = designer.querySelector('img[alt="封面预览"]');
        return current?.naturalWidth && current;
      }, "没有生成当前帧封面");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      context.drawImage(image, image.naturalWidth / 2, image.naturalHeight / 20, 1, 1, 0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    };
    const coverEdge = await coverPixel();
    exportFit.value = "contain";
    exportFit.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => exportMedia()?.style.objectFit === "contain", "统一填充没有更新导出预览");
    const overrideCoverEdge = await coverPixel();
    dialog.querySelector('[aria-label="关闭弹窗"]').click();
    if ((await read()).tag !== reopened.tag) throw new Error("导出设置改写了工程");

    const desktop = window.autoStudioDesktop;
    const target = { projectId, timelineTag: reopened.tag };
    const original = await desktop.renderProjectMp4(target, { resolution: "original", includeAudio: false });
    const override = await desktop.renderProjectMp4(target, { resolution: "original", includeAudio: false, fit: "contain" });

    await selectShot(1);
    const slot = await until(() => document.querySelector('[aria-label="照片素材"]')?.closest("label"), "缺少照片素材替换入口");
    const thumbnail = await until(() => slot.querySelector("img")?.complete && slot.querySelector("img"), "缺少当前照片预览");
    const card = await until(() => [...document.querySelectorAll(".media-asset-card")]
      .find((item) => item.textContent.includes("Canvas replacement.png")), "替换照片未出现在素材库");
    const dataTransfer = new DataTransfer();
    card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
    if (!dataTransfer.types.length) throw new Error("替换照片未提供拖放数据");
    thumbnail.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
    thumbnail.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    card.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
    const replaced = await until(async () => {
      const saved = await read();
      return saved.timeline.mediaTrack[1].src === replacement && saved;
    }, "拖入照片没有保存替换");
    if (JSON.stringify(replaced.timeline.mediaTrack[0]) !== JSON.stringify(reopened.timeline.mediaTrack[0]) ||
        replaced.timeline.mediaTrack[1].start !== 1 || replaced.timeline.mediaTrack[1].end !== 2) {
      throw new Error("换图改变了剪辑节奏或相邻镜头");
    }
    await until(() => document.querySelector(".motion-stage-frame img[data-clipforge-media]")?.getAttribute("src") === replacement,
      "换图没有刷新监看画面");
    await click('[aria-label="撤销"]:not(:disabled)');
    await until(async () => (await read()).tag === reopened.tag, "换图撤销没有恢复原照片");

    for (const index of [0, 1]) {
      await selectShot(index);
      const motion = await until(() => document.querySelector('[aria-label="照片动效"]:not(:disabled)'), "没有照片动效属性");
      motion.value = "gallery";
      motion.dispatchEvent(new Event("change", { bubbles: true }));
      await until(async () => (await read()).timeline.mediaTrack[index].photoMotion === "gallery", "照片动效没有保存");
    }
    const gallery = () => document.querySelector(".motion-stage-frame [data-photo-gallery]");
    await until(() => gallery()?.querySelector('[data-photo-gallery-side="-1"] img'), "监看缺少相邻照片");
    const photoTransform = () => gallery()?.querySelector("img[data-clipforge-media]")?.parentElement.style.transform;
    const atStart = photoTransform();
    const playhead = document.querySelector('[aria-label="播放进度"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(playhead, "1.6");
    playhead.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => photoTransform() && photoTransform() !== atStart, "画廊没有随播放位置移动");
    const galleryTag = (await read()).tag;
    const galleryExport = await desktop.renderProjectMp4({ projectId, timelineTag: galleryTag },
      { resolution: "original", includeAudio: false });
    await click('[aria-label="撤销"]:not(:disabled)');
    await until(async () => !(await read()).timeline.mediaTrack[1].photoMotion, "撤销没有恢复静态照片");
    await until(() => !gallery(), "撤销后监看仍显示画廊");
    await open(source);
    return { original, override, galleryExport, coverEdge, overrideCoverEdge, undoRedo: true, reopened: true, locked: true, replacedPhoto: true };
  }, { title, source, projectId: created.project.id, replacement: replacement.url });

  const pixel = (file, at) => Array.from(execFileSync(context.ffmpeg, [
    "-v", "error", "-ss", String(at), "-i", file, "-frames:v", "1",
    "-vf", "crop=2:2:180:32", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
  ]).subarray(0, 3));
  const bar = (rgb) => rgb.length === 3 && rgb.every((channel) => channel < 16);
  assert(preview.original.ok && preview.original.quality?.decodable, JSON.stringify(preview.original));
  assert(preview.override.ok && preview.override.quality?.decodable, JSON.stringify(preview.override));
  assert(preview.galleryExport.ok && preview.galleryExport.quality?.decodable, JSON.stringify(preview.galleryExport));
  const edges = [.4, 1.4].map((at) => pixel(preview.original.outputPath, at));
  assert(edges[0][0] > 200 && bar(edges[1]), JSON.stringify(edges));
  const overriddenEdges = [.4, 1.4].map((at) => pixel(preview.override.outputPath, at));
  assert(overriddenEdges.every(bar), JSON.stringify(overriddenEdges));
  assert(preview.coverEdge[0] > 200 && bar(preview.overrideCoverEdge), JSON.stringify([preview.coverEdge, preview.overrideCoverEdge]));
  const galleryEdge = pixel(preview.galleryExport.outputPath, .4);
  assert(galleryEdge[0] < 100, JSON.stringify(galleryEdge));
  return {
    preview: "cover → contain", undoRedo: preview.undoRedo, reopened: preview.reopened, locked: preview.locked,
    replacedPhoto: preview.replacedPhoto, galleryEdge,
    edges, overriddenEdges, coverEdges: [preview.coverEdge, preview.overrideCoverEdge],
  };
}

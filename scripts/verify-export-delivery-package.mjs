import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyExportDeliveryPackage({ base, log, directory, ffmpeg, ffprobe, token }, target) {
  const context = { base, log };
  const packageResult = await evaluateInstalledWorkbench(context, async ({ timelineTag }) => {
    const until = async (check, reason) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = check();
        if (result) return result;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(reason);
    };
    const byName = (root, label) => [...(root?.querySelectorAll("button") ?? [])]
      .find((button) => button.textContent.trim() === label && !button.disabled);
    const open = await until(() => byName(document.querySelector(".titlebar"), "导出"), "找不到导出入口");
    open.click();
    const dialog = await until(() => document.querySelector('dialog[open][aria-label="导出与检查"]'), "导出窗口没有打开");
    const format = dialog.querySelector('[aria-label="导出格式"]');
    const formats = [...format.options].map((option) => option.value);
    format.value = "project";
    format.dispatchEvent(new Event("change", { bubbles: true }));
    const exportButton = await until(() => byName(dialog, "导出带素材工程包"), "无法在导出窗口选择工程包");
    if (byName(dialog, "导入工程包")) throw new Error("导出窗口出现了导入操作");
    let download;
    const click = HTMLAnchorElement.prototype.click;
    try {
      HTMLAnchorElement.prototype.click = function () {
        if (new URL(this.href).pathname.startsWith("/__motion/project-packages/download/")) {
          download = this.href;
        } else {
          click.call(this);
        }
      };
      exportButton.click();
      const url = await until(() => download, "工程包生成失败");
      const response = await fetch(url);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!response.ok || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("下载的工程包不是有效的 ZIP 文件");
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
    format.value = "mp4";
    format.dispatchEvent(new Event("change", { bubbles: true }));
    const folderAction = Boolean(await until(() => byName(dialog, "选择文件夹并导出 MP4"), "缺少文件夹导出动作"));
    const select = (label, value) => {
      const field = dialog.querySelector(`[aria-label="${label}"]`);
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    };
    select("导出画幅", "4:5");
    select("导出帧率", "30");
    const playhead = dialog.querySelector('[aria-label="导出预览位置"]');
    const previewAt = playhead.value;
    const designer = dialog.querySelector(".motion-cover-designer");
    designer.open = true;
    const coverBlobs = new Map();
    const createUrl = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      const url = createUrl.call(this, blob);
      if (blob.type === "image/png") coverBlobs.set(url, blob);
      return url;
    };
    const generate = async (label) => {
      (await until(() => byName(designer, `设计${label}`), "找不到独立封面设计入口")).click();
      return until(() => {
        const img = designer.querySelector(`img[alt="${label}封面预览"]`);
        return img?.naturalWidth ? img : undefined;
      }, `未生成${label}封面`);
    };
    let coversRetained = false;
    const output = [];
    try {
      const landscape = await generate("横版");
      const landscapeSrc = landscape.src;
      const portrait = await generate("竖版");
      const portraitSrc = portrait.src;
      if (dialog.querySelector('[aria-label="导出画幅"]').value !== "4:5" ||
          dialog.querySelector('[aria-label="导出帧率"]').value !== "30" || playhead.value !== previewAt) {
        throw new Error("生成封面改变了成片导出设置或预览位置");
      }
      select("导出画幅", "1:1");
      coversRetained = landscape.isConnected && portrait.isConnected && landscape.src === landscapeSrc && portrait.src === portraitSrc;
      for (const [label, image] of [["横版", landscape], ["竖版", portrait]]) {
        const link = [...designer.querySelectorAll("a")].find((entry) => entry.textContent.trim() === `下载${label} PNG`);
        const blob = coverBlobs.get(link?.href);
        if (!blob) throw new Error("未找到封面下载文件");
        const data = new Uint8Array(await blob.arrayBuffer());
        if (data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4e || data[3] !== 0x47) throw new Error("封面不是可下载的 PNG");
        const canvas = document.createElement("canvas");
        canvas.width = 12;
        canvas.height = 12;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0, 12, 12);
        const pixels = context.getImageData(0, 0, 12, 6).data;
        if (!pixels.some((channel, index) => index % 4 === 0 &&
            Math.max(channel, pixels[index + 1], pixels[index + 2]) - Math.min(channel, pixels[index + 1], pixels[index + 2]) > 65)) {
          throw new Error("封面未包含实际视频画面");
        }
        output.push([image.naturalWidth, image.naturalHeight]);
      }
    } finally {
      URL.createObjectURL = createUrl;
    }
    dialog.querySelector('[aria-label="关闭弹窗"]').click();
    const current = await (await fetch("/__motion/timeline", { cache: "no-store" })).json();
    return { formats, packageDownloaded: true, folderAction, covers: output, coversRetained, projectPreserved: current.tag === timelineTag };
  }, target);
  assert.deepEqual(packageResult, { formats: ["mp4", "wav", "gif", "project"], packageDownloaded: true,
    folderAction: true, covers: [[1280, 720], [720, 1280]], coversRetained: true, projectPreserved: true });

  const exportFolder = await fs.mkdtemp(path.join(directory, "所选导出目录-"));
  const outputPath = path.join(exportFolder, "项目回看.gif");
  const renderGif = (filePath, cancel = false) => evaluateInstalledWorkbench(context, async ({ filePath, target, cancel }) => {
    const desktop = window.autoStudioDesktop;
    let sent = false;
    const stop = desktop.onRenderProgress(({ frame }) => {
      if (cancel && frame > 0 && !sent) {
        sent = true;
        void desktop.cancelRender();
      }
    });
    try {
      return await desktop.renderMp4({ target, outputPath: filePath, format: "gif", resolution: "720p", fps: 24 });
    } finally {
      stop();
    }
  }, { filePath, target, cancel });
  const rendering = renderGif(outputPath);
  const sentinel = "文件名在渲染开始后被另一程序使用";
  try {
    const deadline = Date.now() + 12000;
    while (!(await fs.readdir(exportFolder)).some((name) => name.startsWith(".jingxu-export-"))) {
      assert(Date.now() < deadline, "GIF did not render in a hidden staging directory");
      await delay(25);
    }
    await fs.writeFile(outputPath, sentinel, { flag: "wx" });
  } finally {
    await rendering;
  }
  const published = await rendering;
  assert(published.ok && path.basename(published.outputPath) === "项目回看 (2).gif", JSON.stringify(published));
  assert.equal(await fs.readFile(outputPath, "utf8"), sentinel);
  const streams = JSON.parse(execFileSync(ffprobe, [
    "-v", "error", "-show_streams", "-of", "json", published.outputPath,
  ], { encoding: "utf8" })).streams;
  assert.deepEqual(streams.map(({ codec_name }) => codec_name), ["gif"]);
  execFileSync(ffmpeg, ["-v", "error", "-i", published.outputPath, "-f", "null", "-"], { stdio: "pipe" });
  const canceled = await renderGif(path.join(exportFolder, "已取消.gif"), true);
  assert(canceled.canceled, JSON.stringify(canceled));
  assert.deepEqual((await fs.readdir(exportFolder)).sort(), ["项目回看 (2).gif", "项目回看.gif"].sort());
  const saved = await (await fetch(base + "/__motion/timeline", {
    cache: "no-store", headers: { Authorization: "Bearer " + token },
  })).json();
  assert.equal(saved.tag, target.timelineTag);
  return { ...packageResult, gifDecoded: true, concurrentFilePreserved: true, stagingCleaned: true };
}

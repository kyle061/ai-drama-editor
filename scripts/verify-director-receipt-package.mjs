import assert from "node:assert/strict";
import http from "node:http";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyDirectorReceiptPackage({ base, log, call, source }) {
  const oldCaption = "模板下载链接已经换了";
  const newCaption = "模板下载量已经破万了";
  const manualCaption = "模板下载量已经超过一万";
  let requests = 0;
  const overlayRequests = [];
  const supplier = http.createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { messages } = JSON.parse(Buffer.concat(chunks).toString());
      const { instruction, context, overlay } = JSON.parse(messages[1].content);
      if (overlay) {
        assert.equal(overlay.type, "text");
        assert(!context && !Object.hasOwn(overlay, "imageSrc"));
        overlayRequests.push(instruction);
        const patches = {
          "改写画面文字": { text: "让重点一眼可见" },
          "动画更利落": { animationSpeed: 2 },
          "换一种风格": { color: "#f5f7fa", bgColor: "#2563ebb8" },
        };
        assert(Object.hasOwn(patches, instruction));
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: {
          content: JSON.stringify({ patch: patches[instruction] }),
        } }] }));
        return;
      }
      assert(instruction.includes("2–5 秒") && instruction.includes(oldCaption) && instruction.includes(newCaption));
      assert(context.motionTrack.some((clip) => clip.id === "title" && clip.props.fontSize === 64));
      assert(context.subtitleTrack.some((cue) => cue.id === "correction" && cue.text === oldCaption));
      requests++;
      const response = {
        summary: "已校对字幕、替换数据动效并放大片头标题。",
        batch: {
          protocolVersion: "mep/1.0", baseRevision: context.revision, agentRole: "director",
          reason: "校对字幕和数字画面，并放大片头",
          ops: [
            { op: "patchSubtitle", id: "correction", text: newCaption },
            { op: "patchClip", id: "graphic", component: "DataCounter", props: {
              headline: "模板下载量", metrics: [{ label: "下载量", from: 0, to: 10000, unit: "+", groupDigits: true }],
            } },
            { op: "patchClip", id: "title", props: { fontSize: 92 } },
          ],
        },
      };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(response) } }],
        usage: { prompt_tokens: 16, completion_tokens: 24 },
      }));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: error.message } }));
    }
  });
  const settings = (await call("/bootstrap")).settings;
  await new Promise((resolve) => supplier.listen(0, "127.0.0.1", resolve));
  try {
    const provider = {
      ...settings.providers[0], id: "director-feedback-fixture", kind: "local",
      name: "本机改动回执测试", model: "director-feedback-model",
      baseUrl: `http://127.0.0.1:${supplier.address().port}/v1`, enabled: true,
    };
    await call("/settings", {
      ...settings, providers: [...settings.providers, provider],
      assignments: { ...settings.assignments, plan: provider.id }, budgetLimit: null,
      dataScope: {
        ...settings.dataScope, providerPermissions: {
          ...settings.dataScope.providerPermissions, [provider.id]: { text: true, audio: false, frames: false, video: false },
        },
      },
    });
    const result = await evaluateInstalledWorkbench({ base, log }, async ({ source, oldCaption, newCaption, manualCaption }) => {
      const until = async (check, error) => {
        for (let attempt = 0; attempt < 150; attempt++) {
          const value = await check();
          if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(error + " · " + [...document.querySelectorAll('[role="alert"]')].map((item) => item.textContent).join(" · "));
      };
      const read = async (route, body) => {
        const response = await fetch("/__motion/" + route, body === undefined ? { cache: "no-store" } : {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || route);
        return data;
      };
      const click = async (find, description) => (await until(find, description)).click();
      const byText = (root, name) => [...(root?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent.trim() === name && !button.disabled);
      const field = () => document.querySelector('input[aria-label="工程名称"]');
      const home = () => document.querySelector(".motion-project-home");
      const back = () => click(() => document.querySelector('[aria-label="返回项目列表"]'), "找不到项目列表");
      const compare = () => document.querySelector('dialog[open][aria-label="版本对照"]');
      const closeCompare = () => click(() => compare()?.querySelector('[aria-label="关闭弹窗"]'), "无法退出版本对照");
      const editable = "安装包 · 导演改动";
      await back();
      await click(() => byText(home(), "新建空白工程"), "无法创建验收工程");
      await until(() => field()?.value && !home(), "空白工程未打开");
      const active = (await read("projects")).activeProjectId;
      if (active === source.id) throw new Error("没有创建独立工程");
      await read("timeline", { timeline: {
        title: editable, width: 1280, height: 720, fps: 24, durationSec: 5.5,
        showBilingualCaptions: false,
        mediaTrack: [
          { id: "first", type: "video", src: source.url, start: 0, end: 3 },
          { id: "second", type: "video", src: source.url, start: 3, end: 5.5 },
        ],
        motionTrack: [
          { id: "title", component: "TitleHook", start: 0, end: 1.75, props: { title: "口播片头", fontSize: 64 } },
          { id: "graphic", component: "KeyPointCard", start: 2.2, end: 5, props: { title: "链接已更新" } },
        ],
        subtitleTrack: [{
          id: "correction", start: 2.2, end: 5, text: oldCaption, translation: "The link was changed.",
          words: [{ text: "链接", start: 2.8, end: 3.2 }],
        }],
        canvasOverlays: [
          { id: "overlay-title", type: "text", label: "测试图层", start: 0.4, end: 2.1, text: "原始图层", animation: "entrance" },
          { id: "overlay-neighbor", type: "sticker", start: 3, end: 4, text: "邻接图层" },
        ],
      } });
      const before = await read("timeline");
      await until(() => field()?.value === editable, "验收工程未加载到工作台");
      const input = await until(() => document.querySelector(".director-composer input"), "缺少导演输入框");
      const prompt = `2–5 秒的字幕把「${oldCaption}」改为「${newCaption}」，画面换成数字增长到一万的动效；0–1.75 秒的片头标题放大。`;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, prompt);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "无法发送剪辑指令");
      const card = await until(() => document.querySelector("[data-director-receipt]"), "导演改动没有保存");
      const changed = await read("timeline");
      const subtitle = changed.timeline.subtitleTrack[0];
      if (subtitle.text !== newCaption || subtitle.words?.length || !subtitle.translationStale ||
          changed.timeline.motionTrack[0].props.fontSize !== 92 ||
          changed.timeline.motionTrack[1].props.metrics?.[0].to !== 10000) {
        throw new Error("字幕、动效及字号没有在一批保存");
      }
      await click(() => card.querySelector('[aria-label="定位改动 1"]'), "无法定位字幕改动");
      await until(() => Math.abs(Number(document.querySelector('[aria-label="播放进度"]')?.value) - 2.2) < 0.05,
        "播放头没有定位到字幕时间");
      await click(() => card.querySelector('[aria-label="对比改动 2"]:not(:disabled)'), "无法从动效改动打开对照");
      const playhead = await until(() => compare()?.querySelector('[aria-label="对照播放位置"]'), "对照没有加载保存版本");
      if (Math.abs(Number(playhead.value) - 2.2) > 0.01) throw new Error("对照没有打开在该条改动时间");
      await until(() => {
        const dialog = compare();
        const left = dialog?.querySelector('[aria-label="保存的版本"]')?.textContent;
        const right = dialog?.querySelector('[aria-label="当前已保存版本"]')?.textContent;
        return left?.includes(oldCaption) && left.includes("链接已更新") && right?.includes(newCaption) && right.includes("模板下载量");
      }, "同一时刻的两版字幕和动效没有在窗口内对照");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(playhead, "4");
      playhead.dispatchEvent(new Event("input", { bubbles: true }));
      await until(() => compare()?.querySelector('[aria-label="当前已保存版本"]')?.textContent.includes("10,000+"), "数字动效未达到目标数值");
      await closeCompare();
      await click(() => card.querySelector('[aria-label="对比改动 3"]:not(:disabled)'), "无法从字号改动打开对照");
      await until(() => {
        const left = compare()?.querySelector('[aria-label="保存的版本"] h1');
        const right = compare()?.querySelector('[aria-label="当前已保存版本"] h1');
        return left && right && parseFloat(right.style.fontSize) > parseFloat(left.style.fontSize) * 1.25;
      }, "对照没有实际显示放大后的片头字号");
      await closeCompare();

      await click(() => card.querySelector('[aria-label="撤回改动 3"]:not(:disabled)'), "无法在对话中只撤回字号");
      const single = await until(async () => {
        const saved = await read("timeline");
        return saved.timeline.motionTrack[0].props.fontSize === 64 && saved;
      }, "字号没有单独撤回");
      if (single.timeline.subtitleTrack[0].text !== newCaption || single.timeline.motionTrack[1].props.metrics[0].to !== 10000) {
        throw new Error("撤回字号改了字幕或数字动效");
      }
      await until(() => card.querySelector('[aria-label="撤回改动 3"]')?.textContent.includes("已撤回"), "单项撤回状态未更新");
      await read("timeline", { timeline: { ...single.timeline, subtitleTrack: [{ ...single.timeline.subtitleTrack[0], text: manualCaption }] } });
      const manual = await read("timeline");
      await click(() => card.querySelector('[aria-label="定位改动 1"]'), "无法回到字幕段复核校对");
      await until(() => document.querySelector(".motion-stage-frame")?.textContent.includes(manualCaption), "工作台未读取后续字幕校对");
      await click(() => card.querySelector('[aria-label="撤回改动 1"]:not(:disabled)'), "找不到字幕撤回入口");
      await until(() => document.querySelector(".director-panel [role=alert]")?.textContent.includes("目标已有变化"),
        "撤回没有拒绝覆盖后续手动校对");
      if ((await read("timeline")).tag !== manual.tag) throw new Error("过期单项撤回改变了工程");
      await back();
      await click(() => byText(home(), "继续编辑"), "无法继续编辑已保存工程");
      await until(() => document.querySelector('[data-director-receipt] [aria-label="撤回改动 3"]')?.textContent.includes("已撤回"),
        "重新打开工程后没有读回单项撤回记录");
      await click(() => byText(document.querySelector("[data-director-receipt]"), "对比修改前"), "回执丢失修改前版本");
      await click(() => byText(compare(), "恢复此版本"), "无法恢复整版");
      await until(async () => !compare() && (await read("timeline")).tag === before.tag, "整版没有恢复到指令前状态");

      await click(() => byText(document.querySelector('.motion-library'), "文本"), "找不到文本工具");
      const layer = () => document.querySelector('[data-overlay-clip-id="overlay-title"]');
      const editText = () => document.querySelector('[aria-label="画布图层属性"] input[maxlength="160"]');
      const openText = async (step) => {
        const clip = await until(layer, "画布图层没有出现在时间线");
        clip.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        return until(() => editText() && document.activeElement === editText() && editText(),
          `双击后没有聚焦图层文字（${step}）`);
      };
      const text = await openText("恢复整版后");
      text.value = "手动改写图层";
      text.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      const edited = await until(async () => {
        const saved = await read("timeline");
        return saved.timeline.canvasOverlays[0].text === "手动改写图层" && saved;
      }, "Enter 没有保存图层文字");
      const draft = await openText("手动改字后");
      draft.value = "放弃草稿";
      draft.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      if (editText().value !== "手动改写图层" || (await read("timeline")).tag !== edited.tag) throw new Error("Escape 改写了已保存图层");
      await click(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "无法撤销双击改字");
      await until(async () => (await read("timeline")).tag === before.tag, "撤销后没有恢复图层原文");

      const sendOverlay = async (instruction, matches) => {
        await openText(instruction);
        await click(() => byText(document.querySelector('[aria-label="画布图层属性"]'), instruction), "找不到图层 AI 快捷指令");
        await until(() => document.querySelector('[aria-label="导演指令"]')?.value === instruction, "导演没有载入图层指令");
        await click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "无法发送图层指令");
        const saved = await until(async () => {
          const saved = await read("timeline");
          return matches(saved.timeline.canvasOverlays[0]) && saved;
        }, "发送后没有自动保存图层改动");
        await until(() => document.querySelector('[aria-label="导演指令"]')?.value === "",
          `工作台没有接收「${instruction}」的保存回执`);
        return saved;
      };
      await sendOverlay("改写画面文字", (overlay) => overlay.text === "让重点一眼可见");
      await sendOverlay("动画更利落", (overlay) => overlay.animationSpeed === 2);
      const appearance = await sendOverlay("换一种风格", (overlay) => overlay.bgColor === "#2563ebb8");
      const afterStyle = appearance.timeline.canvasOverlays[0];
      if (afterStyle.start !== 0.4 || afterStyle.end !== 2.1 || afterStyle.text !== "让重点一眼可见" || afterStyle.animationSpeed !== 2 ||
          JSON.stringify(appearance.timeline.canvasOverlays[1]) !== JSON.stringify(before.timeline.canvasOverlays[1])) {
        throw new Error("图层快捷指令改动了其它内容或片段时间");
      }
      const { receipts } = await read("mep/audit");
      const styleReceipt = receipts.find((receipt) => receipt.projectId === active && receipt.reason === "换一种风格");
      if (!styleReceipt) throw new Error("找不到已保存的配色回执");
      const realFetch = window.fetch;
      let releaseUndo;
      const undoResponse = new Promise((resolve) => { releaseUndo = resolve; });
      window.fetch = async (url, options) => {
        const response = await realFetch(url, options);
        if (url === "/__motion/mep/undo-single") await undoResponse;
        return response;
      };
      try {
        await click(() => document.querySelector(`[data-director-receipt="${CSS.escape(styleReceipt.id)}"] [aria-label="撤回改动 1"]:not(:disabled)`),
          "图层改动不能单独撤回");
        await until(async () => {
          const overlay = (await read("timeline")).timeline.canvasOverlays[0];
          return overlay.bgColor === before.timeline.canvasOverlays[0].bgColor && overlay.animationSpeed === 2;
        }, "撤回配色时没有保留动画改动");
        await back();
        await until(() => home()?.querySelector(`button.motion-home-recent[title="${CSS.escape(source.title)}"]:disabled`),
          "撤回回执返回前可切换工程");
      } finally {
        releaseUndo();
        window.fetch = realFetch;
      }
      await click(() => home()?.querySelector(`button.motion-home-recent[title="${CSS.escape(source.title)}"]:not(:disabled)`),
        "找不到原工程");
      await until(async () => field()?.value === source.title && (await read("timeline")).tag === source.tag, "原工程没有保留");
      return { changes: 3, sameTimeComparison: true, counter: 10000, titleCompared: true, singleUndo: true,
        manualEditPreserved: true, checkpointRestored: true, reopened: true, overlayDoubleClick: true, overlayDirector: true };
    }, { source, oldCaption, newCaption, manualCaption });
    assert.deepEqual(result, {
      changes: 3, sameTimeComparison: true, counter: 10000, titleCompared: true, singleUndo: true,
      manualEditPreserved: true, checkpointRestored: true, reopened: true, overlayDoubleClick: true, overlayDirector: true,
    });
    assert.equal(requests, 1, "Comparing or undoing an edit contacted the model again");
    assert.deepEqual(overlayRequests, ["改写画面文字", "动画更利落", "换一种风格"]);
    return { ...result, modelFixture: true, requests, overlayRequests: overlayRequests.length };
  } finally {
    try {
      await call("/settings", settings);
    } finally {
      await new Promise((resolve) => supplier.close(resolve));
    }
  }
}

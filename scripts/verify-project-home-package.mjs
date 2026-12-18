import assert from "node:assert/strict";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyProjectHomePackage(context, { sourceProjectId, sourceTag, sourceUrl, sourceTitle }) {
  const result = await evaluateInstalledWorkbench(context, async ({ sourceProjectId, sourceTag, sourceUrl, sourceTitle }) => {
    const until = async (check, description) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const found = await check();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(description + " · " + [...document.querySelectorAll('[role="alert"]')].map((item) => item.textContent).join(" · "));
    };
    const current = async () => {
      const response = await fetch("/__motion/timeline", { cache: "no-store" });
      if (!response.ok) throw new Error("无法读取已保存工程");
      return response.json();
    };
    const projectIndex = async () => (await fetch("/__motion/projects", { cache: "no-store" })).json();
    const sourceUnchanged = async () => {
      const response = await fetch("/__motion/exports/timeline?projectId=" + encodeURIComponent(sourceProjectId),
        { cache: "no-store", headers: { "If-Match": sourceTag } });
      if (!response.ok || (await response.json()).tag !== sourceTag) throw new Error("首页操作改变了原工程");
    };
    const home = () => document.querySelector(".motion-project-home");
    const button = (root, name) => [...(root?.querySelectorAll("button") ?? [])].find((item) => item.textContent.trim() === name && !item.disabled);
    const click = async (find, description) => (await until(find, description)).click();
    const editor = async (title) => until(() => {
      const input = document.querySelector('input[aria-label="工程名称"]');
      return !home() && input && (!title || input.value === title) && input.value;
    }, "剪辑台没有打开指定工程");
    const back = () => click(() => document.querySelector('[aria-label="返回项目列表"]'), "找不到返回项目列表入口");
    const setInput = (input, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const drop = async (files) => {
      const target = await until(() => home()?.querySelector("[data-project-drop-target]"), "首页缺少拖入素材区");
      const transfer = new DataTransfer();
      files.forEach((file) => transfer.items.add(file));
      target.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
    };

    await until(() => home() && !document.querySelector(".motion-timeline"), "应用没有直接打开项目首页");
    await until(() => {
      const creation = home()?.querySelector(".motion-home-creation");
      return creation && getComputedStyle(creation).backgroundImage.includes("radial-gradient");
    }, "项目首页的样式没有加载");
    await click(() => button(home(), "工作区偏好"), "首页缺少工作区偏好");
    const prefs = await until(() => document.querySelector('dialog[open][aria-label="项目与工作区偏好"]'),
      "首页无法打开工作区偏好");
    await click(() => prefs.querySelector('button[aria-label="关闭弹窗"]'), "无法关闭工作区偏好");

    await click(() => button(home(), "新建空白工程"), "首页缺少空白工程入口");
    const blankTitle = await editor();
    const blank = await current();
    const blankId = (await projectIndex()).activeProjectId;
    if (blankId === sourceProjectId || blank.timeline.title !== blankTitle || blank.timeline.mediaTrack.length ||
        blank.timeline.motionTrack.length || blank.timeline.subtitleTrack.length || blank.timeline.audioTracks.length) {
      throw new Error("空白工程仍包含示例素材");
    }
    await sourceUnchanged();

    await back();
    const command = await until(() => home()?.querySelector("#project-home-command:not(:disabled)"), "找不到首页导演指令");
    if (!command.labels[0].textContent.includes(blankTitle)) throw new Error("导演指令未标明活动工程");
    setInput(command, "在开头插入 2 秒科技片头");
    await click(() => button(home(), "发送并打开工程"), "首页导演指令无法提交");
    await editor(blankTitle);
    await until(async () => {
      const { timeline } = await current();
      return timeline.motionTrack.length === 1 && timeline.motionTrack[0].end === 2 &&
        document.querySelector(".director-panel")?.textContent.includes("已在开头插入 2 秒片头");
    }, "首页指令没有自动保存一次片头");
    await back();
    await click(() => button(home(), "继续编辑"), "无法继续编辑当前工程");
    await editor(blankTitle);
    if ((await current()).timeline.motionTrack.length !== 1) throw new Error("继续编辑时重放了首页指令");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true }));
    await until(async () => (await current()).tag === blank.tag, "首页导演指令无法整批撤销");

    await back();
    await click(() => home()?.querySelector('button[aria-label^="预览模板 科技拆解"]:not(:disabled)'), "找不到科技模板");
    const template = await until(() => document.querySelector('dialog[open][aria-label="从模板新建"]'), "模板预览没有打开");
    const playhead = await until(() => template.querySelector('input[aria-label="模板预览位置"]'), "模板演示没有加载");
    await until(() => Number(playhead.value) > 0, "模板演示没有实际播放");
    await click(() => template.querySelector('[aria-label="暂停模板预览"]'), "不能暂停模板");
    const name = template.querySelector("input[required]");
    setInput(name, "首页测试 · 科技模板");
    await click(() => button(template, "创建工程"), "找不到使用模板的入口");
    await editor("首页测试 · 科技模板");
    const preset = await current();
    const templateId = (await projectIndex()).activeProjectId;
    if (new Set([sourceProjectId, blankId, templateId]).size !== 3 ||
        !preset.timeline.motionTrack.length || preset.timeline.mediaTrack.length) throw new Error("模板未创建独立工程");
    await sourceUnchanged();

    const canvasText = (field) => document.querySelector(`.motion-stage-frame [data-motion-text="${CSS.escape(field)}"]`);
    const focusedField = (field) => {
      const input = document.querySelector(`.motion-inspector [data-motion-text-input="${CSS.escape(field)}"]`);
      return document.activeElement === input && input;
    };
    const seek = async (seconds) => {
      const scrub = await until(() => document.querySelector('input[aria-label="播放进度"]'), "找不到监看进度");
      setInput(scrub, seconds);
    };
    const undo = () => click(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "找不到撤销入口");
    await seek(0.8);
    await click(() => canvasText("title"), "监看没有可选的模板标题");
    const titleField = await until(() => focusedField("title"), "点击模板标题没有聚焦主标题属性");
    setInput(titleField, "摄影棚的科学");
    await until(() => canvasText("title")?.textContent === "摄影棚的科学", "模板标题没有同步到监看");
    await until(async () => (await current()).timeline.motionTrack[0].props.title === "摄影棚的科学", "模板标题未保存");
    await undo();
    await until(async () => (await current()).tag === preset.tag, "一次撤销没有恢复原标题");

    const flow = preset.timeline.motionTrack.find((clip) => clip.component === "TechFlowDiagram");
    const step = flow.props.nodes[1];
    const field = "node-title-" + step.id;
    await seek(flow.start + 1.8);
    const node = await until(() => canvasText(field), "监看没有可选的第二个流程节点");
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    const nodeField = await until(() => focusedField(field), "键盘选择没有聚焦对应流程节点");
    setInput(nodeField, "校对镜头");
    const changedFlow = await until(async () => {
      const { timeline } = await current();
      const changed = timeline.motionTrack.find(({ id }) => id === flow.id);
      return changed.props.nodes[1].title === "校对镜头" && changed;
    }, "流程节点文案未保存");
    if (JSON.stringify(changedFlow.props.nodes[0]) !== JSON.stringify(flow.props.nodes[0])) {
      throw new Error("调整第二个流程节点时修改了第一个");
    }
    await undo();
    await until(async () => (await current()).tag === preset.tag, "一次撤销没有恢复流程图");

    await click(() => button(document.querySelector(".motion-library"), "模板"), "无法打开剪辑台模板页");
    await click(() => button(document, "存为可复用模板"), "找不到存为模板入口");
    const templateName = await until(() => [...document.querySelectorAll(".template-gallery-panel label")]
      .find((label) => label.textContent.trim() === "模板名称")?.querySelector("input"), "无法设置模板文件名称");
    setInput(templateName, "本地科技模板");
    await click(() => button(document, "查看模板清单"), "无法预览可复用模板");
    const download = await until(() => button(document, "下载空白模板文件"), "无法下载可复用模板");
    const createUrl = URL.createObjectURL;
    const anchorClick = HTMLAnchorElement.prototype.click;
    let exportBlob;
    let fileName;
    try {
      URL.createObjectURL = (blob) => {
        exportBlob = blob;
        return createUrl.call(URL, blob);
      };
      HTMLAnchorElement.prototype.click = function () {
        fileName = this.download;
      };
      download.click();
    } finally {
      URL.createObjectURL = createUrl;
      HTMLAnchorElement.prototype.click = anchorClick;
    }
    if (!exportBlob || !fileName?.endsWith(".template.motion.json")) throw new Error("没有生成 ClipForge 样式文件");
    const localTemplate = new File([exportBlob], fileName, { type: "application/json" });
    await back();
    await drop([localTemplate, localTemplate]);
    await until(() => home()?.querySelector('[role="alert"]')?.textContent.includes("请单独放入一份模板"),
      "批量拖入模板没有提示");
    if ((await current()).tag !== preset.tag) throw new Error("批量拖入模板时改变了原工程");
    await drop([localTemplate]);
    const localDialog = await until(() => document.querySelector('dialog[open][aria-label="从模板新建"]'),
      "首页拖入模板没有打开预览");
    if (!localDialog.textContent.includes(fileName) || !localDialog.textContent.includes("样式模板") ||
        !localDialog.textContent.includes(`${preset.timeline.width} × ${preset.timeline.height} · ${preset.timeline.fps} fps`)) {
      throw new Error("模板卡没有显示来源、类型和画幅");
    }
    await click(() => button(localDialog, "取消"), "无法取消导入本地模板");
    if ((await current()).tag !== preset.tag) throw new Error("取消模板时改变了原工程");
    await drop([localTemplate]);
    const localName = await until(() => document.querySelector('dialog[open][aria-label="从模板新建"] input[required]'),
      "无法重开本地模板");
    setInput(localName, "首页测试 · 本地模板");
    await click(() => button(localName.closest("dialog"), "创建工程"), "不能用本地模板创建工程");
    await editor("首页测试 · 本地模板");
    const local = await current();
    const localId = (await projectIndex()).activeProjectId;
    if (local.timeline.motionTrack.length !== preset.timeline.motionTrack.length || local.timeline.mediaTrack.length ||
        local.timeline.motionTrack[0].props.title !== "首页测试 · 本地模板" ||
        new Set([sourceProjectId, blankId, templateId, localId]).size !== 4) throw new Error("本地模板没有创建独立可编辑工程");

    await back();
    const broken = new File(["bad"], "invalid-fixture.xyz");
    await drop([broken]);
    await until(() => home()?.querySelector('[role="alert"]')?.textContent.includes(broken.name),
      "无法导入的文件没有提示");
    if ((await current()).tag !== local.tag) throw new Error("导入失败改变了当前工程");

    const source = await (await fetch(sourceUrl)).blob();
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    const picture = canvas.getContext("2d");
    picture.fillStyle = "#2997ff";
    picture.fillRect(0, 0, canvas.width, canvas.height);
    const image = await new Promise((resolve) => canvas.toBlob(resolve));
    await drop([new File([source], "首页视频.mp4", { type: "video/mp4" }), broken,
      new File([image], "第二镜头.png", { type: "image/png" })]);
    await editor("首页视频");
    const imported = await current();
    const importedId = (await projectIndex()).activeProjectId;
    const { mediaTrack, audioTracks } = imported.timeline;
    if (new Set([sourceProjectId, blankId, templateId, localId, importedId]).size !== 5 ||
        mediaTrack.length !== 2 || mediaTrack[0].type !== "video" || mediaTrack[1].type !== "image" ||
        mediaTrack[0].start !== 0 || mediaTrack[0].end !== mediaTrack[1].start ||
        audioTracks.length !== 1 || audioTracks[0].linkedMediaId !== mediaTrack[0].id) throw new Error("导入工程的素材顺序或原声关联错误");
    await until(() => document.querySelector(".motion-library")?.textContent.includes(broken.name), "部分导入错误没有随工程显示");
    await until(() => [...document.querySelectorAll(".motion-stage-frame video")].some((video) =>
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA), "首页导入的视频无法解码");
    await sourceUnchanged();
    await back();
    await click(() => home()?.querySelector(`button.motion-home-recent[title="${CSS.escape(sourceTitle)}"]:not(:disabled)`),
      "最近项目没有列出原工程");
    await editor(sourceTitle);
    if ((await current()).tag !== sourceTag) throw new Error("最近项目没有恢复原工程");
    return { blank: true, templatePlayed: true, canvasTextEdited: true, localTemplate: true, imported: mediaTrack.length, linkedAudio: true,
      importFailuresShown: true, directorEdits: 1, undo: true, recent: true, sourcePreserved: true };
  }, { sourceProjectId, sourceTag, sourceUrl, sourceTitle });
  assert.deepEqual(result, { blank: true, templatePlayed: true, canvasTextEdited: true, localTemplate: true, imported: 2, linkedAudio: true,
    importFailuresShown: true, directorEdits: 1, undo: true, recent: true, sourcePreserved: true });
  return result;
}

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

    await back();
    const broken = new File(["bad"], "invalid-fixture.xyz");
    await drop([broken]);
    await until(() => home()?.querySelector('[role="alert"]')?.textContent.includes(broken.name),
      "无法导入的文件没有提示");
    if ((await current()).tag !== preset.tag) throw new Error("导入失败改变了当前工程");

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
    if (new Set([sourceProjectId, blankId, templateId, importedId]).size !== 4 ||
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
    return { blank: true, templatePlayed: true, imported: mediaTrack.length, linkedAudio: true,
      importFailuresShown: true, directorEdits: 1, undo: true, recent: true, sourcePreserved: true };
  }, { sourceProjectId, sourceTag, sourceUrl, sourceTitle });
  assert.deepEqual(result, { blank: true, templatePlayed: true, imported: 2, linkedAudio: true,
    importFailuresShown: true, directorEdits: 1, undo: true, recent: true, sourcePreserved: true });
  return result;
}

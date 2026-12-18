import assert from "node:assert/strict";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyStyleReferencePackage({ base, log }, motion) {
  const original = await motion("timeline");
  const { activeProjectId } = await motion("projects");
  const preferences = {
    accentColor: "#64d2ff", fontFamily: "serif", animationSpeed: 0.8, strokeWidth: 2,
    notes: "片头留两秒，字幕至少留两行空间。",
  };
  const reference = await motion("projects", { title: "山谷系列第一期", timeline: {
    title: "山谷系列第一期", durationSec: 4, theme: "midnight-cyan", stylePreferences: preferences,
    motionTrack: [{ id: "source-title", start: 0, end: 2, component: "TitleHook", props: { title: "第一集与原素材" } }],
  } });
  const source = await motion("timeline");
  const { project } = await motion("projects", { title: "山谷系列第二期", timeline: {
    title: "山谷系列第二期", durationSec: 5, theme: "apple-pro-dark",
    motionTrack: [
      { id: "title", start: 0, end: 2, component: "TitleHook", props: { title: "第二集标题", accentColor: "#ff9f0a", fontFamily: "mono" } },
      { id: "flow", start: 2, end: 5, component: "TechFlowDiagram", props: {
        headline: "本期的线路", nodes: [{ id: "forest", title: "林间" }, { id: "river", title: "溪谷" }], accentColor: "#ff9f0a",
      } },
    ],
    subtitleTrack: [{ id: "narration", text: "各期文稿独立保存", start: 2.2, end: 3.5 }],
  } });
  const before = await motion("timeline");

  const result = await evaluateInstalledWorkbench({ base, log }, async ({ referenceId, sourceTitle, title, originalTitle, beforeTag }) => {
    const until = async (check, message) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const found = await check();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error([message, ...[...document.querySelectorAll('[role="alert"]')].map((entry) => entry.textContent)].join(" · "));
    };
    const button = (root, label) => [...(root?.querySelectorAll("button") ?? [])]
      .find((item) => item.textContent.trim() === label && !item.disabled);
    const click = async (find, message) => (await until(find, message)).click();
    const read = async () => (await fetch("/__motion/timeline", { cache: "no-store" })).json();
    const open = async (name) => {
      await click(() => document.querySelector('[aria-label="返回项目列表"]'), "没有返回项目列表入口");
      await click(() => document.querySelector(`button.motion-home-recent[title="${CSS.escape(name)}"]:not(:disabled)`), "没有列出 " + name);
      await until(() => document.querySelector('[aria-label="工程名称"]')?.value === name, "未打开指定工程");
    };
    const send = async (instruction, wording) => {
      const prompt = await until(() => document.querySelector("input[aria-label='导演指令']"), "缺少导演输入框");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(prompt, instruction);
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
      await click(() => document.querySelector('[aria-label="执行导演指令"]:not(:disabled)'), "无法发送风格指令");
      await until(() => document.querySelector(".director-panel")?.textContent.includes(wording), "没有收到风格保存回执");
    };
    const undo = async (tag) => {
      await click(() => document.querySelector('[aria-label="撤销"]:not(:disabled)'), "无法撤销风格修改");
      await until(async () => (await read()).tag === tag, "撤销没有恢复保存版本");
    };

    await open(title);
    await click(() => document.querySelector('button[title="管理项目列表与工作区偏好"]'), "工作台没有项目与偏好入口");
    const dialog = await until(() => document.querySelector('dialog[open][aria-label="项目与工作区偏好"]'), "没有打开项目偏好");
    const settings = await until(() => dialog.querySelector('[aria-label="当前工程偏好"]'), "缺少当前工程偏好");
    const source = await until(() => [...settings.querySelectorAll("select")].find((select) =>
      [...select.options].some(({ value }) => value === referenceId)), "没有列出来源工程");
    source.value = referenceId;
    source.dispatchEvent(new Event("change", { bubbles: true }));
    await click(() => button(settings, "复制工程偏好"), "无法复制一期偏好");
    await until(() => settings.querySelector('[role="status"]')?.textContent.includes("已保存「" + sourceTitle + "」"),
      "工程偏好没有保存成功");
    const copied = await read();
    await click(() => dialog.querySelector('[aria-label="关闭弹窗"]'), "无法关闭项目偏好");

    const inspector = () => document.querySelector(".motion-inspector");
    await click(() => button(inspector(), "AI 助手"), "没有打开导演助手");
    await send("照我的偏好来", "按工程偏好调整");
    const applied = await read();
    await undo(copied.tag);

    await send(`参考工程「${sourceTitle}」的配色`, `已参考「${sourceTitle}」的配色`);
    const color = await read();
    await undo(copied.tag);
    await undo(beforeTag);
    await open(originalTitle);
    return { copied: copied.timeline, applied: applied.timeline, color: color.timeline };
  }, { referenceId: reference.project.id, sourceTitle: reference.project.title, title: project.title,
    originalTitle: original.timeline.title, beforeTag: before.tag });

  assert.deepEqual(result.copied, { ...before.timeline, stylePreferences: preferences });
  assert.deepEqual(result.applied.motionTrack[0].props,
    { ...before.timeline.motionTrack[0].props, accentColor: "#64d2ff", fontFamily: "serif", animationSpeed: 0.8 });
  assert.deepEqual(result.applied.motionTrack[1].props,
    { ...before.timeline.motionTrack[1].props, accentColor: "#64d2ff", fontFamily: "serif", animationSpeed: 0.8, strokeWidth: 2 });
  assert.deepEqual(result.color.motionTrack, before.timeline.motionTrack.map((clip) =>
    ({ ...clip, props: { ...clip.props, accentColor: "#64d2ff" } })));
  assert.deepEqual(result.applied.subtitleTrack, before.timeline.subtitleTrack);
  assert.equal((await motion("exports/timeline?projectId=" + encodeURIComponent(reference.project.id))).tag, source.tag);
  assert.equal((await motion("projects")).activeProjectId, activeProjectId);
  assert.equal((await motion("timeline")).tag, original.tag);
  return { copiedChecklist: true, directorReference: true, undo: true, sourcePreserved: true };
}

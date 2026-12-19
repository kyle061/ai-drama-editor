import assert from "node:assert/strict";
import { evaluateInstalledWorkbench } from "./installed-workbench.mjs";

export async function verifyMotionMonitorPackage(context) {
  const before = await fetch(context.base + "/__motion/timeline", {
    cache: "no-store", headers: { Authorization: "Bearer " + context.token },
  });
  assert(before.ok);
  const { tag, timeline } = await before.json();
  const firstClip = timeline.mediaTrack.find(({ type, start }) => type === "video" && start === 0);
  assert(firstClip, "First-frame video fixture is missing");
  const loadedTitle = await evaluateInstalledWorkbench(context, async (title) => {
    let actual;
    for (let attempt = 0; attempt < 50; attempt++) {
      actual = document.querySelector('input[aria-label="工程名称"]')?.value;
      if (actual === title) return actual;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return actual;
  }, timeline.title);
  assert.equal(loadedTitle, timeline.title, "Monitor must show the project used by the fixture");
  const sizes = [[960, 680, 1], [768, 544, 1.25], [629, 427, 1.5]];
  for (const [width, height, deviceScaleFactor] of sizes) {
    const actual = await evaluateInstalledWorkbench(context, async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const visible = (selector) => {
        const element = document.querySelector(selector);
        if (!element) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 &&
          rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
      };
      const layout = [
        ".motion-library", ".preview-column", ".motion-inspector", ".motion-timeline",
        ".motion-sync-state", ".monitor-controls", '[aria-label="监看全屏"]',
      ];
      const monitor = document.querySelector(".preview-column")?.getBoundingClientRect();
      const controls = document.querySelector(".monitor-controls")?.getBoundingClientRect();
      return {
        width: innerWidth, height: innerHeight, hidden: layout.filter((selector) => !visible(selector)),
        stageWidth: document.querySelector(".motion-stage-frame")?.clientWidth ?? 0,
        controlsInMonitor: !!(controls && monitor && controls.left >= monitor.left && controls.right <= monitor.right),
      };
    }, undefined, { viewport: { width, height, deviceScaleFactor } });
    assert.deepEqual([actual.width, actual.height, actual.hidden], [width, height, []]);
    assert(actual.stageWidth > 0 && actual.controlsInMonitor, JSON.stringify(actual));
  }

  const result = await evaluateInstalledWorkbench(context, async ({ tag, src }) => {
    const enter = document.querySelector('[aria-label="监看全屏"]');
    if (!enter) throw new Error("找不到监看全屏按钮");
    const until = async (check, description) => {
      for (let attempt = 0; attempt < 60; attempt++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(description + " · " + (document.querySelector('[role="alert"]')?.textContent || ""));
    };
    enter.click();
    await until(() => Boolean(document.fullscreenElement), "监看无法进入全屏");
    try {
      // A DOM fullscreen event can precede the native window transition on macOS.
      if (window.autoStudioDesktop?.platform === "darwin") {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      const active = document.fullscreenElement;
      const forward = active.querySelector('button[aria-label="下一帧"]');
      const progress = active.querySelector('input[aria-label="播放进度"]');
      await until(() => Boolean(active.querySelector('[aria-label="退出监看全屏"]')), "全屏退出控件缺失");
      const exit = active.querySelector('[aria-label="退出监看全屏"]');
      if (!forward || !progress || !exit) throw new Error("全屏监看控件缺失");
      const rect = active.getBoundingClientRect();
      const coversWindow = rect.width >= innerWidth - 1 && rect.height >= innerHeight - 1;
      const initialFrame = Number(progress.value);
      forward.click();
      await until(() => Number(progress.value) > initialFrame, "全屏逐帧失败");
      const url = new URL(src, location.origin).href;
      await until(() => Array.from(active.querySelectorAll(".motion-stage-frame video")).some((video) =>
        video.currentSrc === url && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA),
      "全屏未解码项目视频");
      const frame = Number(progress.value);
      exit.click();
      await until(() => document.fullscreenElement === null, "监看无法退出全屏");
      const current = await fetch("/__motion/timeline", { cache: "no-store" });
      return { coversWindow, frame, sameTag: (await current.json()).tag === tag };
    } finally {
      if (document.fullscreenElement) await document.exitFullscreen();
    }
  }, { tag, src: firstClip.src }, { userGesture: true });
  assert(result.coversWindow && result.sameTag, JSON.stringify(result));
  assert(result.frame > 0, JSON.stringify(result));

  const version = await evaluateInstalledWorkbench(context, async () => {
    const load = async () => (await (await fetch("/__motion/snapshots", { cache: "no-store" })).json()).snapshots;
    const existing = new Set((await load()).map(({ id }) => id));
    const button = [...document.querySelectorAll(".titlebar-right > button")]
      .find((element) => element.textContent.trim() === "保存版本");
    if (!button) throw new Error("找不到保存版本按钮");
    button.click();
    for (let attempt = 0; attempt < 40; attempt++) {
      const added = (await load()).find(({ id, reason }) => !existing.has(id) && reason === "手动保存版本");
      if (added) {
        const response = await fetch("/__motion/timeline", { cache: "no-store" });
        return { added: true, tag: (await response.json()).tag };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { added: false };
  });
  assert.deepEqual(version, { added: true, tag });
  return { checkedViewports: sizes.length, fullScreen: true, steppedFrame: true, decodedVideo: true, unchangedTimeline: true, checkpoint: true };
}

import { describe, expect, it } from "vitest";
import {
  MOBILE_FIVE_STEPS,
  advanceMobileFlowStep,
  startMobileVlogSession,
} from "../src/shared/aduDirectorP4.js";

describe("P4 移动端（3 条验收标准：FR-38~40）", () => {
  it("#38 FR-38: 对话式创作「用这些片段做一个 Vlog」在对话中展示草稿与进度，无需专业时间线", () => {
    const s0 = startMobileVlogSession("用这些片段做一个 Vlog", [
      { id: "c1", filename: "street.mov", localUri: "file:///phone/street.mov", durationSec: 8 },
      { id: "c2", filename: "coffee.mov", localUri: "file:///phone/coffee.mov", durationSec: 6 },
    ]);
    expect(s0.requiresTimelineUI).toBe(false);
    expect(s0.messages.some((m) => m.progressPct === 25)).toBe(true);

    const s2 = advanceMobileFlowStep(advanceMobileFlowStep(s0));
    expect(s2.stepName).toBe("查看草稿");
    expect(s2.draftVersion).toBe(1);
    expect(s2.messages[s2.messages.length - 1].draftPreviewReady).toBe(true);
  });

  it("#39 FR-39: 本地优先——原片始终留在手机本地不上传，明确告知云端处理范围", () => {
    const s0 = startMobileVlogSession("周末探店 Vlog", [
      { id: "c1", filename: "raw_4k.mov", localUri: "file:///phone/raw_4k.mov", durationSec: 15 },
    ]);
    expect(s0.assets[0].storedOnDevice).toBe(true);
    expect(s0.assets[0].rawFootageUploaded).toBe(false);
    expect(s0.cloudDisclosure.rawVideoStaysLocal).toBe(true);
    expect(s0.cloudDisclosure.cloudProcessedItems.length).toBeGreaterThan(0);
    expect(s0.cloudDisclosure.noticeText).toContain("不上传原始素材");
  });

  it("#40 FR-40: 按五步流程（想法/素材→整理内容→查看草稿→对话修改→确认导出）完成成片导出", () => {
    expect([...MOBILE_FIVE_STEPS]).toEqual([
      "想法/素材",
      "整理内容",
      "查看草稿",
      "对话修改",
      "确认导出",
    ]);
    let s = startMobileVlogSession("咖啡店 Vlog", [
      { id: "c1", filename: "clip1.mov", localUri: "file:///phone/clip1.mov", durationSec: 10 },
    ]);
    expect(s.stepName).toBe("想法/素材");
    s = advanceMobileFlowStep(s);
    expect(s.stepName).toBe("整理内容");
    s = advanceMobileFlowStep(s);
    expect(s.stepName).toBe("查看草稿");
    s = advanceMobileFlowStep(s, "开头再紧凑 2 秒，加个温暖滤镜");
    expect(s.stepName).toBe("对话修改");
    expect(s.draftVersion).toBe(2);
    s = advanceMobileFlowStep(s);
    expect(s.stepName).toBe("确认导出");
    expect(s.exportedVideoPath).toContain(".mp4");
    expect(s.requiresTimelineUI).toBe(false);
  });
});

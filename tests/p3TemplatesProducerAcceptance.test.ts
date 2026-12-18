import { describe, expect, it } from "vitest";
import {
  buildTemplateConfirmCard,
  createBlankMotionProject,
  openTemplateAsNewProject,
} from "../src/shared/aduDirectorP0.js";
import {
  bindUserPhotoToSampleSlot,
  buildKnowledgeExplainerProject,
  buildSealedProAssistantCommand,
  buildTalkingHeadKeywordShot,
  buildVisualCreativeBeatProject,
  createProducerBatchQueue,
  extractTemplateFromReferenceVideo,
  getMobileMonitorSnapshot,
  personalizeTemplateByReference,
  saveProjectAsUserTemplate,
  startAiTemplateSession,
} from "../src/shared/aduDirectorP3.js";
import { MOTION_TEMPLATES } from "../src/shared/motionTemplates.js";

describe("P3 模板体系与规模化（6 条验收标准：FR-23~27, FR-37）", () => {
  it("#32 FR-23: .motion 含动效代码/开放参数/guide.json 三要素，AI 先读 guide.json 禁止直套样例，含 data-film-sample", () => {
    const pkg = extractTemplateFromReferenceVideo({
      id: "ref_01",
      title: "爆款咖啡探店",
      durationSec: 30,
      aspect: "9:16",
    });
    expect(pkg.motionCode).toContain("data-film-sample");
    expect(pkg.openParams).toHaveProperty("accentColor");
    expect(pkg.guideJson.dialogueQuestions.length).toBeGreaterThan(0);

    const session = startAiTemplateSession(pkg);
    expect(session.guideReadFirst).toBe(true);
    expect(session.appliedSampleDirectly).toBe(false);
    expect(session.runtimeApproved).toBe(true);
  });

  it("#33 FR-24: 参考视频一键提取同款 .motion 模板 + 成片存成用户模板可复用", () => {
    const extracted = extractTemplateFromReferenceVideo({
      id: "ref_02",
      title: "高燃产品发布",
      durationSec: 45,
      aspect: "16:9",
    });
    expect(extracted.id).toBe("tpl_extracted_ref_02");

    const tl = createBlankMotionProject("我的高燃成片");
    const saved = saveProjectAsUserTemplate(tl, []);
    expect(saved.userTemplates).toHaveLength(1);
    expect(saved.userTemplates[0].name).toContain("我的高燃成片");
  });

  it("#34 FR-25: 拖入用户照片后移除 data-film-sample；「参考上一条再温暖一点」列出具体变更并记录工程变更", () => {
    const pkg = extractTemplateFromReferenceVideo({
      id: "ref_03",
      title: "照片卡点",
      durationSec: 15,
      aspect: "9:16",
    });
    const bound = bindUserPhotoToSampleSlot(pkg.motionCode, "hero", "assets/my_coffee.jpg");
    expect(bound.hasSampleMarker).toBe(false);
    expect(bound.html).toContain("assets/my_coffee.jpg");

    const tl = createBlankMotionProject("暖色调整");
    const personalized = personalizeTemplateByReference(tl, "参考上一条再温暖一点");
    expect(personalized.changeItems.length).toBeGreaterThan(0);
    expect(personalized.projectChangeLogEntry.kind).toBe("工程变更");
  });

  it("#35 FR-26: MotionGit 有新版时先更新（约 30s）再新建工程，禁止用旧版", () => {
    const tpl = MOTION_TEMPLATES[0];
    const card = buildTemplateConfirmCard(tpl, {
      currentVersion: "1.0.0",
      registry: { templateId: tpl.id, latestVersion: "2.0.0", source: "MotionGit" },
    });
    expect(card.needsUpdate).toBe(true);
    const opened = openTemplateAsNewProject(tpl, card);
    expect(opened.usedVersion).toBe("2.0.0");
  });

  it("#36 FR-27: 口播「破万」卡点 + 知识讲解 150 字镜头表与配音字幕 + 视觉创意 5 张照片落重拍", () => {
    const talking = buildTalkingHeadKeywordShot("破万", 4.2);
    expect(talking.anchoredAtSec).toBe(4.2);
    expect(talking.dataCounterClip.start).toBe(4.2);
    expect(talking.stampOverlayClip.start).toBe(4.2);

    const script150 =
      "第一，明确你的目标观众和痛点。第二，用三秒黄金钩子留住注意力。第三，把复杂概念拆成三个具体数字。第四，每一句配音自动对齐双语字幕。第五，结尾给出清晰行动指令完成转化。";
    const knowledge = buildKnowledgeExplainerProject(script150);
    expect(knowledge.shotTable.length).toBeGreaterThanOrEqual(5);
    expect(knowledge.voiceoverReady).toBe(true);
    expect(knowledge.subtitlesReady).toBe(true);

    const visual = buildVisualCreativeBeatProject(
      ["p1.jpg", "p2.jpg", "p3.jpg", "p4.jpg", "p5.jpg"],
      120,
    );
    expect(visual.timeline.mediaTrack).toHaveLength(5);
    // At 120 BPM, beatInterval=0.5s, each photo lands cleanly on a strong beat multiple
    for (const clip of visual.timeline.mediaTrack) {
      expect(clip.start % visual.beatIntervalSec).toBeCloseTo(0, 5);
    }
  });

  it("#37 FR-37: Producer 贴 12 行门店数据排队生 12 条视频 + 手机监工 + 专业模板交接封存不外漏", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      storeName: `门店 ${i + 1}`,
      city: "上海",
      promo: "开业 8 折",
    }));
    const wb = createProducerBatchQueue("pro_store_tpl", rows);
    expect(wb.jobs).toHaveLength(12);
    expect(wb.orders.length).toBeGreaterThan(0);

    const mobile = getMobileMonitorSnapshot(wb);
    expect(mobile.total).toBe(12);
    expect(mobile.rendering).toBe(1);
    expect(mobile.queued).toBe(11);

    const proPkg = extractTemplateFromReferenceVideo({
      id: "pro_01",
      title: "商业大片模板",
      durationSec: 20,
      aspect: "9:16",
    });
    const handoff = buildSealedProAssistantCommand(proPkg, "proj_99");
    expect(handoff.sealed).toBe(true);
    expect(handoff.exposesTemplateCode).toBe(false);
  });
});

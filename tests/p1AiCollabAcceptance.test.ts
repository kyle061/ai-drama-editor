import { describe, expect, it } from "vitest";
import { createBlankMotionProject } from "../src/shared/aduDirectorP0.js";
import {
  alignCutsToMusicBeats,
  analyzePauseAndFillerSuggestions,
  applyCheckedPauseRemovals,
  applyHealthCheckOptionC,
  buildPreferenceComplianceReport,
  createAiChangeCard,
  createAiEditProposal,
  createMotionPageFromPrompt,
  createPreferenceStore,
  enforceScopeTierGuard,
  getClipQuickActions,
  initAssistantDirectConnect,
  parseTimedFeedback,
  remapCuesForClipEdit,
  removeDirectConnectConfig,
  respondToAiProposal,
  restorePreferenceVersion,
  runPreExportHealthCheck,
  runTruthfulSelfCheck,
  stageDirectConnectWrite,
  undoSingleChangeCard,
  updatePreferences,
} from "../src/shared/aduDirectorP1.js";
import { defaultPropsFor, type MotionClip } from "../src/motion/schema.js";

describe("P1 AI 对话剪辑与协作（11 条验收标准：FR-11~16, FR-30~34）", () => {
  it("#13 FR-11: 先出方案禁止直接开剪；提意见更新方案再确认；回「好」才执行", () => {
    const tl = createBlankMotionProject("咖啡店宣传");
    const plan1 = createAiEditProposal("1 分钟介绍咖啡店", tl);
    expect(plan1.status).toBe("awaiting_confirmation");
    expect(plan1.executed).toBe(false);
    expect(plan1.steps.length).toBeGreaterThan(0);

    const revised = respondToAiProposal(plan1, "节奏再紧凑一点");
    expect(revised.status).toBe("awaiting_confirmation");
    expect(revised.executed).toBe(false);
    expect(revised.revision).toBe(2);

    const approved = respondToAiProposal(revised, "好");
    expect(approved.status).toBe("approved");
    expect(approved.executed).toBe(true);
  });

  it("#14 FR-12: 跟随显示多色光标 + diff 卡片 + 单步撤销保留其余改动", () => {
    const base = createBlankMotionProject("跟随测试");
    const step1Tl = { ...base, title: "改动 1" };
    const step2Tl = { ...step1Tl, durationSec: 20 };

    const card1 = createAiChangeCard({
      id: "c1",
      role: "subtitle",
      summary: "调整字幕位置",
      atSec: 3,
      beforeCode: "y=80",
      afterCode: "y=20",
      beforeTimeline: base,
      afterTimeline: step1Tl,
    });
    const card2 = createAiChangeCard({
      id: "c2",
      role: "bgm",
      summary: "延长总时长至 20s",
      atSec: 10,
      beforeCode: "duration=10",
      afterCode: "duration=20",
      beforeTimeline: step1Tl,
      afterTimeline: step2Tl,
    });

    expect(card1.cursorColor).not.toBe(card2.cursorColor);
    expect(card1.diffLines.some((d) => d.prefix === "-")).toBe(true);
    expect(card1.diffLines.some((d) => d.prefix === "+")).toBe(true);

    // Undo ONLY card1 while preserving card2 (durationSec=20)
    const undone = undoSingleChangeCard(step2Tl, [card1, card2], "c1", (tl, c) =>
      c.id === "c2" ? { ...tl, durationSec: 20 } : tl,
    );
    expect(undone.timeline.title).toBe("跟随测试");
    expect(undone.timeline.durationSec).toBe(20);
    expect(undone.cards[0].undone).toBe(true);
    expect(undone.cards[1].undone).toBe(false);
  });

  it("#15 FR-13: 提意见公式支持多处带时间点指令，模糊表述要求补充时间点", () => {
    const parsed = parseTimedFeedback(
      "第 3 秒字幕和画面字叠在一起，把字幕挪上面；第 8 秒把配乐压低",
    );
    expect(parsed.needsClarification).toBe(false);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0].atSec).toBe(3);
    expect(parsed.items[0].target).toBe("subtitle");
    expect(parsed.items[1].atSec).toBe(8);
    expect(parsed.items[1].target).toBe("bgm");

    const vague = parseTimedFeedback("感觉不太对");
    expect(vague.needsClarification).toBe(true);
    expect(vague.clarificationPrompt).toContain("时间点");
  });

  it("#16 FR-14: 找停顿和口误先列建议不直接剪，勾选后多轨同步前移，音乐片段含从音乐库替换配乐", () => {
    expect(getClipQuickActions("music")).toContain("从音乐库替换配乐");
    const tl = createBlankMotionProject("口播剪辑");
    tl.durationSec = 10;
    tl.subtitleTrack = [{ id: "s1", start: 4.5, end: 6.0, text: "核心亮点" }];
    tl.audioTracks = [
      { id: "a1", role: "bgm", label: "BGM", src: "bgm.mp3", start: 0, end: 10, volume: 0.4, lufsTarget: -16 },
    ];

    const analysis = analyzePauseAndFillerSuggestions(tl);
    expect(analysis.executed).toBe(false);
    expect(analysis.suggestions.length).toBeGreaterThanOrEqual(2);

    // Check first suggestion (1.2 -> 2.0 = 0.8s)
    const checked = analysis.suggestions.map((s, i) =>
      i === 0 ? { ...s, checked: true } : s,
    );
    const updated = applyCheckedPauseRemovals(tl, checked);
    expect(updated.durationSec).toBeCloseTo(9.2, 2);
    expect(updated.subtitleTrack[0].start).toBeCloseTo(3.7, 2);
    // Undo restores exact snapshot
    expect(analysis.snapshot.durationSec).toBe(10);
  });

  it("#17 FR-15: 自检发现避让人声开关未生效时如实报告并给出至少两个方案，禁止声称完成", () => {
    const tl = createBlankMotionProject("避让检测");
    tl.audioTracks = [
      { id: "v1", role: "voice", label: "口播", src: "v.mp3", start: 0, end: 10, volume: 1.0, lufsTarget: -16 },
      { id: "b1", role: "bgm", label: "BGM", src: "b.mp3", start: 0, end: 10, volume: 0.85, lufsTarget: -16 },
    ];
    const check = runTruthfulSelfCheck(tl, { duckingEnabled: true });
    expect(check.allEffective).toBe(false);
    expect(check.claimedComplete).toBe(false);
    expect(check.findings[0].alternatives.length).toBeGreaterThanOrEqual(2);
  });

  it("#18 FR-16: 偏好记忆存入工程、汇报动了与没动之处、支持版本恢复", () => {
    const s1 = createPreferenceStore({
      style: "苹果极简暗色",
      font: "PingFang SC",
      pace: "紧凑",
      forbidden: ["字太小", "音乐盖住人声"],
    });
    const s2 = updatePreferences(s1, { style: "误改成花哨霓虹" });
    expect(s2.current.version).toBe(2);
    const restored = restorePreferenceVersion(s2, 1);
    expect(restored.current.style).toBe("苹果极简暗色");

    const report = buildPreferenceComplianceReport(
      restored.current,
      [0, 3, 6],
      ["调大标题字号"],
      ["原片画面色彩未动"],
    );
    expect(report.untouchedItems).toContain("原片画面色彩未动");
    expect(report.respectedForbidden).toContain("音乐盖住人声");
  });

  it("#19 FR-30: 4s 片头插入后 3s 线索点自动移至 7s；按节拍切画面；变速后线索点跟随", () => {
    const tl = createBlankMotionProject("卡点测试");
    tl.durationSec = 10;
    tl.motionTrack = [
      { id: "m1", label: "破万", start: 0, end: 3.1, component: "TitleHook", props: defaultPropsFor("TitleHook") } as MotionClip,
      { id: "m2", label: "收尾", start: 3.1, end: 6.2, component: "KeyPointCard", props: defaultPropsFor("KeyPointCard") } as MotionClip,
    ];
    const res = createMotionPageFromPrompt(
      tl,
      [{ id: "cue1", name: "破万", word: "破万", atSec: 3 }],
      "光点球 4 秒片头",
      4,
    );
    expect(res.cues[0].atSec).toBe(7);

    const beatAligned = alignCutsToMusicBeats(tl, 120);
    expect(beatAligned.beatGridSec[1]).toBe(0.5);
    expect(beatAligned.inspectedMoments.length).toBe(2);

    const speedRemapped = remapCuesForClipEdit(
      [{ id: "cue1", name: "破万", atSec: 4 }],
      { speedMultiplier: 2, anchorStartSec: 0 },
    );
    expect(speedRemapped[0].atSec).toBe(2);
  });

  it("#20 FR-31: 外部助手直连先弹窗并展示待改 diff 行，备份无密钥，移除无残留", () => {
    const conn = initAssistantDirectConnect(
      { endpoint: "http://127.0.0.1:4120", apiKey: "sk-secret", auth_token: "tok-123" },
      true,
    );
    expect(conn.firstConnectPrompted).toBe(true);
    expect(conn.config).not.toHaveProperty("apiKey");
    expect(conn.config).not.toHaveProperty("auth_token");

    const staged = stageDirectConnectWrite(conn, "start: 0", "start: 0.5");
    expect(staged.awaitingWriteConfirmation).toBe(true);
    expect(staged.pendingDiffLines.some((l) => l.prefix === "+")).toBe(true);

    const removed = removeDirectConnectConfig(staged);
    expect(removed.connected).toBe(false);
    expect(Object.keys(removed.config)).toHaveLength(0);
  });

  it("#21 FR-32: 从零写动效页先说方案、后移线索点，第一帧空白自动自检修正", () => {
    const tl = createBlankMotionProject("片头动效");
    const res = createMotionPageFromPrompt(
      tl,
      [{ id: "c1", name: "关键词", atSec: 3 }],
      "深色背景光点球 4 秒片头",
      4,
      { simulateBlankFrame0: true },
    );
    expect(res.planSummary).toContain("先确认方案");
    expect(res.frame0BlankDetected).toBe(true);
    expect(res.frame0AutoFixed).toBe(true);
    expect(res.pageHtml).toContain("window.renderFrame");
    expect(res.cues[0].atSec).toBe(7);
  });

  it("#22 FR-33: 出片前自查声明「先别改」时只出体检单，含音乐授权复核，不致命不拦截，选方案 C 复检", () => {
    const tl = createBlankMotionProject("自查测试");
    const minorReport = runPreExportHealthCheck(tl, {
      dryRunNoEdit: true,
      hasLeadingSilence: true,
      measuredPeakDb: -0.2,
      musicLicenseAudit: { exportAllowed: true },
    });
    expect(minorReport.mutatedTimeline).toBe(false);
    expect(minorReport.exportBlocked).toBe(false);
    expect(minorReport.options.map((o) => o.key)).toEqual(["A", "B", "C"]);

    const fixed = applyHealthCheckOptionC(minorReport);
    expect(fixed.recheckSummary).toContain("只动了声音");

    // Fatal music license violation blocks export (FR-M10)
    const fatalReport = runPreExportHealthCheck(tl, {
      dryRunNoEdit: true,
      musicLicenseAudit: { exportAllowed: false, reason: "C 级曲目禁止商用导出" },
    });
    expect(fatalReport.exportBlocked).toBe(true);
  });

  it("#23 FR-34: 「小改」档位只允许局部修改，禁止改动整片结构", () => {
    const guarded = enforceScopeTierGuard("小改", [
      { type: "local_text", description: "修改第 3 秒标题文字" },
      { type: "reorder_all", description: "重排全部镜头顺序" },
      { type: "replace_template", description: "更换整片模板" },
    ]);
    expect(guarded.allowed).toHaveLength(1);
    expect(guarded.blocked).toHaveLength(2);
  });
});

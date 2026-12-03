import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TimelineSchema, type MotionTimeline } from "../src/motion/schema";
import {
  applyMepBatch,
  buildMepContextForExternalAi,
  previewMepBatch,
} from "../src/shared/mepProtocol";
import {
  DIRECTOR_AGENTS,
  locateTimelineTargets,
  planDirectorPrompt,
} from "../src/shared/directorAgents";
import {
  MOTION_TEMPLATES,
  exportEdlFromTimeline,
  exportSrtFromTimeline,
  instantiateTemplate,
  parseMotionBundle,
  saveTimelineAsTemplate,
  serializeMotionBundle,
} from "../src/shared/motionTemplates";
import { buildQcAutoFixMepBatch, runTimelineQc } from "../src/shared/motionQc";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";
// @ts-expect-error untyped ESM script
import { createMcpHandler } from "../scripts/mcp_motion_server.mjs";

function baseTimeline(): MotionTimeline {
  return {
    version: "1.0",
    title: "ADu Director 功能验证工程",
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 12,
    theme: "apple-pro-dark",
    audioTracks: [],
    mediaTrack: [],
    subtitleTrack: [
      { id: "sub_1", start: 0, end: 2.5, text: "欢迎体验代码式 AI 导演" },
      { id: "sub_2", start: 2.6, end: 3.6, text: "嗯 啊 那个" },
      { id: "sub_3", start: 5.2, end: 8.0, text: "每一步修改都可预演与一步撤回" },
    ],
    motionTrack: [
      {
        id: "shot_01",
        label: "开场大字",
        start: 0,
        end: 4,
        component: "TitleHook",
        props: {
          title: "AI 导演工作台",
          subtitle: "代码级精度",
          highlight: "AI",
          badge: "OPENING",
          fontSize: 64,
          accentColor: "#0a84ff",
          highlightColor: "#ffd60a",
          shake: true,
        },
      },
      {
        id: "shot_02",
        label: "核心要点",
        start: 4,
        end: 8,
        component: "KeyPointCard",
        props: {
          index: "01",
          title: "MEP 确定性协议",
          description: "支持外部 AI 读写",
          icon: "sparkles",
          accentColor: "#30d158",
          glassOpacity: 0.72,
        },
      },
      {
        id: "shot_03",
        label: "金句收尾",
        start: 8,
        end: 12,
        component: "HighlightQuote",
        props: {
          quote: "让 AI 管执行，你只管表达",
          speaker: "ADu Studio",
          keywords: ["表达"],
          accentColor: "#ffd60a",
          fontSize: 44,
        },
      },
    ],
  };
}

describe("ADu Director parity: MEP protocol, multi-agent director, templates, and QC gate", () => {
  it("MEP protocol enforces optimistic baseRevision, validates edits, and produces audit receipts", () => {
    const tl = baseTimeline();

    // Stale baseRevision is rejected with conflict: true
    const conflict = previewMepBatch(tl, 3, {
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "director",
      reason: "过期写入测试",
      ops: [{ op: "setTheme", theme: "midnight-cyan" }],
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.conflict).toBe(true);

    // Valid atomic multi-op batch succeeds and creates audit receipt
    const { preview, receipt } = applyMepBatch(tl, 1, {
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "director",
      reason: "切换主题、改标题并配乐",
      ops: [
        { op: "setTheme", theme: "midnight-cyan" },
        { op: "patchClip", id: "shot_01", props: { title: "新版爆款开场" } },
        { op: "setBgm", presetId: "tech-pulse" },
      ],
    });
    expect(preview.ok).toBe(true);
    expect(preview.nextRevision).toBe(2);
    expect(preview.nextTimeline?.theme).toBe("midnight-cyan");
    expect((preview.nextTimeline?.motionTrack[0].props as any).title).toBe("新版爆款开场");
    expect(preview.nextTimeline?.audioTracks.some((a) => a.role === "bgm")).toBe(true);
    expect(receipt?.revision).toBe(2);
    expect(receipt?.changes).toHaveLength(3);
    expect(receipt?.beforeTimeline.theme).toBe("apple-pro-dark");

    // Overlapping edit is rejected atomically
    const overlap = previewMepBatch(tl, 1, {
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "editor",
      reason: "故意重叠",
      ops: [{ op: "patchClip", id: "shot_01", end: 6 }],
    });
    expect(overlap.ok).toBe(false);
    expect(overlap.error).toContain("冲突");

    // External AI context is clean and includes revision
    const ext = buildMepContextForExternalAi(tl, 5);
    expect(ext.context.revision).toBe(5);
    expect(ext.prompt).toContain('"baseRevision":5');
  });

  it("Multi-agent Director plans natural language into reviewable MEP batches and locates shots by text/color/timestamp", () => {
    expect(DIRECTOR_AGENTS).toHaveLength(5);
    const tl = baseTimeline();

    // Precision locator by timestamp, color, component, and subtitle text
    const byTime = locateTimelineTargets(tl, "00:05");
    expect(byTime.some((h) => h.id === "shot_02")).toBe(true);

    const byColor = locateTimelineTargets(tl, "绿");
    expect(byColor.some((h) => h.id === "shot_02")).toBe(true);

    const byText = locateTimelineTargets(tl, "一步撤回");
    expect(byText.some((h) => h.kind === "subtitle" && h.id === "sub_3")).toBe(true);

    // Natural language planning across multiple operations
    const planned = planDirectorPrompt({
      timeline: tl,
      revision: 1,
      agentRole: "director",
      prompt: "切换午夜青主题，去掉语气词和长停顿，配科技感 BGM 并磁力无缝衔接",
      selectedClipId: "shot_01",
    });
    expect(planned.batch).not.toBeNull();
    expect(planned.preview?.ok).toBe(true);
    expect(planned.preview?.nextTimeline?.theme).toBe("midnight-cyan");
    expect(planned.preview!.durationAfterSec).toBeLessThan(tl.durationSec);
    expect(
      planned.preview?.nextTimeline?.audioTracks.some((a) => a.role === "bgm"),
    ).toBe(true);
  });

  it("Reusable .motion templates instantiate schema-valid timelines and round-trip .motion bundles", () => {
    const tl = baseTimeline();
    expect(MOTION_TEMPLATES.length).toBeGreaterThanOrEqual(5);

    for (const tpl of MOTION_TEMPLATES) {
      const instantiated = instantiateTemplate(tl, tpl.id, "自定义科技主题", true);
      expect(TimelineSchema.safeParse(instantiated).success).toBe(true);
      expect(instantiated.audioTracks.some((a) => a.role === "bgm")).toBe(true);
    }

    const serialized = serializeMotionBundle(tl, 7);
    const parsed = parseMotionBundle(serialized);
    expect(parsed.ok).toBe(true);
    expect(parsed.timeline?.title).toBe(tl.title);

    const bad = parseMotionBundle("{not-valid-json");
    expect(bad.ok).toBe(false);
  });

  it("Pre-export QC gate detects overlaps/gaps/clipping/blob assets and 1-click Auto-Fix clears blockers", () => {
    const risky = baseTimeline();
    // Create overlap blocker + gap + clipping volume + blob warning
    risky.motionTrack[0].end = 5.5; // overlaps shot_02 (4..8)
    risky.motionTrack[2].start = 9.0; // 1.0s black gap after shot_02 (8..9)
    risky.audioTracks = [
      {
        id: "bgm_loud",
        src: "/__motion/bgm/tech-pulse?duration=12",
        role: "bgm",
        start: 0,
        end: 12,
        volume: 1.8,
        lufsTarget: -16,
      },
      {
        id: "aud_blob",
        src: "blob:http://localhost/temp-audio",
        role: "voice",
        start: 0,
        end: 4,
        volume: 1.0,
        lufsTarget: -16,
      },
    ];

    const report = runTimelineQc(risky);
    expect(report.canExportSafely).toBe(false);
    expect(report.blockers).toBeGreaterThanOrEqual(1);
    expect(report.findings.some((f) => f.category === "black_gap")).toBe(true);
    expect(report.findings.some((f) => f.category === "audio_level")).toBe(true);
    expect(report.findings.some((f) => f.category === "asset_safety")).toBe(true);

    // 1-click auto-fix MEP batch resolves overlap, gap, and loud volume
    const fixBatch = buildQcAutoFixMepBatch(risky, 1, report);
    expect(fixBatch).not.toBeNull();
    const applied = applyMepBatch(risky, 1, fixBatch);
    expect(applied.preview.ok).toBe(true);

    const afterReport = runTimelineQc(applied.preview.nextTimeline!);
    expect(afterReport.canExportSafely).toBe(true);
    expect(afterReport.blockers).toBe(0);
    expect(afterReport.findings.some((f) => f.category === "black_gap")).toBe(false);
    expect(afterReport.findings.some((f) => f.category === "audio_level")).toBe(false);
  });

  it("MotionWorkspaceService persists MEP audit receipts, enforces conflict checks, rolls back cleanly, and runs MCP QC", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adu-director-srv-"));
    const seed = path.join(tmp, "seed.json");
    fs.writeFileSync(seed, JSON.stringify(baseTimeline(), null, 2));

    const svc = new MotionWorkspaceService(tmp, seed);
    const ctx = await svc.getMepContext();
    expect(ctx.revision).toBe(1);

    const applied = await svc.applyMep({
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "art",
      reason: "切换极简浅色风格",
      ops: [{ op: "setTheme", theme: "editorial-light" }],
    });
    expect(applied.ok).toBe(true);
    expect(applied.revision).toBe(2);

    // Stale revision 1 now fails with conflict
    const stale = await svc.applyMep({
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "art",
      reason: "重复提交旧版本",
      ops: [{ op: "setTheme", theme: "liquid-glass" }],
    });
    expect(stale.ok).toBe(false);
    expect(stale.preview?.conflict).toBe(true);

    // Roll back receipt -> restores apple-pro-dark
    const rolled = await svc.rollbackAuditReceipt(applied.receipt!.id);
    expect(rolled.ok).toBe(true);
    expect(rolled.timeline.theme).toBe("apple-pro-dark");
    expect(rolled.revision).toBe(3);

    // Server QC check
    const qc = await svc.runQc();
    expect(qc.canExportSafely).toBe(true);

    // MCP run_qc tool
    const mcp = createMcpHandler({
      timelinePath: svc.timelinePath,
      historyDir: svc.historyDir,
      cacheDir: path.join(tmp, "cache"),
    });
    const mcpQc = await mcp({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "run_qc" },
    });
    const parsedMcpQc = JSON.parse(mcpQc.result.content[0].text);
    expect(parsedMcpQc.canExportSafely).toBe(true);
  });

  it("PRD P0 acceptance: track lock rejects conflicting batch (F03), scoped 2–5s caption edit (F04), save-as-template strips footage (F08), SRT/EDL export & intentional black frame (F10)", () => {
    const tl = baseTimeline();

    // F03/F04: Locked track rejects conflicting MEP batch with clear cause
    const lockedTl: MotionTimeline = {
      ...tl,
      lockedTracks: { motion: true, media: false, subtitle: false, audio: false },
    };
    const lockRejected = previewMepBatch(lockedTl, 1, {
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "editor",
      reason: "尝试修改锁定动效轨",
      ops: [{ op: "patchClip", id: "shot_01", props: { title: "应被拒绝" } }],
    });
    expect(lockRejected.ok).toBe(false);
    expect(lockRejected.error).toContain("锁定");

    // F04: Scoped caption edit between seconds 2 and 5 targets sub_2 and sets focusSec
    const scopedPlan = planDirectorPrompt({
      timeline: tl,
      revision: 1,
      agentRole: "script",
      prompt: "把第 2–5 秒的字幕改为「精准修正后的口播字幕」",
      scope: "range",
      rangeStartSec: 2,
      rangeEndSec: 5,
    });
    expect(scopedPlan.preview?.ok).toBe(true);
    expect(scopedPlan.focusSec).toBeCloseTo(2.6, 1);
    const updatedSub = scopedPlan.preview?.nextTimeline?.subtitleTrack.find(
      (s) => s.id === "sub_2",
    );
    expect(updatedSub?.text).toBe("精准修正后的口播字幕");

    // F08: Save-as-template excludes source footage & private scripts while preserving style rules
    const withFootage: MotionTimeline = {
      ...tl,
      mediaTrack: [
        {
          id: "priv_vid",
          type: "video",
          src: "/__motion/media/private_talking_head.mp4",
          start: 0,
          end: 12,
          opacity: 1,
        },
      ],
    };
    const saved = saveTimelineAsTemplate(withFootage, "科技口播模板", 2);
    const parsedTpl = parseMotionBundle(saved.bundleJson);
    expect(parsedTpl.ok).toBe(true);
    expect(parsedTpl.timeline?.mediaTrack).toHaveLength(0);
    expect(parsedTpl.timeline?.subtitleTrack).toHaveLength(0);
    expect(parsedTpl.timeline?.motionTrack).toHaveLength(3);
    expect(saved.excludedItems.length).toBeGreaterThanOrEqual(2);

    // F10: SRT & EDL 2.0 exports + marking intentional black frame clears gap warning
    const srt = exportSrtFromTimeline(tl);
    expect(srt).toContain("00:00:00,000 --> 00:00:02,500");
    expect(srt).toContain("欢迎体验代码式 AI 导演");

    const edl = JSON.parse(exportEdlFromTimeline({ ...tl, hideMotionLayer: true }));
    expect(edl.edlVersion).toBe("2.0");
    expect(edl.tracks.motion).toHaveLength(0); // hidden motion layer excluded from export!
    expect(edl.tracks.subtitles).toHaveLength(3);

    const gapped = baseTimeline();
    gapped.motionTrack[2].start = 9.0; // gap 8..9s
    const qcBefore = runTimelineQc(gapped);
    const gapFinding = qcBefore.findings.find((f) => f.category === "black_gap");
    expect(gapFinding).toBeDefined();
    const qcAfterMark = runTimelineQc({
      ...gapped,
      ignoredQcGapIds: [gapFinding!.id],
    });
    expect(qcAfterMark.findings.some((f) => f.category === "black_gap")).toBe(false);
  });
});

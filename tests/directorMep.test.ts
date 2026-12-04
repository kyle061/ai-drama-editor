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
  directorBatchScopeError,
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
import { closeGapInTimeline } from "../src/motion/timelineActions";
import { mepFollowSteps } from "../src/motion/mepFollow";
// @ts-expect-error untyped ESM script
import { buildAudioFilterGraph } from "../scripts/render_video.mjs";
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
  it("closes one picture gap while preserving downstream source times and protecting occupied ranges", () => {
    const timeline = TimelineSchema.parse({
      ...baseTimeline(), durationSec: 5, motionTrack: [],
      mediaTrack: [
        { id: "head", type: "video", src: "/__motion/media/head.mp4", start: 0, end: 2 },
        { id: "tail", type: "video", src: "/__motion/media/tail.mp4", start: 2.4, end: 5, sourceStart: 1.25 },
      ],
      audioTracks: [
        { id: "tail-voice", linkedMediaId: "tail", src: "/__motion/media/tail.mp4", start: 2.4, end: 5, sourceStart: 1.25 },
        { id: "bed", role: "bgm", src: "/__motion/media/bed.wav", start: 0, end: 5, fadeOutSec: .4 },
      ],
      subtitleTrack: [{ id: "caption", text: "开场", start: 2.5, end: 2.9, words: [{ text: "开场", start: 2.5, end: 2.9 }] }],
      mixGainRanges: [{ start: 2.6, end: 2.8, decibels: -4 }],
    });
    const result = closeGapInTimeline(timeline, 2, 2.4, "media");
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.timeline.durationSec).toBe(4.6);
    expect(result.timeline.mediaTrack[1]).toMatchObject({ id: "tail", start: 2, end: 4.6, sourceStart: 1.25 });
    expect(result.timeline.audioTracks[0]).toMatchObject({ linkedMediaId: "tail", start: 2, end: 4.6, sourceStart: 1.25 });
    expect(result.timeline.audioTracks[1]).toMatchObject({ start: 0, end: 4.6, fadeOutSec: .4 });
    expect(result.timeline.subtitleTrack[0].words).toEqual([{ text: "开场", start: 2.1, end: 2.5 }]);
    expect(result.timeline.mixGainRanges).toEqual([{ start: 2.2, end: 2.4, decibels: -4 }]);
    expect(TimelineSchema.safeParse(result.timeline).success).toBe(true);
    expect(closeGapInTimeline(timeline, 2.1, 2.4, "media").ok).toBe(false);
    expect(closeGapInTimeline(TimelineSchema.parse({ ...timeline, lockedTracks: { audio: true } }), 2, 2.4, "media").ok).toBe(false);
    expect(closeGapInTimeline({ ...timeline, subtitleTrack: [{ id: "overlap", text: "保留此句", start: 1.8, end: 2.2 }] }, 2, 2.4, "media").ok).toBe(false);
  });

  it("locates a saved split by its actual right-hand clip and marks a removed cue at its old time", () => {
    const timeline = TimelineSchema.parse({
      ...baseTimeline(),
      mediaTrack: [{ id: "video", type: "video", src: "/__motion/media/fixture.mp4", start: 3, end: 11, sourceStart: 1 }],
      audioTracks: [{ id: "score", role: "bgm", src: "/__motion/bgm/warm-story?duration=10", start: 2, end: 10 }],
    });
    const ops = [
      { op: "patchClip", id: "shot_01", props: { title: "开场新标题" } },
      { op: "trimClip", track: "media", id: "video", start: 3, end: 9, magnetic: false },
      { op: "splitClip", track: "media", id: "video", atSec: 6 },
      { op: "removeSubtitle", id: "sub_2" },
      { op: "setAudioVolume", id: "score", volume: 0.25 },
    ] as const;
    const { preview, receipt } = applyMepBatch(timeline, 3, {
      baseRevision: 3, reason: "验证已保存改动的轨道位置", ops,
    });
    if (!receipt || !preview.nextTimeline) throw new Error(preview.error);
    const steps = mepFollowSteps(receipt, preview.nextTimeline, [...ops]);
    expect(steps.map(({ track, targetId, atSec }) => [track, targetId, atSec])).toEqual([
      ["motion", "shot_01", 0],
      ["media", undefined, 9],
      ["media", preview.nextTimeline.mediaTrack[1].id, 6],
      ["subtitle", undefined, 2.6],
      ["audio", "score", 2],
    ]);
    expect(new Set(steps.map(({ color }) => color)).size).toBe(4);
  });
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

  it("targets the selected media clip without changing overlapping motion or adjacent footage", () => {
    const timeline = baseTimeline();
    timeline.mediaTrack = [
      { id: "media_demo", type: "video", label: "演示实拍", src: "/demo.mp4", start: 4, end: 8, sourceStart: 3, opacity: 1 },
      { id: "media_end", type: "video", src: "/end.mp4", start: 8, end: 12, sourceStart: 0, opacity: 1 },
    ];
    const runSelected = (prompt: string, selectedClipId = "media_demo") =>
      planDirectorPrompt({ timeline, revision: 1, agentRole: "editor", prompt, scope: "clip", selectedClipId });

    expect(locateTimelineTargets(timeline, "00:05").map((hit) => hit.id)).toContain("media_demo");
    const split = runSelected("在 5.5 秒处分割选中片段");
    expect(split.batch?.ops).toEqual([{ op: "splitClip", track: "media", id: "media_demo", atSec: 5.5 }]);
    expect(split.preview?.nextTimeline?.motionTrack).toEqual(timeline.motionTrack);
    expect(split.preview?.nextTimeline?.mediaTrack[1]).toMatchObject({ start: 5.5, end: 8, sourceStart: 4.5 });
    expect(split.preview?.nextTimeline?.mediaTrack[2]).toMatchObject({ id: "media_end", start: 8 });
    expect(runSelected("在 2 秒处分割选中片段").batch).toBeNull();
    expect(runSelected("删除选中片段", "missing").batch).toBeNull();

    const trim = runSelected("把选中片段裁剪为 5–7 秒");
    expect(trim.preview?.nextTimeline?.mediaTrack[0]).toMatchObject({ start: 5, end: 7, sourceStart: 4 });
    expect(trim.preview?.nextTimeline?.mediaTrack[1]).toMatchObject({ id: "media_end", start: 8 });

    const caption = runSelected("把选中片段内字幕改为「修正字幕」");
    expect(caption.batch?.ops).toEqual([{ op: "patchSubtitle", id: "sub_3", text: "修正字幕" }]);
    expect(caption.preview?.nextTimeline?.motionTrack).toEqual(timeline.motionTrack);
    expect(caption.preview?.nextTimeline?.mediaTrack).toEqual(timeline.mediaTrack);
  });

  it("rejects provider operations that escape the selected clip or explicit time range", async () => {
    const timeline = baseTimeline();
    const selection = { scope: "clip" as const, selectedClipId: "shot_02" };
    const batch = {
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "editor",
      reason: "验证选段边界",
    };
    const check = (op: object) => directorBatchScopeError(timeline, selection, { ...batch, ops: [op] });
    expect(check({ op: "setTheme", theme: "midnight-cyan" })).toContain("作用范围");
    expect(check({ op: "patchClip", id: "shot_01", end: 2 })).toContain("作用范围");
    expect(check({ op: "trimClip", id: "shot_02", start: 4, end: 7 })).toContain("作用范围");
    expect(check({ op: "trimClip", id: "shot_02", start: 4, end: 7, magnetic: false })).toBeUndefined();
    expect(check({ op: "patchSubtitle", id: "sub_3", end: 8.5 })).toContain("作用范围");

    const scoped = planDirectorPrompt({
      timeline,
      revision: 1,
      agentRole: "script",
      prompt: "把第 2–5 秒的字幕改为「范围内修改」",
      scope: "range",
      rangeStartSec: 2,
      rangeEndSec: 5,
    });
    expect(scoped.batch?.ops).toEqual([{ op: "patchSubtitle", id: "sub_2", text: "范围内修改" }]);
    expect(scoped.preview?.nextTimeline?.motionTrack).toEqual(timeline.motionTrack);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "director-scoped-"));
    try {
      const seed = path.join(tmp, "seed.json");
      fs.writeFileSync(seed, JSON.stringify(timeline));
      const service = new MotionWorkspaceService(tmp, seed, {
        aiGateway: {
          textTaskStatus: () => ({ ready: true }),
          speechTaskStatus: () => ({ ready: false }),
          transcribe: async () => ({ segments: [] }),
          chat: async () => JSON.stringify({
            summary: "切换全局主题",
            batch: { ...batch, ops: [{ op: "setTheme", theme: "midnight-cyan" }] },
          }),
        },
      });
      const proposal = await service.handleDirectorChat({
        prompt: "只调整当前镜头",
        scope: "clip",
        targetClipId: "shot_02",
      });
      expect(proposal).toMatchObject({ ok: false, batch: null, preview: null });
      expect(proposal.summary).toContain("作用范围");
      expect((await service.readTimeline()).timeline.theme).toBe(timeline.theme);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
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

    const reviewed = await svc.readTimeline();
    await svc.writeTimeline({ ...reviewed.timeline, title: "审阅后手工改标题" });
    const changed = await svc.readTimeline();
    const rejected = await svc.applyMep({
      baseRevision: 1,
      reason: "在旧时间线上审阅的风格改动",
      ops: [{ op: "setTheme", theme: "editorial-light" }],
    }, reviewed.tag);
    expect(rejected.preview?.conflict).toBe(true);
    expect(await svc.readTimeline()).toEqual(changed);
    expect((await svc.listAuditReceipts()).revision).toBe(1);

    const applied = await svc.applyMep({
      protocolVersion: "mep/1.0",
      baseRevision: 1,
      agentRole: "art",
      reason: "切换极简浅色风格",
      ops: [{ op: "setTheme", theme: "editorial-light" }],
    }, changed.tag);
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

  it("PRD F03/F06/F07/F09 acceptance: gap closure shifts linked subtitles by exact duration, locked subtitle rejects gap close, word anchor '破万' follows +4s intro, and audio fades render in FFmpeg", () => {
    // F03: Leave a 1.5s gap (4.0..5.5), close gap -> subsequent clips AND subtitles shift earlier by exactly 1.5s
    const tl = baseTimeline();
    tl.motionTrack[1].start = 5.5;
    tl.motionTrack[1].end = 9.5;
    tl.motionTrack[2].start = 9.5;
    tl.motionTrack[2].end = 13.5;
    tl.subtitleTrack[2].start = 6.0;
    tl.subtitleTrack[2].end = 8.5;

    const closed = closeGapInTimeline(tl, 4.0, 5.5);
    expect(closed.ok).toBe(true);
    if (closed.ok) {
      expect(closed.shiftedSec).toBe(1.5);
      expect(closed.timeline.motionTrack[1].start).toBe(4.0);
      expect(closed.timeline.subtitleTrack[2].start).toBe(4.5);
      expect(closed.timeline.subtitleTrack[2].end).toBe(7.0);
    }

    // F03: Locked subtitle track rejects gap close
    const lockedSub = closeGapInTimeline(
      {
        ...tl,
        lockedTracks: { motion: false, media: false, subtitle: true, audio: false },
      },
      4.0,
      5.5,
    );
    expect(lockedSub.ok).toBe(false);

    // F09: A subtitle shift carries the original time of each spoken word.
    const anchoredTl = baseTimeline();
    anchoredTl.subtitleTrack = [{
      id: "s_main",
      start: 2,
      end: 5,
      text: "今天播放量正式破万啦",
      words: [
        { text: "今天播放量正式", start: 2, end: 3 },
        { text: "破万", start: 3, end: 3.6 },
      ],
    }];
    const moved = previewMepBatch(anchoredTl, 1, {
      baseRevision: 1,
      reason: "字幕后移四秒",
      ops: [{ op: "patchSubtitle", id: "s_main", start: 6, end: 9 }],
    });
    expect(moved.nextTimeline?.subtitleTrack[0]?.words?.[1]?.start).toBe(7);

    // F06: Audio fadeInSec and fadeOutSec emit FFmpeg afade filters
    const fadeGraph = buildAudioFilterGraph([
      {
        file: "music.wav",
        role: "bgm",
        delayMs: 0,
        durationSec: 10,
        fadeInSec: 1.2,
        fadeOutSec: 1.8,
        volume: 0.3,
      },
    ]);
    expect(fadeGraph).toContain("afade=t=in:st=0:d=1.200");
    expect(fadeGraph).toContain("afade=t=out:st=8.200:d=1.800");
  });
});

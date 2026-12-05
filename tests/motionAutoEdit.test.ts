import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeTranscriptSegments,
  computeRoughCut,
} from "../src/shared/motionRoughCut";
import {
  computeMagneticSnap,
  magneticMoveAndJoin,
  packClipsSeamlessly,
} from "../src/shared/motionMagnetic";
import {
  applyAiVideoPlan,
  buildAiVideoPlan,
  buildVideoAnalysisFromMeta,
} from "../src/shared/aiVideoPlanner";
import {
  BGM_LIBRARY,
  applyBgmToTimeline,
  recommendBgmForTimeline,
} from "../src/shared/bgmLibrary";
import {
  MotionWorkspaceService,
  isPrivateIpAddress,
  isSafePublicAudioUrl,
  normalizeOpenverseAudioResults,
  parseSrtTime,
} from "../src/server/motionWorkspace";
import { autoAlignTimeline, TimelineSchema, type MotionTimeline } from "../src/motion/schema";
import {
  deleteMediaClip,
  deleteMotionClip,
  moveClipWithLinkedSubtitles,
  moveMediaClip,
  packAllTracks,
  splitMediaClip,
  trimMediaClip,
  updateMotionClipInTimeline,
} from "../src/motion/timelineActions";

import { createVideoOriginalAudio } from "../src/motion/linkedAudio";
import { applyMepBatch, undoSingleMepOp } from "../src/shared/mepProtocol";

// @ts-expect-error untyped ESM script
import { createMcpHandler } from "../scripts/mcp_motion_server.mjs";
// @ts-expect-error untyped ESM script
import { buildPartialRenderPlan, buildConcatFfmpegArgs } from "../scripts/partial_render.mjs";
// @ts-expect-error untyped ESM script
import { buildAudioFilterGraph } from "../scripts/render_video.mjs";
// @ts-expect-error untyped ESM script
import { parseVolumeDetect, parseBlackDetect, evaluateQcMetrics } from "../scripts/qc_verify.mjs";

function sampleTimeline(): MotionTimeline {
  return {
    version: "1.0",
    title: "AI 自动剪辑测试工程",
    width: 1080,
    height: 1920,
    fps: 30,
    durationSec: 12,
    theme: "apple-pro-dark",
    audioTracks: [],
    mediaTrack: [],
    subtitleTrack: [
      { id: "sub_1", start: 0, end: 2.5, text: "大家好欢迎回来" },
      { id: "sub_2", start: 2.6, end: 3.6, text: "嗯 啊 那个" },
      { id: "sub_3", start: 5.2, end: 8.0, text: "今天我们聊 AI 自动剪辑" },
    ],
    motionTrack: [
      {
        id: "shot_01",
        label: "开场",
        start: 0,
        end: 4,
        component: "TitleHook",
        props: {
          title: "AI 自动剪辑",
          subtitle: "桌面工程",
          highlight: "AI",
          badge: "DEMO",
          fontSize: 64,
          accentColor: "#0a84ff",
          highlightColor: "#ffd60a",
          shake: true,
        },
      },
      {
        id: "shot_02",
        label: "重点卡片",
        start: 4,
        end: 8,
        component: "KeyPointCard",
        props: {
          index: "01",
          title: "局部增量渲染",
          description: "仅重渲染变更片段",
          icon: "sparkles",
          accentColor: "#64d2ff",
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
          quote: "代码即剪辑",
          speaker: "AI Studio",
          keywords: ["代码"],
          accentColor: "#ffd60a",
          fontSize: 44,
        },
      },
    ],
  };
}

describe("AI automatic video editing refinements (P0–P4)", () => {
  it("P0: MCP server handles initialize, incremental patch_clip, validation, and snapshot rollback", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "motion-mcp-"));
    const timelinePath = path.join(tmp, "timeline.json");
    const historyDir = path.join(tmp, "history");
    const cacheDir = path.join(tmp, "cache");
    fs.writeFileSync(timelinePath, JSON.stringify(sampleTimeline(), null, 2));

    const handle = createMcpHandler({ timelinePath, historyDir, cacheDir });

    const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(init.result.serverInfo.name).toBe("ai-drama-editor-motion-mcp");

    const tools = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(tools.result.tools.map((t: any) => t.name)).toContain("patch_clip");

    const patch = await handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "patch_clip",
        arguments: { id: "shot_01", props: { title: "新标题" } },
      },
    });
    expect(patch.result.isError).toBeUndefined();
    const updated = JSON.parse(fs.readFileSync(timelinePath, "utf8"));
    expect(updated.motionTrack[0].props.title).toBe("新标题");
    expect(updated.motionTrack[1].props.title).toBe("局部增量渲染");

    // Reject overlapping patch
    const badPatch = await handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "patch_clip",
        arguments: { id: "shot_01", end: 6 },
      },
    });
    expect(badPatch.result.isError).toBe(true);

    // Roll back to pre-patch snapshot
    const snaps = await handle({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_snapshots" },
    });
    const snapList = JSON.parse(snaps.result.content[0].text).snapshots;
    expect(snapList.length).toBeGreaterThanOrEqual(1);

    await handle({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "restore_snapshot", arguments: { id: snapList[0].id } },
    });
    const restored = JSON.parse(fs.readFileSync(timelinePath, "utf8"));
    expect(restored.motionTrack[0].props.title).toBe("AI 自动剪辑");
  });

  it("P1: partial render cache detects cached vs dirty segments and generates lossless concat args", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "motion-cache-"));
    const tl = sampleTimeline();
    const initialPlan = buildPartialRenderPlan(tl, tmp);
    expect(initialPlan.dirtyCount).toBe(3);
    expect(initialPlan.cachedCount).toBe(0);

    // Simulate all 3 segments rendered to cache
    for (const seg of initialPlan.segments) {
      fs.writeFileSync(seg.cacheFile, "mock-mp4-bytes");
    }

    // Mutate only shot_02
    const modified = sampleTimeline();
    (modified.motionTrack[1] as any).props.title = "仅改这一段";
    const nextPlan = buildPartialRenderPlan(modified, tmp);
    expect(nextPlan.cachedCount).toBe(2);
    expect(nextPlan.dirtyCount).toBe(1);
    expect(nextPlan.segments.find((s: any) => s.id === "shot_02").status).toBe("dirty");

    const concatArgs = buildConcatFfmpegArgs({
      concatFile: path.join(tmp, "concat.txt"),
      outPath: path.join(tmp, "out.mp4"),
    });
    expect(concatArgs).toContain("-c");
    expect(concatArgs).toContain("copy");
  });

  it("P2: FFmpeg audio filtergraph builds sidechain ducking, voice cleanup, and -16 LUFS loudnorm", () => {
    const graph = buildAudioFilterGraph(
      [
        { file: "vo.wav", role: "voice", delayMs: 0, volume: 1 },
        { file: "bgm.mp3", role: "bgm", delayMs: 0, volume: 0.35 },
        { file: "whoosh.wav", role: "sfx", delayMs: 4000, volume: 0.85 },
      ],
      { ducking: true, voiceEnhance: true },
    );
    expect(graph).toContain("highpass=f=80,afftdn=nf=-25");
    expect(graph).toContain("asplit=2[vo_main][vo_sc0]");
    expect(graph).toContain("sidechaincompress=");
    expect(graph).toContain("loudnorm=I=-16:TP=-1.5:LRA=11[aout]");
  });

  it("P3: text-based rough cut detects fillers/pauses and ripples timeline cleanly", () => {
    const tl = sampleTimeline();
    const analyzed = analyzeTranscriptSegments(tl, 0.8);
    expect(analyzed[1].isPureFiller).toBe(true);
    expect(analyzed[1].fillers.length).toBeGreaterThanOrEqual(2);
    expect(analyzed[2].hasLongPause).toBe(true);

    const cut = computeRoughCut(tl, new Set(["sub_2"]), {
      trimLongPauses: true,
      pauseThresholdSec: 0.8,
      maxPauseSec: 0.35,
    });
    expect(cut.removedCount).toBe(1);
    expect(cut.savedSec).toBeGreaterThan(1.5);
    expect(cut.nextTimeline.subtitleTrack.map((s) => s.id)).toEqual([
      "sub_1",
      "sub_3",
    ]);
    // Verify no overlaps in rippled motion track
    for (let i = 1; i < cut.nextTimeline.motionTrack.length; i++) {
      expect(cut.nextTimeline.motionTrack[i].start).toBeGreaterThanOrEqual(
        cut.nextTimeline.motionTrack[i - 1].end - 0.001,
      );
    }
  });

  it("P4: QC verifier parses volumedetect/blackdetect and flags mismatches", () => {
    const vol = parseVolumeDetect(
      "mean_volume: -16.4 dB\nmax_volume: -0.1 dB\n",
    );
    expect(vol.meanVolumeDb).toBe(-16.4);
    expect(vol.maxVolumeDb).toBe(-0.1);

    const blacks = parseBlackDetect(
      "[blackdetect] black_start:1.2 black_end:2.0 black_duration:0.8",
    );
    expect(blacks).toHaveLength(1);

    const report = evaluateQcMetrics({
      timeline: sampleTimeline(),
      probe: { width: 1080, height: 1920, durationSec: 12.1 },
      audioStats: vol,
      blackSegments: blacks,
    });
    expect(report.passed).toBe(true);
    expect(report.warnings.length).toBe(2);

    const failed = evaluateQcMetrics({
      timeline: sampleTimeline(),
      probe: { width: 1920, height: 1080, durationSec: 5.0 },
    });
    expect(failed.passed).toBe(false);
    expect(failed.errors.length).toBe(2);
  });

  it("Magnetic timeline snaps leading/trailing edges and packs reordered clips seamlessly with zero gaps", () => {
    const tl = sampleTimeline();
    // Trailing edge of a 3s clip dragged to 1.2s (end=4.2s) snaps to shot_02 start (4.0s => start=1.0s)
    const snap = computeMagneticSnap(1.2, 3, [tl.motionTrack[1]], 99, 0.35);
    expect(snap.snappedStart).toBe(1);
    expect(snap.guideSec).toBe(4);
    expect(snap.snappedEdge).toBe("end");

    // Dragging shot_03 (8..12s) to the front (0.2s) reorders to [shot_03, shot_01, shot_02] with 0 gaps
    const joined = magneticMoveAndJoin(tl.motionTrack, "shot_03", 0.2);
    expect(joined.map((c) => c.id)).toEqual(["shot_03", "shot_01", "shot_02"]);
    expect(joined[0].start).toBe(0);
    expect(joined[0].end).toBe(4);
    expect(joined[1].start).toBe(4);
    expect(joined[1].end).toBe(8);
    expect(joined[2].start).toBe(8);
    expect(joined[2].end).toBe(12);

    // Packing gapped clips closes all holes seamlessly
    const gapped = [
      { ...tl.motionTrack[0], start: 1.5, end: 4.5 },
      { ...tl.motionTrack[1], start: 7.0, end: 10.0 },
    ];
    const packed = packClipsSeamlessly(gapped);
    expect(packed[0].start).toBe(0);
    expect(packed[0].end).toBe(3);
    expect(packed[1].start).toBe(3);
    expect(packed[1].end).toBe(6);
  });

  it("measured workbench cuts align source video and audio and retain editable tech overlays", () => {
    const analysis = buildVideoAnalysisFromMeta({
      name: "demo_tech.mp4",
      src: "/media/demo_tech.mp4",
      durationSec: 15.0,
      width: 1080,
      height: 1920,
      hasAudio: true,
      detectedSilences: [{ start: 0, end: 0.8 }, { start: 4, end: 5 }, { start: 10, end: 11 }],
      detectedSceneCuts: [3, 8],
    });
    expect(analysis.silentRanges.length).toBeGreaterThanOrEqual(2);
    expect(analysis.sceneCuts.length).toBeGreaterThanOrEqual(2);

    const plan = buildAiVideoPlan(analysis, "快节奏科技口播");
    expect(plan.steps).toHaveLength(4);
    expect(plan.estimatedDurationSec).toBeLessThan(plan.originalDurationSec);

    const executed = applyAiVideoPlan(sampleTimeline(), analysis, plan);
    expect(executed.mediaTrack.length).toBeGreaterThanOrEqual(2);
    // Verify mediaTrack clips are magnetically packed with 0 gaps
    expect(executed.mediaTrack[0].start).toBe(0);
    for (let i = 1; i < executed.mediaTrack.length; i++) {
      expect(executed.mediaTrack[i].start).toBeCloseTo(
        executed.mediaTrack[i - 1].end,
        2,
      );
    }
    expect(executed.motionTrack.some((c) => c.component === "TechFlowDiagram")).toBe(true);
    expect(executed.audioTracks.filter((track) => track.role === "voice").map(({ start, end, src, sourceStart }) => ({ start, end, src, sourceStart }))).toEqual(
      executed.mediaTrack.map(({ start, end, src, sourceStart }) => ({ start, end, src, sourceStart })),
    );
  });

  it("keeps original audio attached through edits and migrates existing automatic rough cuts", () => {
    const video = { id: "vid_1_fixture", type: "video" as const, src: "/source.mp4", start: 0, end: 8, sourceStart: 2, opacity: 1 };
    const legacy = createVideoOriginalAudio(video);
    delete legacy.linkedMediaId;
    const original = { ...legacy, volume: 0.7, fadeInSec: 0.5, fadeOutSec: 0.25 };
    const narration = { ...legacy, id: "independent", label: "旁白" };
    const timeline = { ...sampleTimeline(), mediaTrack: [video], audioTracks: [original, narration] };

    const split = splitMediaClip(timeline, video, 3)!;
    const [left, right] = split.mediaTrack;
    expect(split.audioTracks).toEqual([
      expect.objectContaining({ linkedMediaId: left.id, start: 0, end: 3, sourceStart: 2, volume: 0.7, fadeInSec: 0.5, fadeOutSec: 0 }),
      expect.objectContaining({ linkedMediaId: right.id, start: 3, end: 8, sourceStart: 5, volume: 0.7, fadeInSec: 0, fadeOutSec: 0.25 }),
      narration,
    ]);
    const trimmed = trimMediaClip(split, right.id, 4, 7, false)!;
    expect(trimmed.audioTracks[1]).toMatchObject({ start: 4, end: 7, sourceStart: 6 });
    const moved = moveClipWithLinkedSubtitles(trimmed, "media", right.id, 5, false);
    expect(moved.ok && moved.timeline.audioTracks[1]).toMatchObject({ start: 5, end: 8, sourceStart: 6 });
    const packed = packAllTracks(trimmed);
    expect(packed.audioTracks[1]).toMatchObject({ start: 3, end: 6, sourceStart: 6 });
    const removed = deleteMediaClip(packed, left.id, false);
    expect(removed.audioTracks).toHaveLength(2);
    expect(removed.audioTracks[0]).toMatchObject({ linkedMediaId: right.id, start: 3, sourceStart: 6 });
    const ripple = deleteMediaClip(packed, left.id, true);
    expect(ripple.audioTracks[0]).toMatchObject({ linkedMediaId: right.id, start: 0, end: 3, sourceStart: 6 });
    expect(ripple.audioTracks[1]).toBe(narration);
    expect(TimelineSchema.safeParse(ripple).success).toBe(true);
    expect(TimelineSchema.safeParse({ ...ripple, mediaTrack: [] }).success).toBe(false);
  });

  it("validates audio locks and updates source ranges for ripple, beat snaps and MEP undo", () => {
    const a = { id: "vid_a", type: "video" as const, src: "/source.mp4", start: 0, end: 4, sourceStart: 2, opacity: 1 };
    const b = { ...a, id: "vid_b", start: 4, end: 8, sourceStart: 6 };
    const timeline = { ...sampleTimeline(), mediaTrack: [a, b], audioTracks: [createVideoOriginalAudio(a), createVideoOriginalAudio(b)] };
    const bgm = { id: "music", src: "/music.wav", role: "bgm" as const, start: 0, end: 8, volume: 1, lufsTarget: -16 };
    const atSec = Math.round(4.18 * timeline.fps) / timeline.fps;
    const snapped = applyMepBatch({ ...timeline, audioTracks: [...timeline.audioTracks, bgm] }, 1, {
      baseRevision: 1, reason: "measured beat",
      ops: [{
        op: "snapBeatCuts",
        cuts: [{ track: "media", leftId: a.id, rightId: b.id, fromSec: 4, atSec, beatSec: 4.18 }],
        grid: { audioId: bgm.id, src: bgm.src, bpm: 120, beats: [4.18] },
        sourceHashes: { music: "1".repeat(64) },
        expiresAt: 1000, signature: "0".repeat(64),
      }],
    }).preview.nextTimeline!;
    expect(snapped.audioTracks[1]).toMatchObject({ start: atSec, end: 8, sourceStart: 6 + atSec - 4 });
    const overlap = moveMediaClip(timeline, b.id, 3, false);
    expect(autoAlignTimeline(overlap).audioTracks[1]).toMatchObject({ start: 4, end: 8, sourceStart: 6 });
    const rough = computeRoughCut(timeline, new Set(["sub_2"])).nextTimeline;
    expect(TimelineSchema.safeParse(rough).success).toBe(true);
    expect(rough.audioTracks.map((track) => track.linkedMediaId)).toEqual(rough.mediaTrack.map((clip) => clip.id));

    const locked = { ...timeline, lockedTracks: { audio: true, media: false, motion: false, subtitle: false } };
    expect(() => splitMediaClip(locked, a, 2)).toThrow(/音频轨道已锁定/);
    expect(() => deleteMediaClip(locked, a.id, true)).toThrow(/音频轨道已锁定/);
    const batch = { baseRevision: 1, reason: "split fixture", ops: [{ op: "splitClip", track: "media", id: a.id, atSec: 2 }] };
    expect(applyMepBatch(locked, 1, batch).preview.ok).toBe(false);
    const applied = applyMepBatch(timeline, 1, batch);
    const next = applied.preview.nextTimeline!;
    const receipt = applied.receipt!;
    expect(next.audioTracks).toHaveLength(3);
    const undone = undoSingleMepOp(next, 2, [receipt], receipt.id, 0);
    expect(undone.ok).toBe(true);
    expect(undone.timeline?.mediaTrack).toEqual(timeline.mediaTrack);
    expect(undone.timeline?.audioTracks).toEqual(TimelineSchema.parse(timeline).audioTracks);
  });

  it("BGM library recommends matching music, auto-trims to timeline duration, and synthesizes valid WAV", async () => {
    const tl = sampleTimeline();
    tl.theme = "midnight-cyan";
    const rec = recommendBgmForTimeline(tl);
    expect(BGM_LIBRARY.length).toBe(6);
    expect(rec.preset.id).toBe("tech-pulse");
    expect(rec.trimEndSec).toBe(tl.durationSec);

    const withBgm = applyBgmToTimeline(tl, rec.preset);
    const bgm = withBgm.audioTracks.find((a) => a.role === "bgm");
    expect(bgm).toBeDefined();
    expect(bgm?.start).toBe(0);
    expect(bgm?.end).toBe(tl.durationSec);
    expect(bgm?.src).toContain("/__motion/bgm/tech-pulse?duration=12");
    expect([bgm?.fadeInSec, bgm?.fadeOutSec]).toEqual([0.3, 1.2]);

    // Verify real WAV generation on desktop workspace server
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "motion-bgm-"));
    const svc = new MotionWorkspaceService(tmp, path.join(tmp, "seed.json"));
    const wavPath = await svc.ensureBgm("tech-pulse", 4);
    const buf = fs.readFileSync(wavPath);
    expect(buf.toString("ascii", 0, 4)).toBe("RIFF");
    expect(buf.toString("ascii", 8, 12)).toBe("WAVE");
    expect(buf.length).toBeGreaterThan(44 + 22050 * 2 * 3);

    // Verify Openverse CC0 result normalization & SSRF-safe URL guard
    const tracks = normalizeOpenverseAudioResults({
      results: [
        {
          id: "ov1",
          title: "Tech Horizon",
          creator: "CC0 Artist",
          url: "https://cdn.freesound.org/previews/tech.mp3",
          license: "cc0",
          duration: 32500,
          provider: "freesound",
          tags: [{ name: "electronic" }],
        },
        {
          id: "bad",
          title: "Insecure HTTP",
          url: "http://example.com/a.mp3",
          license: "cc0",
        },
      ],
    });
    expect(tracks).toHaveLength(1);
    expect(tracks[0].license).toBe("CC0");
    expect(tracks[0].durationSec).toBe(32.5);
    expect(isSafePublicAudioUrl("https://cdn.freesound.org/a.mp3")).toBe(true);
    expect(isSafePublicAudioUrl("https://127.0.0.1/secret.mp3")).toBe(false);
    expect(isSafePublicAudioUrl("http://cdn.freesound.org/a.mp3")).toBe(false);
  });

  it("Regression: preserves sourceStart on AI video plan, handles empty demo src, and ripples media/audio/words on rough cut", () => {
    // 1. AI video plan preserves sourceStart and stays schema-valid on both real and demo videos
    const realAnalysis = buildVideoAnalysisFromMeta({
      name: "demo_tech.mp4",
      src: "/__motion/media/demo_tech.mp4",
      durationSec: 15.0,
      detectedSilences: [{ start: 2, end: 3.2 }],
    });
    const realPlan = buildAiVideoPlan(realAnalysis, "科技口播");
    const realExecuted = applyAiVideoPlan(sampleTimeline(), realAnalysis, realPlan);
    expect(TimelineSchema.safeParse(realExecuted).success).toBe(true);
    expect(realExecuted.mediaTrack[0].sourceStart).toBe(0);
    expect(realExecuted.mediaTrack[1].sourceStart).toBeGreaterThan(
      realExecuted.mediaTrack[0].sourceStart ?? 0,
    );

    const demoAnalysis = buildVideoAnalysisFromMeta({
      name: "demo.mp4",
      src: "",
      durationSec: 12.0,
    });
    expect(demoAnalysis.silentRanges).toEqual([]);
    expect(demoAnalysis.sceneCuts).toEqual([]);
    const demoExecuted = applyAiVideoPlan(
      sampleTimeline(),
      demoAnalysis,
      buildAiVideoPlan(demoAnalysis),
    );
    expect(TimelineSchema.safeParse(demoExecuted).success).toBe(true);
    expect(demoExecuted.mediaTrack).toHaveLength(0);

    // 2. Rough cut ripples mediaTrack (with sourceStart), voice/bgm audioTracks, and word timings
    const tl = sampleTimeline();
    tl.mediaTrack = [
      {
        id: "vid_main",
        type: "video",
        src: "/__motion/media/main.mp4",
        start: 0,
        end: 12,
        sourceStart: 0,
        opacity: 1,
      },
    ];
    tl.audioTracks = [
      {
        id: "vo_1",
        src: "/__motion/media/vo.wav",
        role: "voice",
        start: 0,
        end: 12,
        sourceStart: 0,
        volume: 1,
        lufsTarget: -16,
      },
      {
        id: "bgm_1",
        src: "/__motion/bgm/tech-pulse?duration=12",
        role: "bgm",
        start: 0,
        end: 12,
        volume: 0.25,
        lufsTarget: -16,
      },
    ];
    tl.subtitleTrack[2].words = [
      { text: "今天", start: 5.2, end: 5.8 },
      { text: "剪辑", start: 7.0, end: 8.0 },
    ];

    const cut = computeRoughCut(tl, new Set(["sub_2", "nonexistent_id"]), {
      trimLongPauses: true,
      pauseThresholdSec: 0.8,
      maxPauseSec: 0.35,
    });
    expect(cut.removedCount).toBe(1);
    expect(TimelineSchema.safeParse(cut.nextTimeline).success).toBe(true);
    expect(cut.nextTimeline.mediaTrack.length).toBeGreaterThanOrEqual(2);
    expect(cut.nextTimeline.mediaTrack[1].sourceStart).toBeGreaterThan(3);
    const bgm = cut.nextTimeline.audioTracks.find((a) => a.role === "bgm");
    expect(bgm?.end).toBeCloseTo(cut.newDurationSec, 2);
    const sub3 = cut.nextTimeline.subtitleTrack.find((s) => s.id === "sub_3");
    expect(sub3?.words?.[0].start).toBeCloseTo(sub3!.start, 2);
  });

  it("Regression: timelineActions maintain sourceStart, cross-track durationSec, and clip ID rename", () => {
    const tl = sampleTimeline();
    tl.mediaTrack = [
      {
        id: "med_1",
        type: "video",
        src: "/__motion/media/a.mp4",
        start: 0,
        end: 10,
        sourceStart: 1.5,
        opacity: 1,
      },
    ];
    const split = splitMediaClip(tl, tl.mediaTrack[0], 4);
    expect(split).not.toBeNull();
    expect(split!.mediaTrack).toHaveLength(2);
    expect(split!.mediaTrack[0].sourceStart).toBe(1.5);
    expect(split!.mediaTrack[1].sourceStart).toBe(5.5);

    const trimmed = trimMediaClip(split!, split!.mediaTrack[0].id, 1, 4, false);
    expect(trimmed).not.toBeNull();
    expect(trimmed!.mediaTrack[0].sourceStart).toBe(2.5);

    const afterDeleteMotion = deleteMotionClip(tl, "shot_03", true);
    expect(afterDeleteMotion.durationSec).toBeGreaterThanOrEqual(10);

    const afterDeleteMedia = deleteMediaClip(tl, "med_1", true);
    expect(afterDeleteMedia.mediaTrack).toHaveLength(0);
    expect(afterDeleteMedia.durationSec).toBe(12);

    const renamed = updateMotionClipInTimeline(
      tl,
      { ...tl.motionTrack[0], id: "shot_renamed", end: 14 },
      "shot_01",
    );
    expect(renamed.motionTrack[0].id).toBe("shot_renamed");
    expect(renamed.durationSec).toBe(14);
  });

  it("Regression: SSRF guards, media extension allowlist, SRT/VTT time parser, concurrent writes, partial render hash, and FFmpeg atrim", async () => {
    // Hardened SSRF & IP checks
    expect(isPrivateIpAddress("0.0.0.0")).toBe(true);
    expect(isPrivateIpAddress("100.64.0.1")).toBe(true);
    expect(isPrivateIpAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIpAddress("fe80::1")).toBe(true);
    expect(isPrivateIpAddress("fc00::1")).toBe(true);
    expect(isPrivateIpAddress("8.8.8.8")).toBe(false);
    expect(isSafePublicAudioUrl("https://[::ffff:127.0.0.1]/a.mp3")).toBe(false);
    expect(isSafePublicAudioUrl("https://0.0.0.0/a.mp3")).toBe(false);
    expect(isSafePublicAudioUrl("https://user:pass@cdn.freesound.org/a.mp3")).toBe(false);
    expect(isSafePublicAudioUrl("https://metadata.google.internal/a.mp3")).toBe(false);

    // WebVTT MM:SS.mmm and short fractional seconds
    expect(parseSrtTime("01:02.5")).toBeCloseTo(62.5, 3);
    expect(parseSrtTime("00:00:01,25")).toBeCloseTo(1.25, 3);
    expect(parseSrtTime("00:01:02,050")).toBeCloseTo(62.05, 3);

    // Extension allowlist on importLocalMedia + serialized concurrent writes
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "motion-sec-"));
    const secretFile = path.join(tmp, "secret.env");
    fs.writeFileSync(secretFile, "API_KEY=topsecret");
    const svc = new MotionWorkspaceService(tmp, path.join(tmp, "seed.json"));
    await expect(svc.importLocalMedia(secretFile)).rejects.toThrow(/不支持/);

    const tlA = { ...sampleTimeline(), title: "并发写入 A" };
    const tlB = { ...sampleTimeline(), title: "并发写入 B" };
    await Promise.all([
      svc.writeTimeline(tlA, "save A"),
      svc.writeTimeline(tlB, "save B"),
    ]);
    const latest = await svc.readTimeline();
    expect(["并发写入 A", "并发写入 B"]).toContain(latest.timeline.title);

    // Partial render cache invalidates when background mediaTrack changes
    const cacheTmp = fs.mkdtempSync(path.join(os.tmpdir(), "motion-p1-"));
    const tlBase = sampleTimeline();
    const p1 = buildPartialRenderPlan(tlBase, cacheTmp);
    for (const seg of p1.segments) fs.writeFileSync(seg.cacheFile, "cached");
    const tlWithMedia: MotionTimeline = {
      ...tlBase,
      mediaTrack: [
        {
          id: "m1",
          type: "video",
          src: "/__motion/media/bg.mp4",
          start: 0,
          end: 4,
          sourceStart: 0,
          opacity: 1,
        },
      ],
    };
    const p2 = buildPartialRenderPlan(tlWithMedia, cacheTmp);
    expect(p2.segments[0].status).toBe("dirty");
    expect(p2.segments[1].status).toBe("cached");

    // FFmpeg filtergraph includes atrim, asetpts, and BGM afade
    const trimmedGraph = buildAudioFilterGraph(
      [
        {
          file: "bgm.mp3",
          role: "bgm",
          delayMs: 0,
          sourceStart: 2.5,
          durationSec: 10,
          volume: 0.3,
        },
      ],
      { ducking: true, voiceEnhance: true },
    );
    expect(trimmedGraph).toContain("atrim=start=2.500:duration=10.000,asetpts=PTS-STARTPTS");
    expect(trimmedGraph).toContain("afade=t=out:");
  });
});

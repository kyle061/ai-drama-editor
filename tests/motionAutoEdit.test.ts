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
  isSafePublicAudioUrl,
  normalizeOpenverseAudioResults,
} from "../src/server/motionWorkspace";
import type { MotionTimeline } from "../src/motion/schema";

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

  it("AI video planner analyzes video, builds reviewable plan, and executes atomic cuts + tech overlays", () => {
    const analysis = buildVideoAnalysisFromMeta({
      name: "demo_tech.mp4",
      src: "/media/demo_tech.mp4",
      durationSec: 15.0,
      width: 1080,
      height: 1920,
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
});

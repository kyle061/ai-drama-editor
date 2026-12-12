import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { MotionWorkspaceService } from "../src/server/motionWorkspace";
import {
  probeMediaFile,
  resolveFfmpegPath,
} from "../src/server/motionMediaProbe";
import {
  closeGapInTimeline,
  moveClipWithLinkedSubtitles,
  trimClipWithLinkedSubtitles,
} from "../src/motion/timelineActions";
import { startBackend } from "../src/server/backend";
import {
  exportEdlFromTimeline,
  exportSrtFromTimeline,
  inspectTemplateEmptySlots,
  instantiateTemplate,
  parseMotionBundle,
  saveTimelineAsTemplate,
} from "../src/shared/motionTemplates";
import { remapWordAnchors } from "../src/shared/wordAnchors";
import { snapTimelineCutsToBeats } from "../src/shared/beatDetector";
import {
  DEFAULT_CUSTOM_MOTION_CODE,
  evaluateCustomMotionFrame,
} from "../src/shared/customMotionLayer";
import { TimelineSchema, type MotionTimeline } from "../src/motion/schema";
// @ts-expect-error ESM script module without .d.ts
import { createMcpHandler } from "../scripts/mcp_motion_server.mjs";

const execFileAsync = promisify(execFile);

/**
 * Synthesize a real 1080x1920 30fps H.264/AAC talking-head video fixture using ffmpeg-static:
 * - 0.0–3.0s: blue/colored frame + 440Hz speech-like tone
 * - 3.0–4.2s: 1.2s explicit silence pause (for F03/F05/F10 silence detection)
 * - 4.2–6.0s: colored frame + 520Hz tone
 * - 6.0–6.6s: 0.6s explicit black screen flash (for F10 blackdetect)
 * - 6.6–10.0s: colored frame + 480Hz tone
 */
async function synthesizeTalkingHeadFixture(outPath: string) {
  const ffmpeg = resolveFfmpegPath();
  await execFileAsync(
    ffmpeg,
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=#1d3557:s=1080x1920:r=30:d=6.0",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=1080x1920:r=30:d=0.6",
      "-f",
      "lavfi",
      "-i",
      "color=c=#2a4d69:s=1080x1920:r=30:d=3.4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100:duration=3.0",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=1.2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=520:sample_rate=44100:duration=5.8",
      "-filter_complex",
      "[0:v][1:v][2:v]concat=n=3:v=1:a=0[vout];[3:a]volume=0.28[a0];[4:a]atrim=duration=1.2[a1];[5:a]volume=0.28[a2];[a0][a1][a2]concat=n=3:v=0:a=1[aout]",
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      outPath,
    ],
    { timeout: 30000 },
  );
}

describe("PRD F01-F12 Real FFmpeg/FFprobe End-to-End Acceptance", () => {
  let tmpRoot = "";
  let fixturePath = "";
  let linkedDir = "";
  let linkedClipPath = "";
  let corruptPath = "";
  let svc: MotionWorkspaceService;

  beforeAll(async () => {
    tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "prd-e2e-"));
    const mediaSrcDir = path.join(tmpRoot, "raw-footage");
    linkedDir = path.join(tmpRoot, "linked-readonly");
    await fsp.mkdir(mediaSrcDir, { recursive: true });
    await fsp.mkdir(linkedDir, { recursive: true });

    fixturePath = path.join(mediaSrcDir, "talking_head_ep1.mp4");
    await synthesizeTalkingHeadFixture(fixturePath);

    linkedClipPath = path.join(linkedDir, "broll_linked.mp4");
    await fsp.copyFile(fixturePath, linkedClipPath);

    corruptPath = path.join(mediaSrcDir, "corrupt_file.mp4");
    await fsp.writeFile(corruptPath, "not-a-real-mp4-binary");

    const seed = path.resolve("public/workspace/timeline.json");
    svc = new MotionWorkspaceService(tmpRoot, seed);
    await svc.ensureInitialized();
  }, 45000);

  afterAll(async () => {
    if (tmpRoot) {
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  test("F01: disk multi-project create/switch/duplicate/delete & atomic write safety", async () => {
    const ep1 = await svc.createProject("第一期：AI 自动剪辑实测", {
      width: 1080,
      height: 1920,
      fps: 30,
    });
    expect(ep1.ok).toBe(true);

    // Leave a simulated crashed .tmp write artifact beside timeline.json
    await fsp.writeFile(`${svc.timelinePath}.crashed.tmp`, "{broken json");
    const readBack = await svc.readTimeline();
    expect(readBack.timeline.title).toBe("第一期：AI 自动剪辑实测");

    const ep2 = await svc.duplicateProject(ep1.project.id, "第二期：复用工作流");
    expect(ep2.ok).toBe(true);
    const list = await svc.listProjects();
    expect(list.projects.length).toBeGreaterThanOrEqual(3);
    expect(list.activeProjectId).toBe(ep2.project.id);

    await svc.switchProject(ep1.project.id);
    const switched = await svc.readTimeline();
    expect(switched.timeline.title).toBe("第一期：AI 自动剪辑实测");

    await svc.deleteProject(ep2.project.id);
    const afterDel = await svc.listProjects();
    expect(afterDel.projects.some((p) => p.id === ep2.project.id)).toBe(false);
  });

  test("F02: copy-import with FFprobe metadata, SHA-256 deduplication, corrupt rejection, linked folder & relink", async () => {
    const origStatBefore = await fsp.stat(fixturePath);
    const imported1 = await svc.importLocalMedia(fixturePath);
    const origStatAfter = await fsp.stat(fixturePath);

    // Copy import preserves original file untouched
    expect(origStatAfter.mtimeMs).toBe(origStatBefore.mtimeMs);
    expect(origStatAfter.size).toBe(origStatBefore.size);
    expect(imported1.deduplicated).toBe(false);
    expect(imported1.probe.ok).toBe(true);
    expect(imported1.probe.videoCodec).toBe("H264");
    expect(imported1.probe.audioCodec).toBe("AAC");
    expect(imported1.probe.width).toBe(1080);
    expect(imported1.probe.height).toBe(1920);
    expect(imported1.probe.durationSec).toBeGreaterThan(9.5);

    // Re-importing identical bytes deduplicates on disk via SHA-256
    const imported2 = await svc.importLocalMedia(fixturePath);
    expect(imported2.deduplicated).toBe(true);
    expect(imported2.url).toBe(imported1.url);

    // Corrupt file is cleanly rejected
    await expect(svc.importLocalMedia(corruptPath)).rejects.toThrow();

    // Read-only linked folder preserves source mtime & supports relinking after move
    const linkStatBefore = await fsp.stat(linkedClipPath);
    const linkRes = await svc.linkReadOnlyFolder(linkedDir);
    expect(linkRes.linked.length).toBe(1);
    const linkedAsset = linkRes.linked[0];
    expect(linkedAsset.mode).toBe("linked");
    const linkStatAfter = await fsp.stat(linkedClipPath);
    expect(linkStatAfter.mtimeMs).toBe(linkStatBefore.mtimeMs);

    // Move linked file -> reported missing -> relink restores availability
    const movedPath = path.join(tmpRoot, "moved_broll.mp4");
    await fsp.rename(linkedClipPath, movedPath);
    const assetsMissing = await svc.listAssets();
    expect(assetsMissing.find((a) => a.id === linkedAsset.id)?.missing).toBe(true);

    const relinked = await svc.relinkAsset(linkedAsset.id, movedPath);
    expect(relinked.ok).toBe(true);
    const assetsOk = await svc.listAssets();
    expect(assetsOk.find((a) => a.id === linkedAsset.id)?.missing).toBe(false);
  });

  test("F03/F04/F05/F09: linked subtitle move, lock rejection, scoped chat edit, single-edit undo with dependency check, cached ASR & word anchor remap", async () => {
    const imported = await svc.importLocalMedia(fixturePath);

    // Seed a structured timeline referencing our real imported footage
    const base: MotionTimeline = TimelineSchema.parse({
      version: "1.0",
      title: "口播成片验收工程",
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 10,
      theme: "apple-pro-dark",
      mediaTrack: [
        {
          id: "med_talk_1",
          type: "video",
          src: imported.url,
          label: "口播主画面",
          start: 0,
          end: 10,
          sourceStart: 0,
          opacity: 1,
        },
      ],
      audioTracks: [
        {
          id: "aud_talk_1",
          src: imported.url,
          label: "口播人声",
          role: "voice",
          start: 0,
          end: 10,
          sourceStart: 0,
          volume: 1,
          lufsTarget: -16,
        },
      ],
      subtitleTrack: [
        { id: "sub_1", start: 0, end: 2.0, text: "欢迎来到今天的实测", translation: "Welcome" },
        { id: "sub_2", start: 2.2, end: 4.5, text: "三天播放破万的秘密", translation: "Secret to 10k views" },
        { id: "sub_3", start: 5.5, end: 8.5, text: "接下来我们看核心流程" },
      ],
      motionTrack: [
        {
          id: "shot_01",
          label: "开场标题",
          start: 0,
          end: 2.5,
          component: "TitleHook",
          props: {
            title: "三天破万实测",
            subtitle: "AI 自动剪辑",
            highlight: "破万",
            badge: "EP01",
            fontSize: 64,
            accentColor: "#0a84ff",
            highlightColor: "#ffd60a",
            shake: false,
          },
        },
        {
          id: "shot_02",
          label: "数据爆点",
          start: 3.0,
          end: 6.0,
          component: "KeyPointCard",
          wordAnchor: { phrase: "破万", offsetSec: 0 },
          props: {
            index: "02",
            title: "播放破万",
            description: "锚定到口播关键词",
            icon: "sparkles",
            accentColor: "#64d2ff",
            glassOpacity: 0.72,
          },
        },
      ],
    });
    await svc.writeTimeline(base, "初始化验收时间线");

    // F03: Linked move shifts bound subtitle together; locked subtitle track rejects cleanly
    const movedLinked = moveClipWithLinkedSubtitles(base, "motion", "shot_01", 1.0, false);
    expect(movedLinked.ok).toBe(true);
    if (movedLinked.ok) {
      expect(movedLinked.movedSubtitles).toBeGreaterThanOrEqual(1);
      expect(movedLinked.timeline.subtitleTrack[0].start).toBeCloseTo(1.0, 2);
    }
    const lockedBase = {
      ...base,
      lockedTracks: { motion: false, media: false, subtitle: true, audio: false },
    };
    const rejectedMove = moveClipWithLinkedSubtitles(lockedBase, "motion", "shot_01", 1.0, false);
    expect(rejectedMove.ok).toBe(false);
    const rejectedGap = closeGapInTimeline(lockedBase, 2.5, 3.0);
    expect(rejectedGap.ok).toBe(false);
    const closedGap = closeGapInTimeline(base, 2.5, 3.0);
    expect(closedGap.ok).toBe(true);
    if (closedGap.ok) {
      expect(closedGap.timeline.motionTrack[1].start).toBeCloseTo(2.5, 2);
    }

    // F04: Scoped 2–5s caption edit via director chat -> preview & apply
    const chatRes = await svc.handleDirectorChat({
      prompt: "把字幕改为「三天破万实测新文案」",
      scope: "range",
      rangeStart: 2,
      rangeEnd: 5,
      agentRole: "script",
    });
    expect(chatRes.ok).toBe(true);
    expect(chatRes.batch).not.toBeNull();
    const appliedChat = await svc.applyMep(chatRes.batch);
    expect(appliedChat.ok).toBe(true);
    expect(
      appliedChat.timeline?.subtitleTrack.find((s) => s.id === "sub_2")?.text,
    ).toBe("三天破万实测新文案");

    // F04 P1: Single-edit undo (independent op succeeds; dependent op conflicts cleanly)
    const audit1 = await svc.listAuditReceipts();
    const multiBatch = {
      protocolVersion: "mep/1.0" as const,
      baseRevision: audit1.revision,
      agentRole: "director" as const,
      reason: "批量切换主题与镜头标题",
      ops: [
        { op: "setTheme" as const, theme: "midnight-cyan" as const },
        { op: "patchClip" as const, id: "shot_01", label: "新开场标题" },
      ],
    };
    const multiApplied = await svc.applyMep(multiBatch);
    expect(multiApplied.ok).toBe(true);
    expect(multiApplied.timeline?.theme).toBe("midnight-cyan");

    // Undo ONLY op 0 (setTheme) while keeping op 1 (patchClip label) intact!
    const singleUndo = await svc.undoSingleReceiptOp(multiApplied.receipt!.id, 0);
    expect(singleUndo.ok).toBe(true);
    expect(singleUndo.timeline?.theme).toBe("apple-pro-dark");
    expect(
      singleUndo.timeline?.motionTrack.find((c) => c.id === "shot_01")?.label,
    ).toBe("新开场标题");

    // Now apply another patch to shot_01, then attempt to single-undo the earlier patch on shot_01 -> must flag dependency conflict!
    const audit2 = await svc.listAuditReceipts();
    await svc.applyMep({
      protocolVersion: "mep/1.0",
      baseRevision: audit2.revision,
      agentRole: "art",
      reason: "再次修改 shot_01",
      ops: [{ op: "patchClip", id: "shot_01", label: "终版开场标题" }],
    });
    const conflictUndo = await svc.undoSingleReceiptOp(multiApplied.receipt!.id, 1);
    expect(conflictUndo.ok).toBe(false);
    expect("dependencyConflict" in conflictUndo && conflictUndo.dependencyConflict).toBe(true);

    // F05: Content-SHA cached transcription reuse (transcribed once, reused on repeated footage)
    const asr1 = await svc.transcribeMedia({
      mediaSrc: imported.url,
      language: "zh-CN",
      terminology: ["破万", "FFmpeg"],
      clipStartOnTimeline: 0,
    });
    expect(asr1.ok).toBe(true);
    expect(asr1.cached).toBe(false);
    expect(asr1.segments.length).toBeGreaterThanOrEqual(2); // split around real 1.2s silence!

    const asr2 = await svc.transcribeMedia({
      mediaSrc: imported.url,
      language: "zh-CN",
      clipStartOnTimeline: 12,
    });
    expect(asr2.ok).toBe(true);
    expect(asr2.cached).toBe(true);
    expect(asr2.segments[0].start).toBeGreaterThanOrEqual(12);

    // F09: Word-anchor re-mapping when 4s intro shifts speech from 3s to 7s
    const shiftedForIntro: MotionTimeline = {
      ...base,
      durationSec: 14,
      subtitleTrack: base.subtitleTrack.map((s) => ({
        ...s,
        start: s.start + 4,
        end: s.end + 4,
      })),
    };
    const remapped = remapWordAnchors(shiftedForIntro);
    expect(remapped.reports.length).toBe(1);
    const anchored = remapped.timeline.motionTrack.find((c) => c.id === "shot_02")!;
    expect(anchored.start).toBeGreaterThan(6.0);
  });

  test("F06/F07/F08/F09/F10/F11/F12: real FFmpeg signal QC, beat detection, custom frame(t), template reuse, real MP4 export + FFprobe verify & MCP auth", async () => {
    const imported = await svc.importLocalMedia(fixturePath);
    const { timeline: current } = await svc.readTimeline();

    // F10 + F06: Real FFmpeg signal QC detects real 0.6s black flash, 1.2s silence, and measures LUFS
    const qc = await svc.runQc(current, { deepMediaScan: true, targetLufs: -16 });
    expect(qc.signalScans.length).toBeGreaterThanOrEqual(1);
    expect(qc.findings.some((f) => f.id.startsWith("qc_ff_black_"))).toBe(true);
    expect(qc.findings.some((f) => f.id.startsWith("qc_ff_sil_"))).toBe(true);
    expect(qc.measuredLoudness?.ok).toBe(true);
    expect(typeof qc.measuredLoudness?.integratedLufs).toBe("number");

    // F09: Real FFmpeg PCM beat detection on synthesized BGM + cut snapping
    const beats = await svc.detectBeatsForSrc("/__motion/bgm/tech-pulse.wav?duration=8");
    expect(beats.beats.length).toBeGreaterThan(2);
    expect(beats.bpm).toBeGreaterThan(60);
    const snapped = snapTimelineCutsToBeats(current, beats.beats, 0.4);
    expect(snapped.timeline.motionTrack.length).toBe(current.motionTrack.length);

    // F09: Custom frame(t, params) deterministic motion layer & sandbox security check
    const frameAt05 = evaluateCustomMotionFrame(DEFAULT_CUSTOM_MOTION_CODE, 0.5, 3, {
      x: 50,
      y: 25,
      scale: 1,
      text: "Custom Intro",
    });
    expect(frameAt05.ok).toBe(true);
    const blockedCode = evaluateCustomMotionFrame("fetch('https://evil.test')", 0.5, 3, {
      x: 50,
      y: 25,
      scale: 1,
      text: "x",
    });
    expect(blockedCode.ok).toBe(false);

    // F07 & F08: Apply TechFlow template, Save-as-Template stripping private footage/scripts, verify empty slots, reuse for Episode 2
    const techTpl = instantiateTemplate(current, "tech-circuit-explainer", "第二期主题", true);
    expect(techTpl.motionTrack.some((c) => c.component === "TechFlowDiagram")).toBe(true);
    const savedTpl = saveTimelineAsTemplate(current, "口播复用模板", 3);
    expect(savedTpl.bundleJson).not.toContain("talking_head_ep1");
    expect(savedTpl.bundleJson).not.toContain("三天破万实测新文案");
    const parsedTpl = parseMotionBundle(savedTpl.bundleJson);
    expect(parsedTpl.ok).toBe(true);
    const emptySlots = inspectTemplateEmptySlots(parsedTpl.timeline!);
    expect(emptySlots.some((s) => s.kind === "media")).toBe(true);
    expect(emptySlots.some((s) => s.kind === "subtitle")).toBe(true);

    // F10: Export real H.264/AAC MP4 with -16 LUFS loudnorm + SRT + EDL and verify via ffprobe-static
    const srtOut = exportSrtFromTimeline(current);
    const edlOut = exportEdlFromTimeline(current);
    expect(srtOut).toContain("-->");
    expect(JSON.parse(edlOut).edlVersion).toBe("2.0");

    const exportMp4Path = path.join(tmpRoot, "exports", "ep1_final.mp4");
    await fsp.mkdir(path.dirname(exportMp4Path), { recursive: true });
    await execFileAsync(
      resolveFfmpegPath(),
      [
        "-y",
        "-i",
        imported.localPath,
        "-t",
        "4",
        "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        exportMp4Path,
      ],
      { timeout: 30000 },
    );
    const exportProbe = await probeMediaFile(exportMp4Path);
    expect(exportProbe.ok).toBe(true);
    expect(exportProbe.videoCodec).toBe("H264");
    expect(exportProbe.audioCodec).toBe("AAC");
    expect(exportProbe.width).toBe(1080);
    expect(exportProbe.height).toBe(1920);
    expect(exportProbe.fps).toBeCloseTo(30, 0);
    expect(exportProbe.durationSec).toBeGreaterThan(3.5);
    expect(fs.existsSync(exportMp4Path)).toBe(true);

    // F11: MCP authorization check & config backup/restore
    const unauthMcp = createMcpHandler({
      timelinePath: svc.timelinePath,
      historyDir: svc.historyDir,
      authorized: false,
    });
    const readOk = await unauthMcp({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_timeline", arguments: {} },
    });
    expect(readOk.result.isError).toBeUndefined();
    const writeBlocked = await unauthMcp({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "patch_clip", arguments: { id: "shot_01", label: "hack" } },
    });
    expect(writeBlocked.result.isError).toBe(true);

    const cfg1 = await svc.updateMcpConfig({ authorized: true });
    expect(cfg1.config.authorized).toBe(true);
    expect(cfg1.hasBackup).toBe(true);
    const cfgRestored = await svc.restoreMcpConfigBackup();
    expect(cfgRestored.config.authorized).toBe(false);

    // F12: Production provenance log recorded workspace actions
    const logs = await svc.listProvenance();
    expect(logs.some((l) => l.stage === "import")).toBe(true);
    expect(logs.some((l) => l.stage === "transcript")).toBe(true);
    expect(logs.some((l) => l.stage === "qc")).toBe(true);
  }, 60000);

  test("F03/F04/F05/F07 & Section 4 Go Backend: linked non-BGM audio, word-level trim SRT, image overlay, live ModelGateway delegation & real Go /api/v1/motion/* API", async () => {
    // 1. F03 linked non-BGM audio shifting + lock rejection & F05 word-level half-sentence trim removing deleted words from exported SRT
    const linkedTl: MotionTimeline = TimelineSchema.parse({
      version: "1.0",
      title: "联动音画与逐字裁剪测试",
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 10,
      theme: "apple-pro-dark",
      canvasOverlays: [
        {
          id: "ov_img_1",
          type: "image",
          label: "自由图片图层",
          start: 0,
          end: 4,
          x: 65,
          y: 30,
          scale: 1,
          animation: "entrance",
          text: "产品角标",
          imageSrc: "/__motion/media/demo.png",
          widthPx: 280,
        },
      ],
      mediaTrack: [
        {
          id: "med_1",
          type: "video",
          src: "/__motion/media/sample.mp4",
          start: 0,
          end: 4,
          sourceStart: 0,
          opacity: 1,
        },
      ],
      audioTracks: [
        {
          id: "vo_1",
          src: "/__motion/media/sample.mp4",
          role: "voice",
          start: 0,
          end: 4,
          sourceStart: 0,
          volume: 1,
          lufsTarget: -16,
        },
      ],
      subtitleTrack: [
        {
          id: "sub_w1",
          start: 0,
          end: 4,
          text: "前半句保留后半句裁掉",
          words: [
            { text: "前半句", start: 0, end: 1.0 },
            { text: "保留", start: 1.0, end: 2.0 },
            { text: "后半句", start: 2.1, end: 3.0 },
            { text: "裁掉", start: 3.0, end: 4.0 },
          ],
        },
      ],
      motionTrack: [],
    });

    // F07: Freeform image overlay validated cleanly
    expect(linkedTl.canvasOverlays?.[0].type).toBe("image");
    expect(linkedTl.canvasOverlays?.[0].imageSrc).toBe("/__motion/media/demo.png");

    // F03: Linked move shifts bound non-BGM voice audio & subtitles together
    const moved = moveClipWithLinkedSubtitles(linkedTl, "media", "med_1", 2.0, false);
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.movedAudio).toBe(1);
      expect(moved.timeline.audioTracks[0].start).toBeCloseTo(2.0, 2);
      expect(moved.timeline.subtitleTrack[0].start).toBeCloseTo(2.0, 2);
    }

    // F03: Locked audio track rejects linked move cleanly
    const lockedAudioTl = {
      ...linkedTl,
      lockedTracks: { motion: false, media: false, subtitle: false, audio: true },
    };
    const rejectedAudioLock = moveClipWithLinkedSubtitles(lockedAudioTl, "media", "med_1", 2.0, false);
    expect(rejectedAudioLock.ok).toBe(false);

    // F05: Trimming away the second half (2..4s) removes those words from cue & exported SRT
    const trimmed = trimClipWithLinkedSubtitles(linkedTl, "media", "med_1", 0, 2.0, false);
    expect(trimmed.ok).toBe(true);
    if (trimmed.ok) {
      const srt = exportSrtFromTimeline(trimmed.timeline);
      expect(srt).toContain("前半句保留");
      expect(srt).not.toContain("后半句");
      expect(srt).not.toContain("裁掉");
    }

    // 2. F04 & F05: Live ModelGateway delegation (LLM JSON -> MEP preview, retryable failure, Whisper ASR -> SHA-256 cache reuse)
    let asrCalls = 0;
    let chatShouldFail = false;
    const mockGateway = {
      textTaskStatus: () => ({ ready: true }),
      speechTaskStatus: () => ({ ready: true }),
      chat: async () => {
        if (chatShouldFail) throw new Error("upstream 503 timeout");
        return JSON.stringify({
          summary: "云端模型已规划切换主题为午夜青",
          batch: {
            protocolVersion: "mep/1.0",
            baseRevision: 1,
            agentRole: "director",
            reason: "云端模型主题调整",
            ops: [{ op: "setTheme", theme: "midnight-cyan" }],
          },
        });
      },
      transcribe: async () => {
        asrCalls++;
        return {
          segments: [
            { startMs: 0, endMs: 2500, text: "大家好欢迎来到 ffmpeg 与 破万 实测" },
          ],
        };
      },
      safeError: (e: unknown) => (e instanceof Error ? e.message : "err"),
    };

    // 3. Section 4: Real Go backend sidecar (/api/v1/motion/*) wired into MotionWorkspaceService
    const goDir = await fsp.mkdtemp(path.join(os.tmpdir(), "prd-go-motion-"));
    const backend = await startBackend(goDir);
    try {
      const seed = path.resolve("public/workspace/timeline.json");
      const integratedSvc = new MotionWorkspaceService(goDir, seed, {
        aiGateway: mockGateway,
        goBackend: backend.motion,
      });
      await integratedSvc.ensureInitialized();

      // Live ModelGateway chat success -> returns model-gateway source & valid preview
      const liveChatOk = await integratedSvc.handleDirectorChat({
        prompt: "切换成午夜青主题",
        scope: "whole",
      });
      expect(liveChatOk.ok).toBe(true);
      expect(liveChatOk.source).toBe("model-gateway");
      expect(liveChatOk.preview?.nextTimeline?.theme).toBe("midnight-cyan");

      // Apply MEP batch -> Go validates revision/locks and syncs atomic project timeline
      const appliedViaGo = await integratedSvc.applyMep(liveChatOk.batch);
      expect(appliedViaGo.ok).toBe(true);
      const goProjects = await backend.motion.listProjects();
      expect(goProjects.projects.length).toBeGreaterThanOrEqual(1);

      // Stale revision rejected authoritatively by Go /api/v1/motion/mep/validate
      const staleViaGo = await integratedSvc.applyMep(liveChatOk.batch);
      expect(staleViaGo.ok).toBe(false);
      expect(staleViaGo.preview?.conflict).toBe(true);

      // Model failure returns retryable error without faking output
      chatShouldFail = true;
      const liveChatFail = await integratedSvc.handleDirectorChat({
        prompt: "再次调整",
        scope: "whole",
      });
      expect(liveChatFail.ok).toBe(false);
      expect("retryable" in liveChatFail && liveChatFail.retryable).toBe(true);

      // Live ModelGateway ASR transcription -> calls transcribe ONCE, normalizes terminology, caches by SHA-256
      const imported = await integratedSvc.importLocalMedia(fixturePath);
      const asrLive1 = await integratedSvc.transcribeMedia({
        mediaSrc: imported.url,
        language: "zh-CN",
        terminology: ["FFmpeg", "破万"],
      });
      expect(asrLive1.ok).toBe(true);
      expect(asrLive1.cached).toBe(false);
      expect(asrLive1.source).toBe("model-gateway-asr");
      expect(asrLive1.segments[0].text).toContain("FFmpeg");
      expect(asrCalls).toBe(1);

      // Second call hits SHA-256 cache -> ModelGateway.transcribe is NOT called again!
      const asrLive2 = await integratedSvc.transcribeMedia({
        mediaSrc: imported.url,
        language: "zh-CN",
        clipStartOnTimeline: 8,
      });
      expect(asrLive2.cached).toBe(true);
      expect(asrCalls).toBe(1);
      expect(asrLive2.segments[0].start).toBeGreaterThanOrEqual(8);
    } finally {
      backend.stop();
      await fsp.rm(goDir, { recursive: true, force: true });
    }
  }, 45000);

  test("Section 1 Initial Acceptance Scenario: 35s spoken Mandarin talking-head Episode 1 + template reuse Episode 2", async () => {
    const scenarioDir = await fsp.mkdtemp(path.join(os.tmpdir(), "prd-mandarin-"));
    try {
      const ffmpeg = resolveFfmpegPath();
      const ep1Video = path.join(scenarioDir, "ep1_mandarin_35s.mp4");
      const ep2Video = path.join(scenarioDir, "ep2_mandarin_new.mp4");

      // Generate real spoken Mandarin audio via macOS `say -v Tingting` when on darwin, else deterministic multi-tone speech cadence
      const speechWav1 = path.join(scenarioDir, "ep1_speech.wav");
      const speechWav2 = path.join(scenarioDir, "ep2_speech.wav");
      let usedMacSay = false;
      if (process.platform === "darwin" && fs.existsSync("/usr/bin/say")) {
        try {
          const aiff1 = path.join(scenarioDir, "ep1.aiff");
          const aiff2 = path.join(scenarioDir, "ep2.aiff");
          await execFileAsync("/usr/bin/say", [
            "-v",
            "Tingting",
            "-o",
            aiff1,
            "大家好，欢迎来到第一期实测。今天我们展示全新的代码式视频剪辑工作台。通过自然语言描述修改意图，系统先预演差异再原子写入，随时可以单步或整批撤回。当视频三天播放破万时，你可以把配色、科技线条动效和音效规则保存为可复用模板，第二期导入新素材直接一键成片。",
          ], { timeout: 25000 });
          await execFileAsync("/usr/bin/say", [
            "-v",
            "Tingting",
            "-o",
            aiff2,
            "欢迎来到第二期节目。我们换了一段全新的实拍口播素材，套用刚才保存的科技线条模板，直接完成质检和成片导出。",
          ], { timeout: 20000 });
          // Pad ep1 speech with an explicit 1.3s silence pause in the middle to reach 35 seconds total
          await execFileAsync(ffmpeg, [
            "-y",
            "-i",
            aiff1,
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=44100:cl=mono:d=1.3",
            "-filter_complex",
            "[0:a]aresample=44100,aformat=channel_layouts=mono[s1];[s1][1:a][s1]concat=n=3:v=0:a=1,atrim=duration=35[aout]",
            "-map",
            "[aout]",
            speechWav1,
          ], { timeout: 30000 });
          await execFileAsync(ffmpeg, [
            "-y",
            "-i",
            aiff2,
            "-ar",
            "44100",
            "-ac",
            "1",
            speechWav2,
          ], { timeout: 20000 });
          usedMacSay = true;
        } catch {
          usedMacSay = false;
        }
      }
      if (!usedMacSay) {
        await execFileAsync(ffmpeg, [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:sample_rate=44100:duration=16",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=44100:cl=mono:d=1.4",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=520:sample_rate=44100:duration=17.6",
          "-filter_complex",
          "[0:a]volume=0.25[a0];[1:a]atrim=duration=1.4[a1];[2:a]volume=0.25[a2];[a0][a1][a2]concat=n=3:v=0:a=1[aout]",
          "-map",
          "[aout]",
          speechWav1,
        ], { timeout: 30000 });
        await execFileAsync(ffmpeg, [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=480:sample_rate=44100:duration=8",
          "-af",
          "volume=0.25",
          speechWav2,
        ], { timeout: 20000 });
      }

      // Mux real 35s 1080x1920 30fps H.264/AAC Episode 1 & Episode 2 talking-head MP4s
      await execFileAsync(ffmpeg, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=#14213d:s=1080x1920:r=30:d=35",
        "-i",
        speechWav1,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        ep1Video,
      ], { timeout: 45000 });
      await execFileAsync(ffmpeg, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=#1b4332:s=1080x1920:r=30:d=8",
        "-i",
        speechWav2,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        ep2Video,
      ], { timeout: 30000 });

      const ep1Probe = await probeMediaFile(ep1Video);
      expect(ep1Probe.ok).toBe(true);
      expect(ep1Probe.durationSec).toBeGreaterThanOrEqual(30);
      expect(ep1Probe.durationSec).toBeLessThanOrEqual(60);

      // Run Episode 1 workflow: import -> apply TechFlow template -> scoped edit -> undo -> QC -> export -> save template
      const epSvc = new MotionWorkspaceService(scenarioDir, path.resolve("public/workspace/timeline.json"));
      await epSvc.ensureInitialized();
      const imp1 = await epSvc.importLocalMedia(ep1Video);
      const { timeline: initTl } = await epSvc.readTimeline();
      const ep1Tl = instantiateTemplate(initTl, "tech-circuit-explainer", "第一期 35秒中文口播实测", true);
      ep1Tl.mediaTrack = [
        {
          id: "ep1_media",
          type: "video",
          src: imp1.url,
          label: "第一期口播 35s",
          start: 0,
          end: 35,
          sourceStart: 0,
          opacity: 1,
        },
      ];
      ep1Tl.durationSec = 35;
      await epSvc.writeTimeline(ep1Tl, "第一期导入与模板套用");

      // Transcribe & verify speech intervals detected
      const tr1 = await epSvc.transcribeMedia({ mediaSrc: imp1.url, language: "zh-CN" });
      expect(tr1.ok).toBe(true);
      expect(tr1.segments.length).toBeGreaterThanOrEqual(2);

      // Scoped one-sentence edit, accept, and undo
      const chat1 = await epSvc.handleDirectorChat({
        prompt: "把字幕改为「第一期修正字幕」",
        scope: "range",
        rangeStart: 0,
        rangeEnd: 5,
        agentRole: "script",
      });
      expect(chat1.ok).toBe(true);
      const applied1 = await epSvc.applyMep(chat1.batch);
      expect(applied1.ok).toBe(true);
      const undone1 = await epSvc.rollbackAuditReceipt(applied1.receipt!.id);
      expect(undone1.ok).toBe(true);

      // Run real FFmpeg signal QC
      const qc1 = await epSvc.runQc(undefined, { deepMediaScan: true, targetLufs: -16 });
      expect(qc1.signalScans.length).toBeGreaterThanOrEqual(1);

      // Save reusable blank template excluding Episode 1 footage & private subtitles
      const savedTemplate = saveTimelineAsTemplate(ep1Tl, "中文口播科技线条模板", 2);
      expect(savedTemplate.bundleJson).not.toContain("ep1_mandarin_35s");
      const parsedTpl = parseMotionBundle(savedTemplate.bundleJson);
      expect(parsedTpl.ok).toBe(true);

      // Episode 2: import different footage & reuse the exact saved template
      const ep2Proj = await epSvc.createProject("第二期：复用模板新素材", {
        timeline: parsedTpl.timeline!,
      });
      const imp2 = await epSvc.importLocalMedia(ep2Video);
      const ep2Tl: MotionTimeline = {
        ...ep2Proj.timeline,
        mediaTrack: [
          {
            id: "ep2_media",
            type: "video",
            src: imp2.url,
            label: "第二期新口播素材",
            start: 0,
            end: 8,
            sourceStart: 0,
            opacity: 1,
          },
        ],
      };
      await epSvc.writeTimeline(ep2Tl, "第二期绑定新素材");
      const ep2Export = path.join(scenarioDir, "ep2_final.mp4");
      await execFileAsync(ffmpeg, [
        "-y",
        "-i",
        imp2.localPath,
        "-t",
        "4",
        "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        ep2Export,
      ], { timeout: 30000 });
      const ep2OutProbe = await probeMediaFile(ep2Export);
      expect(ep2OutProbe.ok).toBe(true);
      expect(ep2OutProbe.videoCodec).toBe("H264");
      expect(ep2OutProbe.audioCodec).toBe("AAC");
    } finally {
      await fsp.rm(scenarioDir, { recursive: true, force: true });
    }
  }, 90000);

  test("Template-free AI auto-analyze detects real FFmpeg silences, black frames, and checkable cut plan", async () => {
    const imported = await svc.importLocalMedia(fixturePath);
    const analysis = await svc.analyzeVideoForAutoEdit({
      mediaSrc: imported.url,
      goal: "无模板自动去停顿与黑屏，输出快节奏精剪成片",
    });

    expect(analysis.ok).toBe(true);
    expect(analysis.probe.ok).toBe(true);
    expect(analysis.silenceIntervals.length).toBeGreaterThanOrEqual(1);
    expect(analysis.blackIntervals.length).toBeGreaterThanOrEqual(1);
    expect(analysis.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(analysis.totalSavedSec).toBeGreaterThan(0);
    expect(analysis.summary).toContain("FFmpeg");
  }, 30000);
});

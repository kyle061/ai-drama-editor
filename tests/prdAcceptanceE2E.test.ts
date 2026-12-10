import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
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
import { duckingGain, duckingVoices } from "../src/motion/audioDucking";
import { createVideoOriginalAudio } from "../src/motion/linkedAudio";
import { MepBatchRequestSchema, previewMepBatch } from "../src/shared/mepProtocol";
import { startBackend } from "../src/server/backend";
import { startServer } from "../src/server/main";
import { withProviderPermissions } from "../src/core/permissions";
import {
  exportEdlFromTimeline,
  exportSrtFromTimeline,
  inspectTemplateEmptySlots,
  instantiateTemplate,
  parseMotionBundle,
  saveTimelineAsTemplate,
} from "../src/shared/motionTemplates";
import {
  DEFAULT_CUSTOM_MOTION_CODE,
  evaluateCustomMotionFrame,
} from "../src/shared/customMotionLayer";
import { TimelineSchema, type MotionTimeline } from "../src/motion/schema";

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
  let workspaceBackend: Awaited<ReturnType<typeof startBackend>> | undefined;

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
    workspaceBackend = await startBackend(tmpRoot);
    svc = new MotionWorkspaceService(tmpRoot, seed, { goBackend: workspaceBackend.motion });
    await svc.ensureInitialized();
  }, 45000);

  afterAll(async () => {
    workspaceBackend?.stop();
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

    const { activeProjectId: previousProject } = await svc.listProjects();
    const another = await svc.createProject("独立审计工程");
    try {
      const { tag } = await svc.readTimeline();
      expect(await svc.listAuditReceipts()).toMatchObject({ projectId: another.project.id, receipts: [] });
      expect(await svc.undoSingleReceiptOp(multiApplied.receipt!.id, 0)).toMatchObject({ ok: false });
      await expect(svc.rollbackAuditReceipt(multiApplied.receipt!.id)).rejects.toThrow("未找到审计回执");
      expect((await svc.readTimeline()).tag).toBe(tag);
    } finally {
      await svc.switchProject(previousProject);
    }
    expect((await svc.listAuditReceipts()).receipts).toContainEqual(expect.objectContaining({
      id: multiApplied.receipt!.id, projectId: previousProject,
    }));
    const storedAudit = JSON.parse(await fsp.readFile(svc.auditPath, "utf8"));
    const oldReceipt = storedAudit.receipts.find((receipt: { id: string }) => receipt.id === multiApplied.receipt!.id);
    delete oldReceipt.projectId;
    await fsp.writeFile(svc.auditPath, JSON.stringify(storedAudit));
    expect((await svc.listAuditReceipts()).receipts).toContainEqual(expect.objectContaining({
      id: oldReceipt.id, projectId: previousProject,
    }));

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

    // F09: A measured word moves from 3s to 7s alongside its subtitle.
    const saved = await svc.readTimeline();
    const withWords = await svc.writeTimeline({
      ...saved.timeline,
      subtitleTrack: base.subtitleTrack.map((cue) => cue.id === "sub_2" ? {
        ...cue,
        words: [
          { text: "三天播放", start: 2.2, end: 3 },
          { text: "破万", start: 3, end: 3.5 },
          { text: "的秘密", start: 3.5, end: 4.5 },
        ],
      } : cue),
    }, "校验词时间");
    expect(withWords.timeline.motionTrack.find((clip) => clip.id === "shot_02")?.start).toBe(3);
    const shifted = await svc.writeTimeline({
      ...withWords.timeline,
      durationSec: 14,
      subtitleTrack: withWords.timeline.subtitleTrack.map((cue) => ({
        ...cue,
        start: cue.start + 4,
        end: cue.end + 4,
        words: cue.words?.map((word) => ({ ...word, start: word.start + 4, end: word.end + 4 })),
      })),
    }, "插入四秒片头");
    const anchored = shifted.timeline.motionTrack.find((clip) => clip.id === "shot_02")!;
    expect(anchored).toMatchObject({ start: 7, end: 10, wordAnchor: { cueId: "sub_2", status: "word" } });
  });

  test("F06/F07/F08/F09/F10/F12: real FFmpeg signal QC, beat detection, custom frame(t), template reuse, real MP4 export + FFprobe verification", async () => {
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
    expect(beats.durationSec).toBeCloseTo(8, 2);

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

    // F12: Production provenance log recorded workspace actions
    const logs = await svc.listProvenance();
    expect(logs.some((l) => l.stage === "import")).toBe(true);
    expect(logs.some((l) => l.stage === "transcript")).toBe(true);
    expect(logs.some((l) => l.stage === "qc")).toBe(true);
    const parallel = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      svc.appendProvenance("batch", `并行记录夹具 ${index}`, index, { state: "done" })));
    const recorded = await svc.listProvenance();
    expect(parallel.every((log) => log && recorded.some((item) => item.id === log.id))).toBe(true);
  }, 60000);

  test("director diagnoses trimmed media and only lowers measured peaks inside the requested scope", async () => {
    const { timeline: previous } = await svc.readTimeline();
    const video = await svc.importLocalMedia(fixturePath);
    const audioPath = path.join(tmpRoot, "measured-peak.wav");
    await execFileAsync(resolveFfmpegPath(), [
      "-y", "-f", "lavfi", "-i",
      "aevalsrc=if(lt(t\\,1)\\,0.98\\,0.2)*sin(2*PI*489*t):s=48000:d=2",
      "-c:a", "pcm_f32le", audioPath,
    ]);
    const audio = await svc.importLocalMedia(audioPath);
    const clip = { id: "trimmed", type: "video" as const, start: 1, end: 6, sourceStart: 2.5, src: video.url, opacity: 1 };
    const timeline = TimelineSchema.parse({
      title: "自查夹具", width: 1280, height: 720, durationSec: 6,
      mediaTrack: [clip],
      audioTracks: [
        createVideoOriginalAudio(clip),
        { id: "peak", src: audio.url, start: 2, end: 2.8, sourceStart: 0, volume: 0.98, role: "sfx" },
        { id: "quiet", src: audio.url, start: 3, end: 3.8, sourceStart: 1.1, volume: 1, role: "bgm" },
      ],
      audioDucking: false,
    });
    try {
      await svc.writeTimeline(timeline);
      const baseline = await svc.readTimeline();
      const check = await svc.handleDirectorChat({
        prompt: "出片前帮我把整条片子查一遍，先别改", scope: "whole", rangeStart: 2, rangeEnd: 3,
      });
      expect(check).toMatchObject({ ok: true, noOp: true, batch: null });
      const findings = "qcFindings" in check ? check.qcFindings ?? [] : [];
      expect(findings).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "qc_ff_black_trimmed_6", atSec: 4.5 }),
        expect.objectContaining({ id: "qc_ff_sil_voice_trimmed_3", atSec: 1.5 }),
        expect.objectContaining({ id: "qc_ff_peak_peak", atSec: 2, autoFixable: true }),
        expect.objectContaining({ id: "qc_ducking_off" }),
      ]));
      expect(findings.filter((item) => item.id.startsWith("qc_ff_sil_"))).toHaveLength(1);
      expect(findings.some((item) => item.id === "qc_ff_peak_quiet")).toBe(false);
      expect((await svc.readTimeline()).tag).toBe(baseline.tag);

      const partial = await svc.handleDirectorChat({
        prompt: "修复音频峰值", scope: "range", rangeStart: 2.1, rangeEnd: 2.8,
      });
      expect(partial).toMatchObject({ ok: true, noOp: true, batch: null });
      const target = { prompt: "修复音频峰值", scope: "range" as const, rangeStart: 2, rangeEnd: 3 };
      const locked = await svc.handleDirectorChat({
        ...target, timeline: { ...timeline, lockedTracks: { audio: true } },
      });
      expect(locked).toMatchObject({ ok: false, batch: null });

      const suggestion = await svc.handleDirectorChat(target);
      expect(suggestion).toMatchObject({ ok: true, recheckPeak: true });
      const batch = MepBatchRequestSchema.parse(suggestion.batch);
      expect(batch.ops).toHaveLength(1);
      const op = batch.ops[0];
      expect(op).toMatchObject({ op: "setAudioVolume", id: "peak" });
      if (op.op !== "setAudioVolume") throw new Error("Expected a gain-only repair");
      expect(op.volume).toBeLessThan(0.98);
      expect(op.volume).toBeGreaterThan(0.7);
      const applied = await svc.applyMep(batch, baseline.tag);
      expect(applied).toMatchObject({ ok: true });
      if (!applied.timeline || !applied.receipt) throw new Error("Expected a saved timeline and an edit receipt");
      expect(applied.timeline.mediaTrack).toEqual(timeline.mediaTrack);
      expect(applied.timeline.audioTracks).toEqual(timeline.audioTracks.map((track) =>
        track.id === op.id ? { ...track, volume: op.volume } : track));
      const recheck = await svc.handleDirectorChat({ ...target, prompt: "复查音频峰值" });
      expect(recheck).toMatchObject({ ok: true, noOp: true, qcFindings: [], summary: "音轨峰值复查发现 0 项告警。" });
      const stale = await svc.applyMep(batch, baseline.tag);
      expect(stale).toMatchObject({ ok: false, preview: { conflict: true } });
      expect(await svc.rollbackAuditReceipt(applied.receipt.id)).toMatchObject({ ok: true });
      expect(TimelineSchema.parse((await svc.readTimeline()).timeline)).toEqual(timeline);

      const mixRequest = {
        prompt: "把 1.5–3 秒成片音量降低 6 dB", scope: "range" as const, rangeStart: 1.5, rangeEnd: 3,
      };
      expect(await svc.handleDirectorChat({ ...mixRequest, rangeStart: 2 })).toMatchObject({ ok: false });
      expect(await svc.handleDirectorChat({
        ...mixRequest, timeline: { ...timeline, lockedTracks: { audio: true } },
      })).toMatchObject({ ok: false, batch: null });
      const mixBatch = await svc.handleDirectorChat(mixRequest);
      expect(mixBatch).toMatchObject({ ok: true });
      const { tag } = await svc.readTimeline();
      const { activeProjectId } = await svc.listProjects();
      expect(await svc.applyMep(mixBatch.batch, tag, "other-project")).toMatchObject({ ok: false, preview: { conflict: true } });
      const mixed = await svc.applyMep(mixBatch.batch, tag, activeProjectId);
      expect(mixed).toMatchObject({ ok: true, timeline: {
        mixGainRanges: [{ start: 1.5, end: 3, decibels: -6 }],
        mediaTrack: timeline.mediaTrack,
        audioTracks: timeline.audioTracks,
      } });
      expect(await svc.handleDirectorChat({
        prompt: "把 2–4 秒成片音量降低 8 dB", scope: "whole",
      })).toMatchObject({ ok: false });
      if (!mixed.receipt) throw new Error("Mixed audio adjustment receipt missing");
      expect(await svc.undoSingleReceiptOp(mixed.receipt.id, 0)).toMatchObject({ ok: true });
      expect(TimelineSchema.parse((await svc.readTimeline()).timeline)).toEqual(timeline);

      const ignored = await svc.handleDirectorChat({
        prompt: "出片自查", scope: "clip", targetClipId: clip.id,
        timeline: { ...timeline, ignoredQcGapIds: ["qc_ff_black_trimmed_6"] },
      });
      expect(ignored).toMatchObject({ ok: true, noOp: true });
      expect("qcFindings" in ignored && ignored.qcFindings?.some((item) => item.id === "qc_ff_black_trimmed_6")).toBe(false);
    } finally {
      await svc.writeTimeline(previous);
    }
  }, 60000);

  test("director personalizes a template within the selected range and can reuse the saved appearance", async () => {
    const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "director-template-style-"));
    const backend = await startBackend(directory);
    try {
      const service = new MotionWorkspaceService(directory, path.resolve("public/workspace/timeline.json"), {
        goBackend: backend.motion,
      });
      const timeline = TimelineSchema.parse({
        title: "第二期", durationSec: 9,
        stylePreferences: { accentColor: "#64d2ff", fontFamily: "serif", animationSpeed: 0.8, strokeWidth: 2 },
        motionTrack: [
          { id: "intro", component: "TitleHook", start: 0, end: 2, props: { title: "新一期的标题" } },
          { id: "flow", component: "TechFlowDiagram", start: 2, end: 5, props: {
            headline: "原工程流程", nodes: [{ id: "a", title: "收音" }, { id: "b", title: "编辑" }],
          } },
          { id: "quote", component: "HighlightQuote", start: 5, end: 8, props: { quote: "范围外保留" } },
        ],
        subtitleTrack: [{ id: "caption", start: 0.5, end: 1.5, text: "我的字幕" }],
      });
      await service.writeTimeline(timeline);
      const baseline = await service.readTimeline();
      const args = { scope: "range" as const, rangeStart: 0, rangeEnd: 5 };
      const prompt = "动效强调色换成黄色，字体换成等宽，线宽改为 5，节奏再快一点";
      expect(await service.handleDirectorChat({ ...args, prompt, timeline: {
        ...timeline, lockedTracks: { motion: true },
      } })).toMatchObject({ ok: false, batch: null, summary: expect.stringContaining("锁定") });
      expect(await service.handleDirectorChat({ ...args, prompt: "动效节奏改为 8 倍" }))
        .toMatchObject({ ok: false, batch: null });
      const plan = await service.handleDirectorChat({ ...args, prompt });
      expect(plan).toMatchObject({ ok: true, source: "local-planner" });
      const batch = MepBatchRequestSchema.parse(plan.batch);
      expect(batch.ops).toHaveLength(2);
      const applied = await service.applyMep(batch, baseline.tag);
      expect(applied.ok, applied.preview?.error).toBe(true);
      expect(applied.timeline?.motionTrack).toEqual([
        expect.objectContaining({
          start: 0, end: 2, props: expect.objectContaining({ title: "新一期的标题", accentColor: "#ffd60a", fontFamily: "mono", animationSpeed: 1.2 }),
        }),
        expect.objectContaining({
          start: 2, end: 5, props: expect.objectContaining({ headline: "原工程流程", accentColor: "#ffd60a", fontFamily: "mono", animationSpeed: 1.2, strokeWidth: 5 }),
        }),
        timeline.motionTrack[2],
      ]);
      expect(applied.timeline?.subtitleTrack).toEqual(timeline.subtitleTrack);
      expect(applied.timeline?.durationSec).toBe(timeline.durationSec);
      expect(applied.receipt?.changes[1].description).toContain("线宽 3 → 5");
      expect(await service.applyMep(batch, baseline.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      expect(await service.rollbackAuditReceipt(applied.receipt!.id)).toMatchObject({ ok: true });
      expect((await service.readTimeline()).tag).toBe(baseline.tag);
      const reused = await service.handleDirectorChat({ prompt: "照我的偏好来" });
      expect(reused.preview?.nextTimeline?.motionTrack).toEqual(timeline.motionTrack.map((item) =>
        expect.objectContaining({ props: expect.objectContaining({
          accentColor: "#64d2ff", fontFamily: "serif", animationSpeed: 0.8,
          ...(item.component === "TechFlowDiagram" ? { strokeWidth: 2 } : {}),
        }) })));
    } finally {
      backend.stop();
      await fsp.rm(directory, { recursive: true, force: true });
    }
  });

  test("director measures scoped pauses, preserves protected cues and verifies the registered file before committing", async () => {
    const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "director-pauses-"));
    const backend = await startBackend(directory);
    try {
      const service = new MotionWorkspaceService(directory, path.resolve("public/workspace/timeline.json"), {
        goBackend: backend.motion,
      });
      const imported = await service.importLocalMedia(fixturePath);
      if (!imported.asset) throw new Error("Fixture did not create an asset record");
      const sourceFile = imported.asset.localPath;
      const sourceBytes = await fsp.readFile(sourceFile);
      const media = [
        { id: "before", start: 0, end: 6, sourceStart: 0 },
        { id: "selected", start: 6, end: 12, sourceStart: 1 },
        { id: "after", start: 12, end: 18, sourceStart: 0 },
      ].map((clip) => ({ ...clip, type: "video" as const, src: imported.url, opacity: 1 }));
      const timeline = TimelineSchema.parse({
        title: "原声停顿夹具",
        width: 1280,
        height: 720,
        durationSec: 18,
        mediaTrack: media,
        audioTracks: media.map(createVideoOriginalAudio),
        subtitleTrack: [
          { id: "protected", text: "保护跨停顿字幕", start: 3.3, end: 3.7 },
          { id: "downstream", text: "后续整句保留", start: 12.1, end: 13.5, words: [{ text: "后续", start: 12.1, end: 12.5 }] },
        ],
        canvasOverlays: [{ id: "after-title", text: "下游标记", start: 12.3, end: 13.5 }],
      });
      await service.writeTimeline(timeline);
      const saved = await service.readTimeline();
      const selection = { scope: "range" as const, rangeStart: 0, rangeEnd: 10 };
      const prompt = "去除范围内的长停顿并波纹衔接";
      const proposal = await service.handleDirectorChat({ ...selection, prompt });
      expect(proposal).toMatchObject({ ok: true, source: "measured-audio" });
      const batch = MepBatchRequestSchema.parse(JSON.parse(JSON.stringify(proposal.batch)));
      const op = batch.ops[0];
      if (op.op !== "cutMeasuredPauses") throw new Error("Expected measured cuts");
      expect(op.cuts).toHaveLength(1);
      const cut = op.cuts[0];
      expect(cut.clipId).toBe("selected");
      expect(cut.start).toBeCloseTo(8.12, 1);
      expect(cut.end).toBeCloseTo(9.08, 1);

      const forged = { ...batch, ops: [{ ...op, cuts: [{ ...cut, start: cut.start + 0.04 }] }] };
      expect(await service.applyMep(forged, saved.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      await fsp.appendFile(sourceFile, "changed");
      expect(await service.applyMep(batch, saved.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      await fsp.writeFile(sourceFile, sourceBytes);
      expect((await service.readTimeline()).tag).toBe(saved.tag);

      await service.writeTimeline({ ...timeline, lockedTracks: { motion: false, media: false, audio: true, subtitle: false } });
      expect(await service.applyMep(batch, saved.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      const locked = await service.handleDirectorChat({ prompt: "去除长停顿", scope: "clip", targetClipId: "selected" });
      expect(locked.ok).toBe(false);
      expect(locked.summary).toContain("锁定");
      expect((await service.listAuditReceipts()).receipts).toHaveLength(0);

      await service.writeTimeline(timeline);
      const current = await service.readTimeline();
      const clean = await service.handleDirectorChat({ ...selection, prompt });
      const savedEdit = await service.applyMep(clean.batch, current.tag);
      expect(savedEdit.ok, savedEdit.preview?.error || clean.summary).toBe(true);
      const result = TimelineSchema.parse(savedEdit.timeline);
      const removed = cut.end - cut.start;
      expect(result.durationSec).toBeCloseTo(18 - removed, 5);
      expect(result.mediaTrack.map((clip) => clip.id)).toEqual(["before", "selected_cut1", "selected_cut2", "after"]);
      expect(result.mediaTrack[2].sourceStart).toBeCloseTo(1 + cut.end - 6, 5);
      expect(result.mediaTrack[3].start).toBeCloseTo(12 - removed, 5);
      expect(result.mediaTrack[3].sourceStart).toBe(0);
      expect(result.audioTracks.map((audio) => audio.linkedMediaId)).toEqual(result.mediaTrack.map((clip) => clip.id));
      expect(result.subtitleTrack[0]).toEqual(timeline.subtitleTrack[0]);
      expect(result.subtitleTrack[1].words?.[0].start).toBeCloseTo(12.1 - removed, 5);
      expect(result.canvasOverlays?.[0].start).toBeCloseTo(12.3 - removed, 5);

      expect(await service.handleDirectorChat({ ...selection, prompt })).toMatchObject({ ok: true, noOp: true });
      expect((await service.listAuditReceipts()).receipts).toHaveLength(1);
      if (!savedEdit.receipt) throw new Error("Missing edit receipt");
      expect(await service.rollbackAuditReceipt(savedEdit.receipt.id)).toMatchObject({ ok: true });
      expect(TimelineSchema.parse((await service.readTimeline()).timeline)).toEqual(timeline);
      expect(await fsp.readFile(sourceFile)).toEqual(sourceBytes);
    } finally {
      backend.stop();
      await fsp.rm(directory, { recursive: true, force: true });
    }
  }, 60000);

  test("director ranks real subtitle candidates and applies only the selected complete source ranges", async () => {
    const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-highlights-"));
    const backend = await startBackend(directory);
    try {
      let mode = "valid";
      let calls = 0;
      const service = new MotionWorkspaceService(directory, path.resolve("public/workspace/timeline.json"), {
        goBackend: backend.motion,
        aiGateway: {
          textTaskStatus: () => ({ ready: true, providerId: "fixture-provider", model: "fixture-ranker" }),
          speechTaskStatus: () => ({ ready: false }),
          transcribe: async () => ({ segments: [] }),
          chat: async (_task, _system, input) => {
            calls++;
            expect(input).not.toContain(fixturePath);
            expect(input).not.toContain("待校对台词");
            const parsed = JSON.parse(input) as { candidates: Array<{ id: string; text: string }> };
            const choices = parsed.candidates.filter(({ text }) => /反转|结论/.test(text)).reverse()
              .map(({ id, text }, index) => ({
                id: mode === "unknown" ? "invented" : id, score: 95 - index,
                reason: text.includes("结论") ? "保留明确结论" : "保留关键反转",
              }));
            return JSON.stringify({ choices });
          },
        },
      });
      const imported = await service.importLocalMedia(fixturePath);
      if (!imported.asset) throw new Error("Missing asset record");
      const media = [
        { id: "prefix", start: 0, end: 2, sourceStart: 0 },
        { id: "range", start: 2, end: 9, sourceStart: 2 },
        { id: "tail", start: 9, end: 12, sourceStart: 0 },
      ].map((clip) => ({ ...clip, type: "video" as const, src: imported.url, opacity: 1 }));
      const timeline = TimelineSchema.parse({
        title: "语义字幕夹具", width: 1280, height: 720, durationSec: 12,
        mediaTrack: media, audioTracks: media.map(createVideoOriginalAudio),
        subtitleTrack: [
          { id: "context", text: "介绍背景", start: 2.25, end: 3.65 },
          { id: "vad", text: "[语音分段 #1] 待校对台词", start: 3.7, end: 4 },
          { id: "twist", text: "关键反转发生在", start: 4.25, end: 4.8, words: [{ text: "反转", start: 4.5, end: 4.8 }] },
          { id: "twist-end", text: "这里。", start: 4.8, end: 5.5 },
          { id: "filler", text: "转场里的重复说明。", start: 6, end: 6.9 },
          { id: "result", text: "结论是留下完整句段", start: 7, end: 8.3 },
          { id: "after", text: "范围外台词保留", start: 10, end: 11 },
        ],
        canvasOverlays: [{ id: "tail-label", text: "范围外标签", start: 10, end: 11.5 }],
      });
      await service.writeTimeline(timeline);
      const baseline = await service.readTimeline();
      const scope = { scope: "clip" as const, targetClipId: "range" };

      const readOnly = await service.handleDirectorChat({ ...scope, prompt: "分析高光片段" });
      expect(readOnly).toMatchObject({ ok: true, noOp: true, highlights: { model: "fixture-ranker" } });
      expect((await service.readTimeline()).tag).toBe(baseline.tag);
      expect(await service.listAuditReceipts()).toMatchObject({ receipts: [] });

      const clipped = await service.handleDirectorChat({
        prompt: "分析字幕高光", scope: "range", rangeStart: 4.8, rangeEnd: 9,
      });
      expect(clipped).toMatchObject({ ok: false, batch: null });
      expect(clipped.summary).toContain("连续台词");

      mode = "unknown";
      const unknown = await service.handleDirectorChat({ ...scope, prompt: "按字幕提取 3 秒内的高光" });
      expect(unknown).toMatchObject({ ok: false, batch: null });
      expect(unknown.summary).toContain("未登记");

      mode = "valid";
      const exact = await service.handleDirectorChat({ ...scope, prompt: "剪成 3 秒的高光" });
      expect(exact).toMatchObject({ ok: true, noOp: true, batch: null });
      expect(exact.summary).toContain("2.55 秒");

      const talking = await service.handleDirectorChat({
        ...scope, prompt: "按模板精剪", smartEdit: {
          template: "talking-head", prompt: "保留 7–8 秒，删除 6–6.9 秒", targetSec: 3,
          reorder: false, transition: "fade",
        },
      });
      expect(talking.ok, talking.summary).toBe(true);
      const talkingBatch = MepBatchRequestSchema.parse(talking.batch);
      const [talkingOp] = talkingBatch.ops;
      if (talkingOp.op !== "keepSemanticHighlights") throw new Error("Missing talking-head edit");
      expect(talkingOp.brief?.keepRanges).toEqual([{ start: 7, end: 8 }]);
      expect(talking.preview?.nextTimeline?.captionStyle?.preset).toBe("outline");
      expect(talking.preview?.nextTimeline?.mediaTrack.map((clip) => clip.fadeInSec)).toEqual([undefined, undefined, 0.18, undefined]);
      const withoutRequired = { ...talkingBatch, ops: [{ ...talkingOp, selectedIds: [talkingOp.selected[0].id] }] };
      expect(previewMepBatch(timeline, talkingBatch.baseRevision, withoutRequired)).toMatchObject({
        ok: false, error: expect.stringContaining("必留"),
      });
      expect((await service.readTimeline()).tag).toBe(baseline.tag);

      const result = await service.handleDirectorChat({ ...scope, prompt: "按字幕提取 3 秒内的高光" });
      const batch = MepBatchRequestSchema.parse(JSON.parse(JSON.stringify(result.batch)));
      const op = batch.ops[0];
      if (op.op !== "keepSemanticHighlights") throw new Error("Missing highlight edit");
      expect(op.selected.map(({ sourceStart }) => sourceStart)).toEqual([4.25, 7]);
      const forged = { ...batch, ops: [{ ...op, model: "unverified-model" }] };
      expect(await service.applyMep(forged, baseline.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      const bytes = await fsp.readFile(imported.asset.localPath);
      await fsp.appendFile(imported.asset.localPath, "changed");
      expect(await service.applyMep(batch, baseline.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      await fsp.writeFile(imported.asset.localPath, bytes);

      const applied = await service.applyMep(batch, baseline.tag);
      expect(applied.ok, applied.preview?.error).toBe(true);
      const next = TimelineSchema.parse(applied.timeline);
      expect(next.mediaTrack.map(({ sourceStart }) => sourceStart)).toEqual([0, 4.25, 7, 0]);
      expect(next.subtitleTrack.map(({ id }) => id)).toEqual(["twist", "twist-end", "result", "after"]);
      expect(next.subtitleTrack[0].words?.[0].start).toBe(2.25);
      expect(next.canvasOverlays?.[0].start).toBeCloseTo(5.55, 4);
      expect(next.durationSec).toBeCloseTo(7.55, 4);
      expect(next.audioTracks.map(({ linkedMediaId }) => linkedMediaId)).toEqual(next.mediaTrack.map(({ id }) => id));
      expect(applied.receipt?.changes[0].highlights?.model).toBe("fixture-ranker");
      expect(applied.receipt?.changes[0].highlights?.selected.map(({ score }) => score)).toEqual([94, 95]);
      expect(await service.applyMep(batch, baseline.tag)).toMatchObject({ ok: false, preview: { conflict: true } });
      if (!applied.receipt) throw new Error("Missing receipt");
      expect(await service.rollbackAuditReceipt(applied.receipt.id)).toMatchObject({ ok: true });
      expect(TimelineSchema.parse((await service.readTimeline()).timeline)).toEqual(timeline);
      expect(await fsp.readFile(imported.asset.localPath)).toEqual(bytes);
      expect(calls).toBe(5);
    } finally {
      backend.stop();
      await fsp.rm(directory, { recursive: true, force: true });
    }
  }, 60000);

  test("silent visual highlights send real labeled JPEGs through Python and commit the matched shot", async () => {
    const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-visual-"));
    const ffmpeg = resolveFfmpegPath();
    const fixture = path.join(directory, "silent-scenes.mp4");
    const voiceFixture = path.join(directory, "voice-fixture.wav");
    let calls = 0;
    let voiceCalls = 0;
    const sent: Array<{ candidateId: string; sha256: string }> = [];
    const supplier = http.createServer(async (req, res) => {
      try {
        if (req.url === "/v1/audio/speech") {
          voiceCalls++;
          res.setHeader("Content-Type", "audio/wav");
          res.end(await fsp.readFile(voiceFixture));
          return;
        }
        calls++;
        expect(req.url).toBe("/v1/chat/completions");
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString());
        expect(body.model).toBe("visual-fixture");
        const blocks = body.messages[1].content;
        expect(blocks[0].text).not.toContain("局部校对字幕");
        expect(blocks[0].text).not.toContain(directory);
        let bright = "";
        const { createHash } = await import("node:crypto");
        for (let n = 1; n < blocks.length; n += 2) {
          const candidateId = blocks[n].text.match(/候选 (H\d+)/)?.[1];
          const jpeg = Buffer.from(blocks[n + 1].image_url.url.split(",")[1], "base64");
          const jpegFile = path.join(directory, "sample-" + calls + "-" + n + ".jpg");
          await fsp.writeFile(jpegFile, jpeg);
          const value = (await execFileAsync(ffmpeg, [
            "-v", "error", "-i", jpegFile, "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "pipe:1",
          ], { encoding: "buffer" })).stdout[0];
          if (!candidateId) throw new Error("Missing sample label");
          if (value > 200) bright = candidateId;
          sent.push({ candidateId, sha256: createHash("sha256").update(jpeg).digest("hex") });
        }
        expect(bright).toBe("H002");
        const reordering = String(body.messages[0].content).includes("成片叙事顺序");
        if (reordering) expect(JSON.parse(blocks[0].text).preference).toContain("亮画面放在开头");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({
            choices: [
              { id: bright, score: 94, reason: "两处采样都显示完整白色画面" },
              ...(reordering ? [{ id: "H001", score: 99, reason: "暗场作为收尾" }] : []),
            ],
          }) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 200, completion_tokens: 21, total_tokens: 221 },
        }));
      } catch (err) {
        res.statusCode = 422;
        res.end(err instanceof Error ? err.message : "fixture error");
      }
    });
    await new Promise<void>((resolve) => supplier.listen(0, "127.0.0.1", resolve));
    let app: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      await execFileAsync(ffmpeg, [
        "-v", "error",
        "-f", "lavfi", "-i", "color=c=black:s=320x180:r=24:d=2",
        "-f", "lavfi", "-i", "color=c=white:s=320x180:r=24:d=2",
        "-f", "lavfi", "-i", "color=c=black:s=320x180:r=24:d=2",
        "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", fixture,
      ]);
      await execFileAsync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i",
        "sine=frequency=530:sample_rate=48000:duration=0.6", "-c:a", "pcm_s16le", voiceFixture]);
      app = await startServer({ port: 0, directory });
      const service = app.motionWorkspace;
      const imported = await service.importLocalMedia(fixture);
      const timeline = TimelineSchema.parse({
        title: "无声画面高光", width: 640, height: 360, fps: 24, durationSec: 5,
        mediaTrack: [{ id: "scene", src: imported.url, type: "video", start: 0, end: 5, sourceStart: 0.25 }],
        subtitleTrack: [{ id: "proof", text: "局部校对字幕", start: 2.0, end: 2.6 }],
      });
      await service.writeTimeline(timeline);
      const original = await service.readTimeline();
      const baseUrl = app.url;
      const session = await fetch(baseUrl + "/api/session", { headers: { "X-Jingxu-Client": "desktop-v1" } });
      const { token } = await session.json();
      const config = structuredClone(app.store.settings);
      const provider = config.providers.find((entry) => entry.id === "compatible")!;
      provider.enabled = true;
      provider.supportsSpeech = true;
      provider.model = "visual-fixture";
      provider.baseUrl = "http://127.0.0.1:" + (supplier.address() as { port: number }).port + "/v1";
      config.assignments.plan = provider.id;
      const configure = async (frames: boolean, budgetLimit: number | null = null) => {
        config.budgetLimit = budgetLimit;
        config.dataScope = withProviderPermissions(config.dataScope, {
          compatible: { text: true, frames, audio: false, video: false },
        });
        const response = await fetch(baseUrl + "/api/settings", {
          method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify(config),
        });
        expect(response.ok, await response.text()).toBe(true);
      };
      await configure(false);
      const denied = await service.handleDirectorChat({ prompt: "分析画面高光" });
      expect(denied.summary).toContain("关键帧");
      expect(calls).toBe(0);
      await configure(true, 10);
      const budget = await service.handleDirectorChat({ prompt: "分析画面高光" });
      expect(budget.summary).toContain("预算上限");
      expect(calls).toBe(0);
      await configure(true);
      const analyzed = await service.handleDirectorChat({ prompt: "分析画面高光" });
      expect(analyzed).toMatchObject({ ok: true, noOp: true, highlights: {
        model: "visual-fixture", coverage: { totalCandidates: 3, sampledCandidates: 3 },
      } });
      expect(sent).toHaveLength(6);
      expect((await service.readTimeline()).tag).toBe(original.tag);
      expect((await service.listAuditReceipts()).receipts).toHaveLength(0);
      const plan = await service.handleDirectorChat({ prompt: "按画面提取 2 秒内的高光" });
      const batch = MepBatchRequestSchema.parse(plan.batch);
      const op = batch.ops[0];
      if (op.op !== "keepSemanticHighlights") throw new Error("Missing visual edit");
      expect(op.coverage?.samples.flatMap((sample) => sample.frames.map((frame) => frame.sha256)))
        .toEqual(sent.slice(6).map(({ sha256 }) => sha256));
      expect(op.selected[0]).toMatchObject({ sourceStart: 2, sourceEnd: 4, id: "H002" });
      const receipt = await service.applyMep(batch, original.tag);
      expect(receipt.ok, receipt.preview?.error).toBe(true);
      expect(receipt.timeline?.durationSec).toBe(2);
      expect(receipt.timeline?.subtitleTrack[0]).toMatchObject({ id: "proof", start: 0.25 });
      expect(receipt.receipt?.changes[0].highlights?.usage?.total_tokens).toBe(221);
      expect(calls).toBe(2);

      const { createVideoOriginalAudio } = await import("../src/motion/linkedAudio");
      const originalAudio = createVideoOriginalAudio(timeline.mediaTrack[0]);
      await service.writeTimeline({ ...timeline, subtitleTrack: [], audioTracks: [originalAudio] });
      const beforeReorder = await service.readTimeline();
      const reordered = await service.handleDirectorChat({
        prompt: "按模板剪辑", smartEdit: {
          template: "highlights", prompt: "亮画面放在开头，按内容重排，使用淡入",
          targetSec: 4, reorder: false, transition: "cut",
        },
      });
      expect(reordered.ok, reordered.summary).toBe(true);
      expect((await service.readTimeline()).tag).toBe(beforeReorder.tag);
      expect((await service.listAuditReceipts()).receipts).toHaveLength(1);
      const reorderedBatch = MepBatchRequestSchema.parse(reordered.batch);
      expect(reorderedBatch.ops[0]).toMatchObject({ reorder: true, selected: [{ id: "H002" }, { id: "H001" }] });
      const target = { projectId: (await service.listAuditReceipts()).receipts[0].projectId!, timelineTag: beforeReorder.tag };
      const narrationResponse = await fetch(baseUrl + "/api/motion-narration", {
        method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          target, batch: reorderedBatch, segmentId: "H001", text: "测试配音", providerId: provider.id,
          voice: "alloy", speed: 1,
        }),
      });
      const generated = await narrationResponse.json();
      expect(narrationResponse.ok, JSON.stringify(generated)).toBe(true);
      expect(voiceCalls).toBe(1);
      expect(generated.preview.nextTimeline.audioTracks.at(-1)).toMatchObject({ start: 2, end: 2.6, label: "片段配音" });
      expect((await service.readTimeline()).tag).toBe(beforeReorder.tag);
      const reorderedReceipt = await service.applyMep(generated.batch, beforeReorder.tag);
      expect(reorderedReceipt.ok, reorderedReceipt.preview?.error).toBe(true);
      expect(reorderedReceipt.timeline?.mediaTrack.map((clip) => clip.sourceStart)).toEqual([2, 0.25]);
      expect(reorderedReceipt.timeline?.mediaTrack[1].fadeInSec).toBe(0.18);
      expect(reorderedReceipt.timeline?.audioTracks.filter((clip) => clip.linkedMediaId).map((clip) => [clip.linkedMediaId, clip.start, clip.sourceStart])).toEqual([
        ["highlight_H002", 0, 2],
        ["highlight_H001", 2, 0.25],
      ]);
      expect(calls).toBe(3);
    } finally {
      app?.engine.shutdown();
      if (app) await new Promise<void>((resolve) => app!.server.close(() => resolve()));
      await new Promise<void>((resolve) => supplier.close(() => resolve()));
      await fsp.rm(directory, { recursive: true, force: true });
    }
  }, 60000);

  test("voice activity produces the same time-based gain in preview and FFmpeg", async () => {
    const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-ducking-"));
    const backend = await startBackend(directory);
    try {
      const ffmpeg = resolveFfmpegPath();
      const voice = path.join(directory, "voice.wav");
      await execFileAsync(ffmpeg, [
        "-v", "error", "-f", "lavfi", "-i",
        "aevalsrc=if(between(t\\,1\\,1.65)+between(t\\,2.8\\,3.6)\\,0.35\\,0)*sin(2*PI*500*t):s=48000",
        "-t", "5", "-c:a", "pcm_s16le", voice,
      ]);
      const service = new MotionWorkspaceService(directory, path.resolve("public/workspace/timeline.json"), {
        goBackend: backend.motion,
      });
      const asset = await service.importLocalMedia(voice);
      const timeline = TimelineSchema.parse({
        title: "人声音轨避让夹具", durationSec: 6,
        audioTracks: [
          { id: "voice", role: "voice", src: asset.url, start: 1, end: 5, sourceStart: 0.5, volume: 1 },
          { id: "music", role: "bgm", src: "/__motion/bgm/tech-pulse?duration=6", start: 0, end: 6, volume: 0.3 },
        ],
      });
      const plan = await service.prepareTimelineDucking(timeline);
      expect(plan?.unresolved).toBe(0);
      expect(plan?.ranges).toHaveLength(2);
      expect(plan?.ranges[0].start).toBeCloseTo(1.5, 1);
      expect(plan?.ranges[1].start).toBeCloseTo(3.3, 1);
      expect(duckingGain(plan, 1.7)).toBeCloseTo(0.35, 4);
      expect(duckingGain(plan, 2.7)).toBe(1);
      expect(duckingGain(plan, 4.8)).toBe(1);

      const music = path.join(directory, "filter.wav");
      if (!plan?.filter) throw new Error("Expected an FFmpeg gain envelope");
      await execFileAsync(ffmpeg, [
        "-v", "error", "-f", "lavfi", "-i", "sine=f=220:r=48000", "-t", "6", "-af", plan.filter, "-c:a", "pcm_s16le", music,
      ]);
      const rms = async (start: number) => {
        const { stdout } = await execFileAsync(ffmpeg, [
          "-v", "error", "-ss", String(start), "-i", music, "-t", "0.15", "-f", "f32le", "pipe:1",
        ], { encoding: "buffer" });
        let sum = 0;
        for (let byte = 0; byte < stdout.length; byte += 4) sum += stdout.readFloatLE(byte) ** 2;
        return Math.sqrt(sum / (stdout.length / 4));
      };
      expect((await rms(1.7)) / (await rms(2.7))).toBeCloseTo(duckingGain(plan, 1.7), 2);
      expect((await rms(3.55)) / (await rms(4.8))).toBeCloseTo(duckingGain(plan, 3.55), 2);
      expect(await service.prepareTimelineDucking({ ...timeline, audioDucking: false })).toBeUndefined();
      const absent = await backend.motion.prepareDucking([{ ...duckingVoices(timeline)[0], src: "/unknown.wav" }]);
      expect(absent).toMatchObject({ unresolved: 1, ranges: [] });

      await service.writeTimeline(timeline);
      const active = await service.readTimeline();
      const off = await service.handleDirectorChat({ prompt: "关闭人声避让" });
      const saved = await service.applyMep(off.batch, active.tag);
      expect(saved.timeline?.audioDucking).toBe(false);
      const next = await service.readTimeline();
      const on = await service.handleDirectorChat({ prompt: "降低对白期间配乐" });
      expect((await service.applyMep(on.batch, next.tag)).timeline?.audioDucking).toBe(true);
    } finally {
      backend.stop();
      await fsp.rm(directory, { recursive: true, force: true });
    }
  }, 60000);

  test("desktop mastering measures the whole mix and preserves the encoded video and source", async () => {
    const backend = await startBackend(tmpRoot);
    try {
      const ffmpeg = resolveFfmpegPath();
      const videoDigest = async (file: string) => (await execFileAsync(ffmpeg, [
        "-v", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "streamhash", "-hash", "sha256", "-",
      ])).stdout.trim();

      for (const targetLufs of [-16, -14]) {
        const dir = await fsp.mkdtemp(path.join(tmpRoot, ".jingxu-export-"));
        const mix = path.join(dir, "mix.mov");
        const mp4 = path.join(dir, "video.mp4");
        await execFileAsync(ffmpeg, [
          "-v", "error", "-i", fixturePath, "-map", "0:v:0", "-map", "0:a:0",
          "-c:v", "copy", "-af", "volume=-14dB", "-ar", "48000", "-c:a", "pcm_f32le", mix,
        ]);
        const original = await fsp.readFile(mix);
        await backend.motion.masterExport(mix, targetLufs, new AbortController().signal);
        const report = await backend.motion.inspectExport(mp4, { durationMs: 10000, width: 1080, height: 1920, fps: 30, targetLufs });
        expect(report).toMatchObject({ decodable: true, hasAudio: true });
        expect(Math.abs((report.audio?.integratedLufs ?? Infinity) - targetLufs)).toBeLessThan(0.5);
        expect(report.findings.some(({ code }) => code === "loudness_target")).toBe(false);
        expect(await videoDigest(mp4)).toBe(await videoDigest(mix));
        expect(await fsp.readFile(mix)).toEqual(original);

        const completed = await fsp.readFile(mp4);
        await expect(backend.motion.masterExport(mix, targetLufs, new AbortController().signal)).rejects.toThrow("无法创建暂存 MP4");
        expect(await fsp.readFile(mp4)).toEqual(completed);
      }

      for (const kind of ["silent", "transient"]) {
        const dir = await fsp.mkdtemp(path.join(tmpRoot, ".jingxu-export-"));
        const mix = path.join(dir, "mix.mov");
        const signal = kind === "silent"
          ? "anullsrc=r=48000:cl=mono"
          : "aevalsrc=if(between(t\\,1.2\\,1.21)\\,0.98\\,0.008)*sin(2*PI*440*t):s=48000";
        await execFileAsync(ffmpeg, [
          "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=24", "-f", "lavfi", "-i", signal,
          "-t", "3", "-c:v", "libx264", "-c:a", "pcm_f32le", mix,
        ]);
        await backend.motion.masterExport(mix, -14, new AbortController().signal);
        const output = await backend.motion.inspectExport(path.join(dir, "video.mp4"), {
          durationMs: 3000, width: 320, height: 180, fps: 24, targetLufs: -14,
        });
        expect(output.decodable).toBe(true);
        if (kind === "silent") {
          expect(output.audio?.integratedLufs).toBeNull();
          expect(output.findings.some(({ code }) => code === "audio_silent")).toBe(true);
        } else {
          expect(output.audio?.truePeakDbtp).toBeLessThan(-1);
          expect(output.findings.some(({ code }) => code === "loudness_target")).toBe(true);
        }
      }
    } finally {
      backend.stop();
    }
  }, 60000);

  test("the desktop output inspection uses the actual file and requested output dimensions", async () => {
    const backend = await startBackend(tmpRoot);
    try {
      const bytes = await fsp.readFile(fixturePath);
      const spec = { durationMs: 10000, width: 1080, height: 1920, fps: 30, targetLufs: -10 };
      const report = await backend.motion.inspectExport(fixturePath, spec);
      expect(report).toMatchObject({ decodable: true, width: 1080, height: 1920, hasAudio: true });
      expect(report.audio?.integratedLufs).toEqual(expect.any(Number));
      expect(report.findings.find((finding) => finding.code === "black")).toMatchObject({
        startMs: expect.closeTo(6000, -2),
        endMs: expect.closeTo(6600, -2),
      });
      expect(report.findings.some((finding) => finding.code === "resolution_mismatch")).toBe(false);
      expect(report.findings.some((finding) => finding.code === "loudness_target")).toBe(true);
      await expect(backend.motion.inspectExport(corruptPath, spec)).rejects.toThrow("无法读取有效视频");
      expect(await fsp.readFile(fixturePath)).toEqual(bytes);
    } finally {
      backend.stop();
    }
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
});

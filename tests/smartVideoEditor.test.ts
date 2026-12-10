import { describe, expect, it } from "vitest";
import { createBlankMotionProject } from "../src/shared/aduDirectorP0.js";
import {
  analyzePcmWaveform,
  applyVideoFirstAutoEdit,
  executeDirectNaturalCommand,
  removeSilencesFromTimeline,
} from "../src/shared/smartVideoEditor.js";
import {
  computeSmartReframeTrack,
  detectWebCodecsSupport,
} from "../src/shared/smartReframe.js";
import {
  buildFfmpegXfadeFilterGraph,
  parseFfmpegSceneCutStderr,
} from "../src/server/motionMediaProbe.js";

describe("Smart Video Editor: 真实波形静音检测、不挡人精剪与自然语言直出指令", () => {
  it("analyzePcmWaveform detects true silence spans and strong speech peaks", () => {
    const sr = 1000; // 1000 samples/sec for fast deterministic test
    const totalSec = 6;
    const samples = new Float32Array(sr * totalSec);
    // 0.0-1.5s: loud speech (0.4 amplitude)
    for (let i = 0; i < 1500; i++) samples[i] = 0.4 * Math.sin(i * 0.2);
    // 1.5-2.5s: true silence (1.0s)
    // 2.5-6.0s: loud speech
    for (let i = 2500; i < 6000; i++) samples[i] = 0.4 * Math.sin(i * 0.2);

    const wf = analyzePcmWaveform(samples, sr, { minSilenceSec: 0.45 });
    expect(wf.usedRealAudio).toBe(true);
    expect(wf.silentSpans).toHaveLength(1);
    expect(wf.silentSpans[0].start).toBeCloseTo(1.5, 1);
    expect(wf.silentSpans[0].end).toBeCloseTo(2.5, 1);
    expect(wf.energyPeaksSec.length).toBeGreaterThan(0);
  });

  it("removeSilencesFromTimeline preserves sourceStart offsets and natural breath padding", () => {
    const tl = createBlankMotionProject("口播原片");
    tl.durationSec = 10;
    tl.mediaTrack = [
      { id: "v1", type: "video", label: "talk.mp4", src: "blob:talk", start: 0, end: 10, sourceStart: 0, opacity: 1 },
    ];
    const res = removeSilencesFromTimeline(tl, [{ start: 3.0, end: 4.5, avgDb: -50 }], 0.1);
    expect(res.cutCount).toBe(1);
    expect(res.removedSec).toBeCloseTo(1.3, 1);
    expect(res.timeline.mediaTrack).toHaveLength(2);
    expect(res.timeline.mediaTrack[0].start).toBe(0);
    expect(res.timeline.mediaTrack[0].end).toBeCloseTo(3.1, 2);
    expect(res.timeline.mediaTrack[1].start).toBeCloseTo(3.1, 2);
    expect(res.timeline.mediaTrack[1].sourceStart).toBeCloseTo(4.4, 2);
  });

  it("applyVideoFirstAutoEdit keeps real video unobstructed and adds ducked BGM + top safe title", () => {
    const tl = createBlankMotionProject("探店实拍");
    tl.durationSec = 12;
    tl.mediaTrack = [
      { id: "v1", type: "video", label: "shop.mp4", src: "blob:shop", start: 0, end: 12, sourceStart: 0, opacity: 1 },
    ];
    const res = applyVideoFirstAutoEdit(tl, {
      goal: "温暖咖啡店探店",
      silentSpans: [{ start: 0, end: 1.0, avgDb: -55 }],
    });
    expect(res.timeline.motionTrack).toHaveLength(0); // no opaque full-screen card covering video!
    expect(res.timeline.canvasOverlays?.length).toBeGreaterThan(0);
    expect(res.timeline.canvasOverlays![0].y).toBeLessThanOrEqual(0.2); // top safe zone
    const bgm = res.timeline.audioTracks.find((a) => a.role === "bgm");
    expect(bgm).toBeDefined();
    expect(bgm!.volume).toBeLessThanOrEqual(0.25); // ducked for clear voice
  });

  it("executeDirectNaturalCommand handles trim head/tail/range, speed, 9:16, title, and BGM", () => {
    const base = createBlankMotionProject("原片");
    base.durationSec = 12;
    base.mediaTrack = [
      { id: "v1", type: "video", label: "raw.mp4", src: "blob:raw", start: 0, end: 12, sourceStart: 0, opacity: 1 },
    ];

    const head = executeDirectNaturalCommand(base, "把前 3 秒废话剪掉");
    expect(head.timeline.durationSec).toBeCloseTo(9, 1);
    expect(head.timeline.mediaTrack[0].sourceStart).toBeCloseTo(3, 1);

    const tail = executeDirectNaturalCommand(head.timeline, "剪掉结尾 2 秒");
    expect(tail.timeline.durationSec).toBeCloseTo(7, 1);

    const speed = executeDirectNaturalCommand(tail.timeline, "加快 1.4 倍");
    expect(speed.playbackRate).toBe(1.4);
    expect(speed.timeline.durationSec).toBeCloseTo(5, 1);

    const vertical = executeDirectNaturalCommand(speed.timeline, "改成 9:16 竖屏铺满");
    expect(vertical.timeline.width).toBe(1080);
    expect(vertical.timeline.height).toBe(1920);
    expect(vertical.timeline.aspectFitMode).toBe("cover");

    const titled = executeDirectNaturalCommand(vertical.timeline, "加个标题「三秒抓住注意力」");
    expect(titled.timeline.canvasOverlays?.[0].text).toBe("三秒抓住注意力");

    const bgm = executeDirectNaturalCommand(titled.timeline, "配一首轻快背景音乐并避让人声");
    expect(bgm.timeline.audioTracks.some((a) => a.role === "bgm")).toBe(true);

    const muted = executeDirectNaturalCommand(bgm.timeline, "把背景音乐去掉");
    expect(muted.timeline.audioTracks.some((a) => a.role === "bgm")).toBe(false);

    const reframe = executeDirectNaturalCommand(base, "改成 9:16 人脸居中竖屏构图");
    expect(reframe.summary).toContain("智能人脸居中构图");
    expect(reframe.timeline.width).toBe(1080);

    const xfade = executeDirectNaturalCommand(base, "给所有镜头加上丝滑转场");
    expect(xfade.summary).toContain("xfade");
  });

  it("FFmpeg scene-cut parser & xfade + sidechain + loudnorm filtergraph builder", () => {
    const fakeStderr = [
      "[Parsed_showinfo_1 @ 0x1] n:   0 pts:  3200 pts_time:3.200000 pos:123",
      "[Parsed_showinfo_1 @ 0x1] n:   1 pts:  3300 pts_time:3.300000 pos:124", // deduped (<0.4s)
      "[Parsed_showinfo_1 @ 0x1] n:   2 pts:  7850 pts_time:7.850000 pos:456",
    ].join("\n");
    const cuts = parseFfmpegSceneCutStderr(fakeStderr);
    expect(cuts).toEqual([3.2, 7.85]);

    const fg = buildFfmpegXfadeFilterGraph({
      segmentDurationsSec: [4.0, 5.0, 3.0],
      transition: "smoothleft",
      transitionDurationSec: 0.3,
      hasBgmInput: true,
      bgmInputIndex: 3,
      targetLufs: -14,
      truePeakDb: -1.0,
    });
    expect(fg.filterComplex).toContain("xfade=transition=smoothleft");
    expect(fg.filterComplex).toContain("acrossfade");
    expect(fg.filterComplex).toContain("sidechaincompress");
    expect(fg.filterComplex).toContain("loudnorm=I=-14:TP=-1");
    expect(fg.totalOutputSec).toBeCloseTo(11.4, 2);
  });

  it("SmartReframe EMA face centering (1920x1080 -> 9:16) & WebCodecs capability probe", () => {
    const track = computeSmartReframeTrack({
      sourceWidth: 1920,
      sourceHeight: 1080,
      targetAspectRatio: 9 / 16,
      faceSamples: [
        { atSec: 0, centerX: 0.2, centerY: 0.4 },
        { atSec: 1, centerX: 0.8, centerY: 0.4 },
      ],
      smoothingAlpha: 0.5,
    });
    expect(track).toHaveLength(2);
    expect(track[0].cropWidth).toBe(608); // even width for Math.round(1080 * 9/16) = 608
    expect(track[0].cropHeight).toBe(1080);
    // EMA smooths 0.2 -> 0.8 at alpha=0.5 to 0.5
    expect(track[1].normalizedCenterX).toBeCloseTo(0.5, 2);

    const cap = detectWebCodecsSupport();
    expect(["webcodecs-hardware", "ffmpeg-sidecar"]).toContain(cap.recommendedPipeline);
  });
});

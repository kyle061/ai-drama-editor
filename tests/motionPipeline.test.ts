import { describe, expect, test } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
// @ts-expect-error untyped ESM script
import { parseSrtOrVtt } from "../scripts/asr.mjs";
// @ts-expect-error untyped ESM script
import { buildStoryboardTimeline, distillHeadline, groupSegmentsIntoBeats } from "../scripts/auto_storyboard.js";
// @ts-expect-error untyped ESM script
import { encodeWavMono16, generateAllSfx, synthSfxSamples } from "../scripts/generate_sfx.mjs";
// @ts-expect-error untyped ESM script
import { buildFfmpegArgs } from "../scripts/render_video.mjs";
// @ts-expect-error untyped ESM script
import { diffTimelines } from "../scripts/motion_cli.mjs";
import { validateTimeline } from "../src/motion/schema";

describe("motion pipeline scripts", () => {
  test("parses SRT subtitles into timed transcript segments", () => {
    const srt = [
      "1",
      "00:00:00,000 --> 00:00:02,200",
      "还在手动拖时间线吗？",
      "",
      "2",
      "00:00:02,600 --> 00:00:05,800",
      "效率提升 88% 的代码式剪辑来了。",
    ].join("\n");
    const segments = parseSrtOrVtt(srt);
    expect(segments).toHaveLength(2);
    expect(segments[0].start).toBe(0);
    expect(segments[1].end).toBe(5.8);
  });

  test("distills <=10 char headlines and builds valid non-overlapping storyboard", () => {
    const headline = distillHeadline(
      "这是一段非常长而且包含很多标点的测试口播字幕内容！",
      10,
    );
    expect(Array.from(headline).length).toBeLessThanOrEqual(10);

    const beats = groupSegmentsIntoBeats([
      { id: "1", start: 0, end: 2.0, text: "开场白介绍痛点" },
      { id: "2", start: 2.1, end: 3.8, text: "为什么传统方式很慢" },
      { id: "3", start: 4.3, end: 7.5, text: "效率提升 88% 的数据对比" },
      { id: "4", start: 8.0, end: 11.4, text: "真正的核心是结构化表达" },
    ]);
    expect(beats.length).toBeGreaterThanOrEqual(2);

    const timeline = buildStoryboardTimeline(
      {
        durationSec: 12,
        segments: [
          { id: "1", start: 0, end: 3.4, text: "还在手拖时间线吗？" },
          { id: "2", start: 3.6, end: 7.2, text: "效率直接提升 88% 倍速" },
          { id: "3", start: 7.5, end: 11.2, text: "对比传统工作流更省心" },
        ],
      },
      { title: "Auto Test" },
    );

    const validation = validateTimeline(timeline);
    expect(validation.valid).toBe(true);
    expect(timeline.motionTrack[0].component).toBe("TitleHook");
    expect(timeline.motionTrack[1].component).toBe("DataCounter");
  });

  test("generates valid RIFF/WAVE SFX files and FFmpeg -16 LUFS mix args", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "motion-sfx-"));
    const files = await generateAllSfx(tmpDir);
    expect(files).toHaveLength(5);
    const wavBuf = await fsp.readFile(path.join(tmpDir, "whoosh.wav"));
    expect(wavBuf.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wavBuf.subarray(8, 12).toString("ascii")).toBe("WAVE");

    const sampleWav = encodeWavMono16(synthSfxSamples("pop"));
    expect(sampleWav.length).toBeGreaterThan(44);

    const ffArgs = buildFfmpegArgs({
      timeline: {
        fps: 30,
        audioTracks: [],
        motionTrack: [
          {
            id: "s1",
            start: 1.2,
            end: 4.0,
            component: "TitleHook",
            sfx: { name: "whoosh", offsetMs: 50, volume: 0.9 },
            props: {},
          },
        ],
      },
      framesDir: "/tmp/frames",
      outPath: "/tmp/final.mp4",
      rootDir: process.cwd(),
    });
    const joined = ffArgs.join(" ");
    expect(joined).toContain("loudnorm=I=-16:TP=-1.5:LRA=11");
    expect(joined).toContain("adelay=1250|1250");
    expect(joined).toContain("libx264");
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  test("computes structural diff between timeline snapshots", () => {
    const a = {
      motionTrack: [
        { id: "1", props: { title: "A" } },
        { id: "2", props: {} },
      ],
    };
    const b = {
      motionTrack: [
        { id: "1", props: { title: "B" } },
        { id: "3", props: {} },
      ],
    };
    const d = diffTimelines(a, b);
    expect(d.added).toEqual(["3"]);
    expect(d.removed).toEqual(["2"]);
    expect(d.changed).toEqual(["1"]);
  });
});

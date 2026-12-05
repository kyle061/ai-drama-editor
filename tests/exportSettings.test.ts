import { expect, it } from "vitest";
import { containedAreaFraction, prepareMotionExport } from "../src/motion/exportSettings";
import { mediaAspectFit } from "../src/motion/renderFrames";
import { TimelineSchema } from "../src/motion/schema";

it("applies delivery settings to an independent 4:5 snapshot while preserving source tracks", () => {
  const project = TimelineSchema.parse({
    title: "Delivery fixture", width: 1280, height: 720, fps: 24, durationSec: 5,
    burnInSubtitles: true,
    subtitleTrack: [{ id: "cue", start: 0, end: 2, text: "Original text" }],
    audioTracks: [{ id: "voice", role: "voice", src: "voice.wav", start: 0, end: 5 }],
  });
  const output = prepareMotionExport(project, {
    resolution: "original", aspect: "4:5", fit: "blur", fps: 30,
    includeAudio: false, burnInSubtitles: false,
  });
  expect(output).toMatchObject({ width: 720, height: 900, includeAudio: false, timeline: {
    aspectFitMode: "blur", fps: 30, burnInSubtitles: false,
    audioTracks: project.audioTracks, subtitleTrack: project.subtitleTrack,
  } });
  expect(project).toMatchObject({ width: 1280, height: 720, fps: 24, aspectFitMode: "cover", burnInSubtitles: true });
  expect(containedAreaFraction(640, 360, output.width, output.height)).toBeCloseTo(0.45);
  expect(prepareMotionExport(project, { format: "gif", includeAudio: true }).includeAudio).toBe(false);
  expect(prepareMotionExport(project, { format: "wav", includeAudio: false, burnInSubtitles: true }))
    .toMatchObject({ includeAudio: true, timeline: { burnInSubtitles: false } });
});

it("preserves per-clip canvas fit unless export overrides it", () => {
  const saved = TimelineSchema.parse({
    title: "Clip fill fixture", durationSec: 2, aspectFitMode: "contain",
    mediaTrack: [
      { id: "cropped", type: "image", src: "photo.png", start: 0, end: 1, aspectFitMode: "cover" },
      { id: "inherited", type: "image", src: "photo.png", start: 1, end: 2 },
    ],
  });
  const effectiveFits = (timeline: typeof saved) => timeline.mediaTrack.map((clip) => mediaAspectFit(timeline, clip));
  expect(effectiveFits(prepareMotionExport(saved, { aspect: "9:16" }).timeline)).toEqual(["cover", "contain"]);
  expect(effectiveFits(prepareMotionExport(saved, { fit: "blur" }).timeline)).toEqual(["blur", "blur"]);
  expect(effectiveFits(saved)).toEqual(["cover", "contain"]);
});

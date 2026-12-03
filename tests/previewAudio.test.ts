import { describe, expect, it } from "vitest";
import {
  schedulePreviewGain,
  type PreviewEnvelope,
} from "../src/ui/previewAudio";

describe("audio-clock preview envelopes", () => {
  function schedule(changes: Partial<PreviewEnvelope> = {}) {
    const values: Array<[string, number, number?]> = [];
    const param = {
      cancelScheduledValues: (time: number) => values.push(["cancel", time]),
      setValueAtTime: (value: number, time: number) =>
        values.push(["set", value, time]),
      linearRampToValueAtTime: (value: number, time: number) =>
        values.push(["ramp", value, time]),
    } as unknown as AudioParam;
    schedulePreviewGain(param, 10, 2, {
      localMs: 0,
      durationMs: 3000,
      fadeInMs: 1000,
      fadeOutMs: 1000,
      playing: true,
      rate: 1,
      ...changes,
    });
    return values;
  }
  it("schedules both linear ramps, the unchanged middle and exact end", () => {
    expect(schedule()).toEqual([
      ["cancel", 10],
      ["set", 0, 10],
      ["ramp", 2, 11],
      ["ramp", 2, 12],
      ["ramp", 0, 13],
    ]);
  });
  it("seeks into a fade and rescales the remaining schedule for playback rate", () => {
    expect(schedule({ localMs: 2500, rate: 2 })).toEqual([
      ["cancel", 10],
      ["set", 1, 10],
      ["ramp", 0, 10.25],
    ]);
    expect(schedule({ localMs: 500, playing: false })).toEqual([
      ["cancel", 10],
      ["set", 1, 10],
    ]);
  });
  it("unfaded clips hold their gain until the end, without introducing a fade", () => {
    expect(schedule({ fadeInMs: 0, fadeOutMs: 0 })).toEqual([
      ["cancel", 10],
      ["set", 2, 10],
      ["ramp", 2, 13],
      ["set", 0, 13],
    ]);
  });
});

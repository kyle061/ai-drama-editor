import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  autoAlignTimeline,
  defaultPropsFor,
  MotionComponentTypeSchema,
  TimelineSchema,
  validateTimeline,
} from "../src/motion/schema";

describe("motion timeline schema and validator", () => {
  test("validates sample public/workspace/timeline.json cleanly", () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve("public/workspace/timeline.json"), "utf8"),
    );
    const result = validateTimeline(raw);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  test("generates valid default props for all 7 motion components", () => {
    const types = MotionComponentTypeSchema.options;
    expect(types).toHaveLength(7);
    for (const [idx, component] of types.entries()) {
      const timeline = TimelineSchema.parse({
        title: "Component Check",
        durationSec: 30,
        motionTrack: [
          {
            id: `shot_${idx}`,
            start: idx * 4,
            end: idx * 4 + 3.5,
            component,
            props: defaultPropsFor(component),
          },
        ],
      });
      expect(validateTimeline(timeline).valid).toBe(true);
    }
  });

  test("detects track overlaps and resolves them via autoAlignTimeline", () => {
    const bad = TimelineSchema.parse({
      title: "Overlap Check",
      durationSec: 6,
      motionTrack: [
        {
          id: "a",
          start: 0,
          end: 4,
          component: "TitleHook",
          props: defaultPropsFor("TitleHook"),
        },
        {
          id: "b",
          start: 3,
          end: 7,
          component: "KeyPointCard",
          props: defaultPropsFor("KeyPointCard"),
        },
      ],
    });
    const res = validateTimeline(bad);
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === "track_overlap")).toBe(true);
    expect(res.issues.some((i) => i.code === "duration_overflow")).toBe(true);

    const fixed = autoAlignTimeline(bad);
    expect(validateTimeline(fixed).valid).toBe(true);
    expect(fixed.motionTrack[1].start).toBe(4);
    expect(fixed.motionTrack[1].end).toBe(8);
    expect(fixed.durationSec).toBe(8);
  });
});

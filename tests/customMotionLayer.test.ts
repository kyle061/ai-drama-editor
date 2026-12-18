import { expect, test } from "vitest";
import { TimelineSchema, validateTimeline } from "../src/motion/schema";
import { customMotionCodeError, DEFAULT_CUSTOM_MOTION_CODE, evaluateCustomMotionFrame } from "../src/shared/customMotionLayer";

const params = { x: 50, y: 24, scale: 1, text: "原片头" };
const evaluate = (code: string, t = .75) => evaluateCustomMotionFrame(code, t, 3, params);

test("evaluates expression, saved body and named function at the same frame time", () => {
  const first = evaluate(DEFAULT_CUSTOM_MOTION_CODE, 0);
  expect(first).toEqual({ ok: true, value: { x: 50, y: 32, scale: .88, opacity: 0, rotateDeg: 0, text: "原片头" } });
  expect(evaluate(DEFAULT_CUSTOM_MOTION_CODE)).toEqual(evaluate(DEFAULT_CUSTOM_MOTION_CODE));

  const expression = "{ x: params.x + t * 8, text: String(Math.round(progress * 100)) }";
  const body = "const x = params.x + t * 8; return { x, text: String(Math.round(progress * 100)) };";
  const fn = "function frame(t, params) { const x = params.x + t * 8; return { x, text: (progress * 100).toFixed(0) }; }";
  const end = { ok: true, value: { ...params, x: 56, text: "25", opacity: 1, rotateDeg: 0 } };
  expect(evaluate(expression)).toEqual(end);
  expect(evaluate(body)).toEqual(end);
  expect(evaluate(fn)).toEqual(end);
  expect(evaluate("t => t < 1 ? { opacity: .6 } : { opacity: 2 }", 1.5)).toMatchObject({
    ok: true, value: { opacity: 1 },
  });
});

test("rejects unsupported statements, nondeterministic functions and arbitrary data access", () => {
  for (const code of [
    "while (t < 1) {}",
    "return { x: Math.random() };",
    "return { x: viewport.width };",
    "return { x: params.unknown };",
    "return { color: 'blue' };",
    "const x = 20; return { x: };",
    "return { text: 'x' };".repeat(150),
  ]) {
    expect(customMotionCodeError(code)).toBeTruthy();
    expect(evaluate(code)).toMatchObject({ ok: false });
  }
  const timeline = TimelineSchema.parse({
    title: "旧版代码", durationSec: 3,
    canvasOverlays: [{ id: "intro", type: "customCode", start: 0, end: 2, code: "return { x: Math.random() }" }],
  });
  expect(validateTimeline(timeline).issues).toEqual([
    expect.objectContaining({ code: "invalid_motion_code", clipId: "intro", severity: "error" }),
  ]);
});

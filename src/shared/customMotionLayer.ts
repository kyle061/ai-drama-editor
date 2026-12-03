export interface CustomFrameOutput {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotateDeg: number;
  text?: string;
}

const FORBIDDEN_PATTERN =
  /\b(window|document|globalThis|global|self|process|require|import|export|fetch|XMLHttpRequest|WebSocket|eval|Function|constructor|prototype|__proto__|localStorage|sessionStorage|indexedDB|navigator|location|alert|confirm|prompt)\b/;

/**
 * Safely evaluate a deterministic custom motion layer expression `frame(t, params)`.
 * Pure math/string evaluation only — blocks DOM, network, prototype, and global access.
 */
export function evaluateCustomMotionFrame(
  code: string,
  t: number,
  duration: number,
  params: { x: number; y: number; scale: number; text: string },
): { ok: true; value: CustomFrameOutput } | { ok: false; error: string } {
  const trimmed = String(code || "").trim();
  if (!trimmed) {
    return {
      ok: true,
      value: {
        x: params.x,
        y: params.y,
        scale: params.scale,
        opacity: 1,
        rotateDeg: 0,
        text: params.text,
      },
    };
  }
  if (FORBIDDEN_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: "自定义动效代码仅允许纯数学与时间函数，禁止访问 DOM、网络或全局对象",
    };
  }

  try {
    const progress = duration > 0 ? Math.max(0, Math.min(1, t / duration)) : 0;
    const body = trimmed.includes("return ")
      ? `"use strict"; ${trimmed}`
      : `"use strict"; return (${trimmed});`;
    // Shadow global identifiers explicitly inside the function parameter list
    const fn = new Function(
      "t",
      "duration",
      "progress",
      "params",
      "Math",
      "window",
      "document",
      "globalThis",
      "fetch",
      "process",
      body,
    );
    const result = fn(
      t,
      duration,
      progress,
      Object.freeze({ ...params }),
      Math,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );
    const obj = (result && typeof result === "object" ? result : {}) as Record<
      string,
      unknown
    >;
    const num = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    return {
      ok: true,
      value: {
        x: num(obj.x, params.x, 0, 100),
        y: num(obj.y, params.y, 0, 100),
        scale: num(obj.scale, params.scale, 0.2, 4),
        opacity: num(obj.opacity, 1, 0, 1),
        rotateDeg: num(obj.rotateDeg, 0, -360, 360),
        text: typeof obj.text === "string" ? obj.text.slice(0, 160) : params.text,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "自定义动效函数求值失败",
    };
  }
}

export const DEFAULT_CUSTOM_MOTION_CODE = `// Pure deterministic frame(t, duration, progress, params) -> visual state
const ease = 1 - Math.pow(1 - Math.min(1, progress * 2.4), 3);
return {
  x: params.x,
  y: params.y + (1 - ease) * 8,
  scale: params.scale * (0.88 + 0.12 * ease),
  opacity: ease,
  rotateDeg: Math.sin(t * 2.5) * 1.5,
  text: params.text,
};`;

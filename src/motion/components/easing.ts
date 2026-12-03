import type { MotionTheme } from "../schema";

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function progressBetween(
  time: number,
  start: number,
  end: number,
): number {
  if (end <= start) return time >= end ? 1 : 0;
  return clamp01((time - start) / (end - start));
}

export function easeOutCubic(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

export function easeOutBack(t: number): number {
  const u = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

export function springOut(t: number): number {
  const u = clamp01(t);
  if (u === 0 || u === 1) return u;
  return 1 - Math.exp(-7 * u) * Math.cos(10 * u);
}

export function enterExitEnvelope(
  localTime: number,
  duration: number,
  enterDur = 0.42,
  exitDur = 0.28,
): { enter: number; exit: number; opacity: number } {
  const enter = easeOutCubic(localTime / Math.max(0.08, enterDur));
  const remaining = duration - localTime;
  const exit =
    remaining < exitDur ? easeOutCubic(remaining / Math.max(0.08, exitDur)) : 1;
  return { enter, exit, opacity: clamp01(Math.min(enter, exit)) };
}

export interface ThemePalette {
  bg: string;
  glow: string;
  cardBg: string;
  cardBorder: string;
  text: string;
  muted: string;
  subtitleBg: string;
  subtitleText: string;
}

export function getThemePalette(theme: MotionTheme): ThemePalette {
  switch (theme) {
    case "editorial-light":
      return {
        bg: "linear-gradient(160deg, #f5f5f7 0%, #e8e8ed 100%)",
        glow: "rgba(0, 113, 227, 0.14)",
        cardBg: "rgba(255, 255, 255, 0.78)",
        cardBorder: "rgba(0, 0, 0, 0.1)",
        text: "#1d1d1f",
        muted: "#6e6e73",
        subtitleBg: "rgba(29, 29, 31, 0.85)",
        subtitleText: "#ffffff",
      };
    case "liquid-glass":
      return {
        bg: "radial-gradient(circle at 25% 20%, #1c2842 0%, #101218 55%, #090a0d 100%)",
        glow: "rgba(100, 210, 255, 0.22)",
        cardBg: "rgba(32, 36, 46, 0.64)",
        cardBorder: "rgba(255, 255, 255, 0.18)",
        text: "#f5f5f7",
        muted: "#aeaeb2",
        subtitleBg: "rgba(18, 20, 26, 0.78)",
        subtitleText: "#f5f5f7",
      };
    case "midnight-cyan":
      return {
        bg: "radial-gradient(circle at 70% 25%, #0f2933 0%, #0b0e12 65%, #07080a 100%)",
        glow: "rgba(94, 234, 212, 0.18)",
        cardBg: "rgba(18, 24, 28, 0.78)",
        cardBorder: "rgba(100, 210, 255, 0.22)",
        text: "#f5f5f7",
        muted: "#98a2ab",
        subtitleBg: "rgba(10, 14, 18, 0.82)",
        subtitleText: "#f5f5f7",
      };
    case "apple-pro-dark":
    default:
      return {
        bg: "radial-gradient(circle at 50% 22%, #1e2028 0%, #111216 58%, #09090b 100%)",
        glow: "rgba(10, 132, 255, 0.2)",
        cardBg: "rgba(28, 28, 32, 0.76)",
        cardBorder: "rgba(255, 255, 255, 0.14)",
        text: "#f5f5f7",
        muted: "#98989d",
        subtitleBg: "rgba(14, 14, 18, 0.82)",
        subtitleText: "#f5f5f7",
      };
  }
}

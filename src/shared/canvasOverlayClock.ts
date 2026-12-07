import type { CanvasOverlay } from "../motion/schema.js";

interface OverlayWindow {
  start: number;
  end: number;
  animationInSec?: number;
  animationDurationSec?: number;
}

export function canvasOverlayDuration(overlay: OverlayWindow) {
  return overlay.animationDurationSec ?? Math.max(0.1, overlay.end - overlay.start);
}

export function canvasOverlayClock(overlay: OverlayWindow, time: number) {
  const duration = canvasOverlayDuration(overlay);
  const elapsed = Math.round(((overlay.animationInSec ?? 0) + time - overlay.start) * 1e9) / 1e9;
  return { time: Math.min(duration, Math.max(0, elapsed)), duration };
}

export function canvasAnimationPhases(overlay: CanvasOverlay): NonNullable<CanvasOverlay["animationPhases"]> {
  return overlay.animationPhases ?? {
    entrance: overlay.animation === "entrance" ? "pop" : "none",
    exit: overlay.animation === "exit" ? "fade" : "none",
    loop: overlay.animation === "loop" ? "breathe" : "none",
  };
}

export function canvasOverlayFrame(overlay: CanvasOverlay, time: number) {
  const { entrance, exit, loop } = canvasAnimationPhases(overlay);
  const clock = canvasOverlayClock(overlay, time);
  const speed = overlay.animationSpeed ?? 1;
  const easeDuration = Math.min(0.45 / speed, clock.duration * 0.4);
  const enter = entrance === "none" ? 1 : Math.min(1, clock.time / easeDuration);
  const leave = exit === "none" ? 1 : Math.min(1, (clock.duration - clock.time) / easeDuration);
  const pop = entrance === "pop" ? 0.85 + 0.15 * enter : 1;
  const breathe = loop === "breathe" ? 1 + Math.sin(clock.time / clock.duration * Math.PI * 4 * speed) * 0.05 : 1;
  return {
    y: overlay.y + (entrance === "slide-up" ? (1 - enter) * 5 : 0),
    scale: overlay.scale * pop * breathe,
    opacity: enter * leave,
  };
}

export function sliceCanvasOverlay<T extends OverlayWindow>(overlay: T, sourceStart: number, start: number, end: number): T {
  return {
    ...overlay,
    start,
    end,
    animationInSec: (overlay.animationInSec ?? 0) + sourceStart - overlay.start,
    animationDurationSec: canvasOverlayDuration(overlay),
  };
}

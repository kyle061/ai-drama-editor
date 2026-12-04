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

export function sliceCanvasOverlay<T extends OverlayWindow>(overlay: T, sourceStart: number, start: number, end: number): T {
  return {
    ...overlay,
    start,
    end,
    animationInSec: (overlay.animationInSec ?? 0) + sourceStart - overlay.start,
    animationDurationSec: canvasOverlayDuration(overlay),
  };
}

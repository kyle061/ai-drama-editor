import type { CoverFrame } from "./coverFrames";
import { getMotionFrame, mediaAspectFit } from "./renderFrames";
import type { AspectFitMode, MotionTimeline } from "./schema";

export type CoverStyle = "clean" | "tech";

function waitForVideo(video: HTMLVideoElement, ready: () => boolean, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const clean = () => {
      video.removeEventListener("loadeddata", check);
      video.removeEventListener("seeked", check);
      video.removeEventListener("error", fail);
      signal.removeEventListener("abort", abort);
    };
    const check = () => {
      if (!ready()) return;
      clean();
      resolve();
    };
    const fail = () => { clean(); reject(new Error("无法解码封面素材。")); };
    const abort = () => { clean(); reject(signal.reason); };
    video.addEventListener("loadeddata", check);
    video.addEventListener("seeked", check);
    video.addEventListener("error", fail);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else if (video.error) fail();
    else check();
  });
}

export async function renderCoverPng({
  timeline, at, width, height, title, style, frame, fit, preview, signal,
}: {
  timeline: MotionTimeline;
  at: number;
  width: number;
  height: number;
  title: string;
  style: CoverStyle;
  frame?: CoverFrame;
  fit?: AspectFitMode;
  preview?: HTMLVideoElement | null;
  signal: AbortSignal;
}) {
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建封面画布。");
  const { media: active } = getMotionFrame(timeline, at, false);
  const aspectFit = fit ?? mediaAspectFit(timeline, active);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);

  if (active) {
    let ownedVideo: HTMLVideoElement | undefined;
    try {
      let source: HTMLImageElement | HTMLVideoElement;
      let sourceWidth: number;
      let sourceHeight: number;
      if (active.type === "image") {
        const image = new Image();
        image.src = active.src;
        await image.decode();
        source = image;
        sourceWidth = image.naturalWidth;
        sourceHeight = image.naturalHeight;
      } else {
        const atSource = (active.sourceStart ?? 0) + at - active.start;
        const seekTime = (video: HTMLVideoElement) =>
          Number.isFinite(video.duration) ? Math.min(atSource, Math.max(0, video.duration - 0.02)) : atSource;
        const atRequestedFrame = (video: HTMLVideoElement) =>
          video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - seekTime(video)) < 0.05;
        let video = preview;
        if (!video || video.getAttribute("src") !== active.src || !atRequestedFrame(video)) {
          const decoder = document.createElement("video");
          ownedVideo = decoder;
          decoder.muted = true;
          decoder.preload = "auto";
          decoder.playsInline = true;
          decoder.src = active.src;
          await waitForVideo(decoder, () => decoder.readyState >= 2, signal);
          decoder.currentTime = seekTime(decoder);
          await waitForVideo(decoder, () => atRequestedFrame(decoder), signal);
          video = decoder;
        }
        source = video;
        sourceWidth = video.videoWidth;
        sourceHeight = video.videoHeight;
      }
      signal.throwIfAborted();
      if (!sourceWidth || !sourceHeight) throw new Error("当前素材无法读取。");
      const fill = Math.max(width / sourceWidth, height / sourceHeight);
      const contain = Math.min(width / sourceWidth, height / sourceHeight);
      const draw = (scale: number, x = 0.5, y = 0.5) => {
        const w = sourceWidth * scale;
        const h = sourceHeight * scale;
        ctx.drawImage(source, (width - w) * x, (height - h) * y, w, h);
      };
      if (aspectFit === "blur") {
        ctx.save();
        ctx.filter = `blur(${Math.min(width, height) * 0.045}px) brightness(0.72)`;
        draw(fill * 1.16);
        ctx.restore();
      }
      if (aspectFit === "cover") draw(fill, frame?.x, frame?.y);
      else draw(contain);
    } finally {
      if (ownedVideo) {
        ownedVideo.removeAttribute("src");
        ownedVideo.load();
      }
    }
  } else {
    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, "#0b0d14");
    background.addColorStop(1, "#162033");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }

  const shade = ctx.createLinearGradient(0, height * 0.68, 0, height);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.76)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, height * 0.68, width, height * 0.32);
  if (style === "tech") {
    ctx.strokeStyle = timeline.stylePreferences?.accentColor ?? "#64d2ff";
    ctx.lineWidth = Math.max(2, Math.min(width, height) * 0.004);
    ctx.beginPath();
    ctx.moveTo(width * 0.07, height * 0.745);
    ctx.lineTo(width * 0.15, height * 0.745);
    ctx.lineTo(width * 0.17, height * 0.73);
    ctx.lineTo(width * 0.93, height * 0.73);
    ctx.stroke();
  }
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${Math.round(Math.min(width, height) * 0.055)}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(title, width * 0.07, height * 0.86, width * 0.86);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  signal.throwIfAborted();
  if (!png) throw new Error("无法生成封面 PNG。");
  return png;
}

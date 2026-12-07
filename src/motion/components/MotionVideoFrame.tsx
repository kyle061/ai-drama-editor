import type { CSSProperties } from "react";

// Decode independently of the compositor so a new shot cannot paint a stale video layer.
export function MotionVideoFrame({ src, time, style }: { src: string; time: number; style: CSSProperties }) {
  return (
    <>
      <video src={src} muted playsInline preload="auto" aria-hidden="true"
        data-motion-frame-time={time} style={{ display: "none" }} />
      <canvas style={style} aria-hidden="true" />
    </>
  );
}

function waitForVideo(video: HTMLVideoElement, isReady: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const events = ["loadedmetadata", "loadeddata", "seeked", "canplay", "error"];
    const finish = (error?: Error) => {
      clearTimeout(timer);
      for (const event of events) video.removeEventListener(event, check);
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (video.error) finish(new Error("离屏视频无法解码，请检查源素材。"));
      else if (isReady()) finish();
    };
    const timer = window.setTimeout(() => finish(new Error("等待离屏视频解码超时，请检查源素材。")), 5000);
    for (const event of events) video.addEventListener(event, check);
    check();
  });
}

export async function paintMotionVideoFrames(stage: HTMLElement) {
  const videos = stage.querySelectorAll<HTMLVideoElement>("video[data-motion-frame-time]");
  await Promise.all(Array.from(videos, async (video) => {
    const canvas = video.nextElementSibling;
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("离屏视频画布未就绪。");
    const sourceTime = Number(video.dataset.motionFrameTime);
    await waitForVideo(video, () => video.readyState >= HTMLMediaElement.HAVE_METADATA);
    const time = Number.isFinite(video.duration) && sourceTime >= video.duration
      ? Math.max(0, video.duration - 0.001)
      : Math.max(0, sourceTime);
    if (Math.abs(video.currentTime - time) > 0.0001) video.currentTime = time;
    await waitForVideo(video, () => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !video.seeking);
    if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
    if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context || !video.videoWidth || !video.videoHeight) throw new Error("无法绘制解码后的源视频帧。");
    context.globalCompositeOperation = "copy";
    context.drawImage(video, 0, 0);
  }));
}

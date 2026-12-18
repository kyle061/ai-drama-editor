import { canvasOverlayFrame } from "../shared/canvasOverlayClock.js";
import { evaluateCustomMotionLayer } from "../shared/customMotionLayer.js";
import type { MediaClip, MotionTimeline } from "./schema.js";
import { activeCaptionWord, captionWordSpans } from "./captionWords.js";
import { captionTranslation } from "./captionDisplay.js";

export function getMotionFrame(timeline: MotionTimeline, time: number, showSubtitles = true) {
  const visible = (item: { start: number; end: number }) =>
    time >= item.start && time < item.end;
  return {
    media: timeline.mediaTrack.find(visible),
    motion: timeline.hideMotionLayer ? undefined : timeline.motionTrack.find(visible),
    subtitle: showSubtitles ? timeline.subtitleTrack.find(visible) : undefined,
    overlays: timeline.hideMotionLayer ? [] : (timeline.canvasOverlays ?? []).filter(visible),
  };
}

export function mediaAspectFit(timeline: MotionTimeline, clip?: MediaClip) {
  return clip?.aspectFitMode ?? timeline.aspectFitMode ?? "cover";
}

export function photoGalleryFrame(timeline: MotionTimeline, clip: MediaClip | undefined, time: number) {
  if (clip?.type !== "image" || clip.photoMotion !== "gallery") return undefined;
  const halfFrame = 0.5 / timeline.fps;
  const neighbors = timeline.mediaTrack.filter((item) =>
    item !== clip && item.type === "image" && item.photoMotion === "gallery");
  const previous = neighbors.find((item) => Math.abs(item.end - clip.start) < halfFrame);
  const next = neighbors.find((item) => Math.abs(item.start - clip.end) < halfFrame);
  const phase = Math.min(1, Math.max(0, (time - clip.start) / (clip.end - clip.start)));
  return { previous, next, phase };
}

const maxImageBytes = 12 * 1024 * 1024;
const maxSnapshotBytes = 48 * 1024 * 1024;

function stillImageMime(bytes: ArrayBuffer) {
  const data = new DataView(bytes);
  if (data.byteLength < 12) return;
  if (data.getUint16(0) === 0xffd8 && data.getUint8(2) === 0xff) return "image/jpeg";
  if (data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a) return;
  for (let offset = 8; offset <= data.byteLength - 12;) {
    const length = data.getUint32(offset);
    const type = data.getUint32(offset + 4);
    if (length > data.byteLength - offset - 12 || type === 0x6163544c) return; // acTL (APNG)
    if (type === 0x49454e44) return "image/png"; // IEND
    offset += length + 12;
  }
}

// Use the bytes both for the digest and for the stage, so an image replaced at
// the same URL can't be painted under the previous digest.
export async function prepareRenderImages(timeline: MotionTimeline) {
  const overlays = timeline.hideMotionLayer ? [] : timeline.canvasOverlays ?? [];
  const motion = timeline.hideMotionLayer ? [] : timeline.motionTrack;
  const sources = new Set([
    ...timeline.mediaTrack.flatMap((clip) => clip.type === "image" ? [clip.src] : []),
    ...overlays.flatMap((item) => item.type === "image" && item.imageSrc ? [item.imageSrc] : []),
    ...motion.flatMap((clip) => clip.component === "PipOverlay" && clip.props.mediaType === "image"
      ? [clip.props.mediaSrc] : []),
  ].filter((src) => /^\/__motion\/(?:media|linked)\/[^/\\?#]+$/.test(src)));
  const images = new Map<string, string>();
  const digests = new Map<string, string>();
  const candidates = [...sources].slice(0, 64);
  const signal = AbortSignal.timeout(5000);
  let remaining = maxSnapshotBytes;

  const prepare = async (src: string) => {
    try {
      const response = await fetch(src, { cache: "no-store", redirect: "error", signal });
      const size = Number(response.headers.get("content-length"));
      if (!response.ok || !Number.isSafeInteger(size) || size <= 0 || size > maxImageBytes || size > remaining) {
        await response.body?.cancel();
        return;
      }
      remaining -= size;
      const bytes = await response.arrayBuffer();
      const mime = bytes.byteLength === size ? stillImageMime(bytes) : undefined;
      if (!mime) return;
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      images.set(src, url);
      digests.set(url, Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
    } catch {
      // Keep the original source when its bytes cannot be pinned for this export.
    }
  };
  for (let i = 0; i < candidates.length && !signal.aborted && remaining > 0; i += 4) {
    await Promise.all(candidates.slice(i, i + 4).map(prepare));
  }
  return {
    timeline: {
      ...timeline,
      mediaTrack: timeline.mediaTrack.map((item) =>
        item.type === "image" ? { ...item, src: images.get(item.src) ?? item.src } : item),
      canvasOverlays: overlays.map((item) =>
        item.type === "image" && item.imageSrc
          ? { ...item, imageSrc: images.get(item.imageSrc) ?? item.imageSrc } : item),
      motionTrack: motion.map((clip) =>
        clip.component === "PipOverlay" && clip.props.mediaType === "image"
          ? { ...clip, props: { ...clip.props, mediaSrc: images.get(clip.props.mediaSrc) ?? clip.props.mediaSrc } }
          : clip),
    },
    digests,
  };
}

function onlyColorValues(value: object): boolean {
  return Object.entries(value).every(([key, prop]: [string, unknown]) => {
    if (typeof prop === "string" && (key === "color" || key.endsWith("Color"))) {
      return !/[\\]|(?:var|env|attr)\s*\(/i.test(prop) && CSS.supports("color", prop);
    }
    return !prop || typeof prop !== "object" || onlyColorValues(prop);
  });
}

export function motionFrameSignature(timeline: MotionTimeline, time: number, digests: ReadonlyMap<string, string>) {
  const { media, motion, overlays, subtitle } = getMotionFrame(timeline, time, timeline.burnInSubtitles !== false);
  if (media && (media.type === "video" || !digests.has(media.src))) return null;
  const gallery = photoGalleryFrame(timeline, media, time);
  if (gallery && [gallery.previous, gallery.next].some((item) => item && !digests.has(item.src))) return null;
  if (motion && !onlyColorValues(motion.props)) return null;
  let motionProps = motion?.props;
  if (motion?.component === "PipOverlay" && motion.props.mediaSrc) {
    if (motion.props.mediaType === "video") return null;
    if (motion.props.mediaType === "image") {
      const digest = digests.get(motion.props.mediaSrc);
      if (!digest) return null;
      motionProps = { ...motion.props, mediaSrc: digest };
    }
  }
  const overlayKeys = [];
  for (const item of overlays) {
    if (!onlyColorValues(item)) return null;
    const custom = evaluateCustomMotionLayer(item, time);
    if (custom && !custom.ok) return null;
    const digest = item.type === "image" && item.imageSrc ? digests.get(item.imageSrc) : undefined;
    if (item.type === "image" && item.imageSrc && !digest) return null;
    const { start, end, imageSrc, code, animationInSec, animationDurationSec, ...style } = item;
    overlayKeys.push([
      style, digest,
      custom?.value ?? canvasOverlayFrame(item, time),
    ]);
  }
  const spans = timeline.followCaptionWords && subtitle ? captionWordSpans(subtitle) : [];
  const word = activeCaptionWord(spans, time);
  return JSON.stringify([
    media && [digests.get(media.src), media.opacity, mediaAspectFit(timeline, media)],
    gallery && [gallery.phase, ...[gallery.previous, gallery.next].map((item) =>
      item && [digests.get(item.src), item.opacity, mediaAspectFit(timeline, item)])],
    motion && [motion.component, motionProps, time - motion.start, motion.end - motion.start],
    overlayKeys,
    subtitle && [
      subtitle.text, spans.length ? undefined : subtitle.highlightWords,
      timeline.showBilingualCaptions !== false && captionTranslation(subtitle, timeline.captionDisplayLanguage)?.text,
      word && [word.from, word.to],
      timeline.captionStyle,
    ],
  ]);
}

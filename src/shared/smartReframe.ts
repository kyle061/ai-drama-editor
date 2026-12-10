// ============================================================================
// Smart Reframe (16:9 -> 9:16 Face-Centered Smooth Crop) & WebCodecs Export Config
// ============================================================================

export interface FaceDetectionSample {
  atSec: number;
  /** Normalized horizontal center of primary subject face [0..1] */
  centerX: number;
  /** Normalized vertical center [0..1] */
  centerY: number;
  confidence?: number;
}

export interface ReframeKeyframe {
  atSec: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  normalizedCenterX: number;
}

/**
 * Compute smooth, jitter-free crop keyframes for converting source video (e.g. 1920x1080)
 * into a target aspect (e.g. 9:16) while keeping the detected face centered using EMA smoothing.
 */
export function computeSmartReframeTrack(params: {
  sourceWidth: number;
  sourceHeight: number;
  targetAspectRatio?: number; // default 9/16
  faceSamples: FaceDetectionSample[];
  smoothingAlpha?: number; // EMA factor in (0, 1], default 0.25
}): ReframeKeyframe[] {
  const srcW = Math.max(16, params.sourceWidth);
  const srcH = Math.max(16, params.sourceHeight);
  const targetRatio = params.targetAspectRatio ?? 9 / 16;
  const alpha = Math.max(0.05, Math.min(1, params.smoothingAlpha ?? 0.25));

  // Compute maximum crop rectangle fitting inside source frame with target aspect
  let cropW = Math.round(srcH * targetRatio);
  let cropH = srcH;
  if (cropW > srcW) {
    cropW = srcW;
    cropH = Math.round(srcW / targetRatio);
  }
  // Ensure even dimensions for H.264/HEVC codecs
  cropW = Math.max(2, cropW - (cropW % 2));
  cropH = Math.max(2, cropH - (cropH % 2));

  const samples =
    params.faceSamples.length > 0
      ? [...params.faceSamples].sort((a, b) => a.atSec - b.atSec)
      : [{ atSec: 0, centerX: 0.5, centerY: 0.45, confidence: 1 }];

  let smoothX = Math.max(0, Math.min(1, samples[0].centerX));
  const out: ReframeKeyframe[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const clampedX = Math.max(0, Math.min(1, s.centerX));
    smoothX = i === 0 ? clampedX : smoothX + alpha * (clampedX - smoothX);

    const rawLeft = Math.round(smoothX * srcW - cropW / 2);
    const cropX = Math.max(0, Math.min(srcW - cropW, rawLeft));
    const cropY = Math.max(0, Math.min(srcH - cropH, Math.round((srcH - cropH) / 2)));

    out.push({
      atSec: Number(s.atSec.toFixed(3)),
      cropX,
      cropY,
      cropWidth: cropW,
      cropHeight: cropH,
      normalizedCenterX: Number(smoothX.toFixed(4)),
    });
  }

  return out;
}

export interface WebCodecsCapability {
  supported: boolean;
  videoEncoderAvailable: boolean;
  audioEncoderAvailable: boolean;
  recommendedPipeline: "webcodecs-hardware" | "ffmpeg-sidecar";
}

/**
 * Detect native browser/Electron WebCodecs hardware acceleration capability
 * (used by Mediabunny / WebAV pipelines for 10-20x faster local export).
 */
export function detectWebCodecsSupport(): WebCodecsCapability {
  const hasGlobal = typeof globalThis !== "undefined";
  const videoEncoderAvailable =
    hasGlobal && typeof (globalThis as Record<string, unknown>).VideoEncoder === "function";
  const audioEncoderAvailable =
    hasGlobal && typeof (globalThis as Record<string, unknown>).AudioEncoder === "function";
  const supported = videoEncoderAvailable && audioEncoderAvailable;
  return {
    supported,
    videoEncoderAvailable,
    audioEncoderAvailable,
    recommendedPipeline: supported ? "webcodecs-hardware" : "ffmpeg-sidecar",
  };
}

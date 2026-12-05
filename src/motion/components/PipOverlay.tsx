import { useMotionTextTargets } from "./motionTextTargets";
import { useEffect, useRef } from "react";
import { MotionVideoFrame } from "./MotionVideoFrame";
import type { MotionClip, MotionTheme } from "../schema";
import {
  clamp01,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
  springOut,
} from "./easing";

type PipOverlayClip = Extract<MotionClip, { component: "PipOverlay" }>;

export function PipOverlay({
  clip,
  localTime,
  sourceTime,
  captureFrames,
  duration,
  theme,
  scaleFactor,
}: {
  clip: PipOverlayClip;
  localTime: number;
  sourceTime: number;
  captureFrames?: boolean;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
}) {
  const textTarget = useMotionTextTargets();
  const palette = getThemePalette(theme);
  const { props } = clip;
  const { opacity } = enterExitEnvelope(localTime, duration, 0.36, 0.25);
  const videoRef = useRef<HTMLVideoElement>(null);

  const cardEnter = springOut(clamp01(localTime / 0.48));
  const zoomT = easeOutCubic(clamp01((localTime - 0.55) / 0.85));
  const zoomScale = 1 + (props.zoomFocus.scale - 1) * zoomT;
  const calloutReveal = easeOutCubic(clamp01((localTime - 0.7) / 0.4));
  const videoTime = (props.mediaInSec ?? 0) + sourceTime;

  useEffect(() => {
    const el = videoRef.current;
    if (captureFrames || !el || props.mediaType !== "video") return;
    const seek = () => {
      if (el.readyState < 1) return;
      const target = Number.isFinite(el.duration) ? Math.min(videoTime, Math.max(0, el.duration - 0.001)) : videoTime;
      if (Math.abs(el.currentTime - target) > 0.002) el.currentTime = target;
    };
    seek();
    el.addEventListener("loadedmetadata", seek);
    return () => el.removeEventListener("loadedmetadata", seek);
  }, [videoTime, props.mediaSrc, props.mediaType, captureFrames]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: `${56 * scaleFactor}px ${44 * scaleFactor}px`,
        opacity,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 920 * scaleFactor,
          transform: `translateY(${(1 - cardEnter) * 32 * scaleFactor}px) scale(${0.95 + 0.05 * cardEnter})`,
        }}
      >
        <div
          style={{
            marginBottom: 18 * scaleFactor,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <strong
            {...textTarget("title")}
            style={{
              color: palette.text,
              fontSize: 34 * scaleFactor,
              fontWeight: 700,
              letterSpacing: "-0.02em",
            }}
          >
            {props.title}
          </strong>
          {props.mediaType === "demo" && <span
            style={{
              padding: `${5 * scaleFactor}px ${12 * scaleFactor}px`,
              borderRadius: 9999,
              background: `${props.accentColor}26`,
              border: `1px solid ${props.accentColor}66`,
              color: props.accentColor,
              fontSize: 18 * scaleFactor,
              fontWeight: 600,
            }}
          >
            {props.zoomFocus.scale.toFixed(2)}x FOCUS
          </span>}
        </div>

        <div
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "16 / 10",
            borderRadius: props.cornerRadius * scaleFactor,
            overflow: "hidden",
            border: `1.5px solid ${palette.cardBorder}`,
            background: "#0d0f14",
            boxShadow: `0 ${28 * scaleFactor}px ${64 * scaleFactor}px rgba(0,0,0,0.58)`,
          }}
        >
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              transformOrigin: `${props.zoomFocus.x * 100}% ${props.zoomFocus.y * 100}%`,
              transform: `scale(${zoomScale})`,
            }}
          >
            {props.mediaSrc && props.mediaType === "image" ? (
              <img
                src={props.mediaSrc}
                alt={props.title}
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : props.mediaSrc && props.mediaType === "video" && captureFrames ? (
              <MotionVideoFrame key={props.mediaSrc} src={props.mediaSrc} time={videoTime}
                style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            ) : props.mediaSrc && props.mediaType === "video" ? (
              <video
                key={props.mediaSrc}
                ref={videoRef}
                src={props.mediaSrc}
                muted
                playsInline
                preload="auto"
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  padding: 24 * scaleFactor,
                  background:
                    "linear-gradient(145deg, #17191f 0%, #101216 100%)",
                  display: "grid",
                  gridTemplateRows: "auto 1fr",
                  gap: 16 * scaleFactor,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8 * scaleFactor,
                  }}
                >
                  <span
                    style={{
                      width: 11 * scaleFactor,
                      height: 11 * scaleFactor,
                      borderRadius: "50%",
                      background: "#ff5f57",
                    }}
                  />
                  <span
                    style={{
                      width: 11 * scaleFactor,
                      height: 11 * scaleFactor,
                      borderRadius: "50%",
                      background: "#febc2e",
                    }}
                  />
                  <span
                    style={{
                      width: 11 * scaleFactor,
                      height: 11 * scaleFactor,
                      borderRadius: "50%",
                      background: "#28c840",
                    }}
                  />
                  <span
                    style={{
                      marginLeft: 12 * scaleFactor,
                      color: "#8e8e93",
                      fontFamily: '"SF Mono", monospace',
                      fontSize: 16 * scaleFactor,
                    }}
                  >
                    timeline.json — Live Motion Inspector
                  </span>
                </div>
                <div
                  style={{
                    borderRadius: 14 * scaleFactor,
                    border: "1px solid rgba(255,255,255,0.1)",
                    background: "rgba(255,255,255,0.03)",
                    padding: 20 * scaleFactor,
                    fontFamily: '"SF Mono", monospace',
                    fontSize: 17 * scaleFactor,
                    lineHeight: 1.6,
                    color: "#98989d",
                  }}
                >
                  <div>
                    <span style={{ color: "#64d2ff" }}>"component"</span>:{" "}
                    <span style={{ color: "#ffd60a" }}>"PipOverlay"</span>,
                  </div>
                  <div>
                    <span style={{ color: "#64d2ff" }}>"zoomFocus"</span>:{" "}
                    {"{ "}
                    <span style={{ color: "#30d158" }}>
                      scale: {props.zoomFocus.scale}
                    </span>
                    {" }"}
                  </div>
                  <div>
                    <span style={{ color: "#64d2ff" }}>"status"</span>:{" "}
                    <span style={{ color: "#30d158" }}>"synced ✓"</span>
                  </div>
                </div>
              </div>
            )}

            {props.calloutBox && (
              <div
                style={{
                  position: "absolute",
                  left: `${props.calloutBox.x}%`,
                  top: `${props.calloutBox.y}%`,
                  width: `${props.calloutBox.width}%`,
                  height: `${props.calloutBox.height}%`,
                  border: `2.5px solid ${props.accentColor}`,
                  borderRadius: 12 * scaleFactor,
                  background: `${props.accentColor}1a`,
                  boxShadow: `0 0 ${24 * scaleFactor}px ${props.accentColor}66`,
                  opacity: calloutReveal,
                  transform: `scale(${0.92 + 0.08 * calloutReveal})`,
                }}
              >
                <span
                  style={{
                    position: "absolute",
                    top: -34 * scaleFactor,
                    left: 0,
                    padding: `${4 * scaleFactor}px ${12 * scaleFactor}px`,
                    borderRadius: 9999,
                    background: props.accentColor,
                    color: "#ffffff",
                    fontSize: 17 * scaleFactor,
                    fontWeight: 650,
                    whiteSpace: "nowrap",
                    boxShadow: `0 ${6 * scaleFactor}px ${16 * scaleFactor}px rgba(0,0,0,0.45)`,
                  }}
                >
                  {props.calloutBox.label}
                </span>
              </div>
            )}
          </div>
        </div>

        {props.caption && (
          <p
            {...textTarget("caption")}
            style={{
              margin: `${18 * scaleFactor}px 0 0`,
              color: palette.muted,
              fontSize: 24 * scaleFactor,
              textAlign: "center",
            }}
          >
            {props.caption}
          </p>
        )}
      </div>
    </div>
  );
}

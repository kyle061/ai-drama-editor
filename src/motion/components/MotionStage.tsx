import React, { useEffect, useMemo, useRef } from "react";
import type { MotionTimeline } from "../schema";
import { getThemePalette } from "./easing";
import { TitleHook } from "./TitleHook";
import { KeyPointCard } from "./KeyPointCard";
import { DataCounter } from "./DataCounter";
import { SplitCompare } from "./SplitCompare";
import { HighlightQuote } from "./HighlightQuote";
import { PipOverlay } from "./PipOverlay";
import { TechFlowDiagram } from "./TechFlowDiagram";

export const MotionStage = React.memo(function MotionStage({
  timeline,
  currentTimeSec,
  displayWidth,
  displayHeight,
  playing = false,
  playbackRate = 1,
  showSafeArea = false,
}: {
  timeline: MotionTimeline;
  currentTimeSec: number;
  displayWidth: number;
  displayHeight: number;
  playing?: boolean;
  playbackRate?: number;
  showSafeArea?: boolean;
}) {
  const palette = getThemePalette(timeline.theme);
  const scaleFactor = displayWidth / timeline.width;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playPendingRef = useRef(false);

  const activeMedia = timeline.mediaTrack.find(
    (m) => currentTimeSec >= m.start && currentTimeSec < m.end,
  );
  const activeMotion = timeline.motionTrack.find(
    (c) => currentTimeSec >= c.start && currentTimeSec < c.end,
  );
  const activeSub = timeline.subtitleTrack.find(
    (s) => currentTimeSec >= s.start && currentTimeSec < s.end,
  );

  const targetVideoTime =
    activeMedia && activeMedia.type === "video"
      ? Math.max(
          0,
          (activeMedia.sourceStart ?? 0) +
            Math.max(0, currentTimeSec - activeMedia.start),
        )
      : 0;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeMedia || activeMedia.type !== "video") return;

    const applySeek = () => {
      if (el.readyState < 1) return;
      const clamped = Number.isFinite(el.duration) && el.duration > 0
        ? Math.min(targetVideoTime, Math.max(0, el.duration - 0.02))
        : targetVideoTime;
      const drift = Math.abs(el.currentTime - clamped);
      if (!playing) {
        if (!el.paused) el.pause();
        if (drift > 0.02) {
          try {
            el.currentTime = clamped;
          } catch {
            // ignore seek before decode ready
          }
        }
      } else {
        el.playbackRate = playbackRate;
        if (drift > 0.22) {
          try {
            el.currentTime = clamped;
          } catch {
            // ignore
          }
        }
        if (el.paused && !playPendingRef.current) {
          playPendingRef.current = true;
          void el
            .play()
            .catch(() => undefined)
            .finally(() => {
              playPendingRef.current = false;
            });
        }
      }
    };

    if (el.readyState >= 1) {
      applySeek();
    } else {
      el.addEventListener("loadedmetadata", applySeek, { once: true });
      return () => el.removeEventListener("loadedmetadata", applySeek);
    }
  }, [activeMedia?.id, activeMedia?.src, activeMedia?.type, targetVideoTime, playing, playbackRate]);

  const subtitleTokens = useMemo(() => {
    if (!activeSub) return null;
    const highlights = (activeSub.highlightWords || []).filter(Boolean);
    const highlightSet = new Set(highlights);
    if (!highlights.length) {
      return [{ text: activeSub.text, highlighted: false }];
    }
    const regex = new RegExp(
      `(${highlights.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
      "g",
    );
    return activeSub.text.split(regex).map((part) => ({
      text: part,
      highlighted: highlightSet.has(part),
    }));
  }, [activeSub?.id, activeSub?.text, activeSub?.highlightWords]);

  const renderMotionComponent = () => {
    if (!activeMotion) return null;
    const localTime = Math.max(0, currentTimeSec - activeMotion.start);
    const duration = Math.max(0.1, activeMotion.end - activeMotion.start);

    switch (activeMotion.component) {
      case "TitleHook":
        return (
          <TitleHook
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "KeyPointCard":
        return (
          <KeyPointCard
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "DataCounter":
        return (
          <DataCounter
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "SplitCompare":
        return (
          <SplitCompare
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "HighlightQuote":
        return (
          <HighlightQuote
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "PipOverlay":
        return (
          <PipOverlay
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
      case "TechFlowDiagram":
        return (
          <TechFlowDiagram
            clip={activeMotion}
            localTime={localTime}
            duration={duration}
            theme={timeline.theme}
            scaleFactor={scaleFactor}
          />
        );
    }
  };

  const renderSubtitle = () => {
    if (!activeSub || !subtitleTokens) return null;

    return (
      <div
        style={{
          position: "absolute",
          left: "6%",
          right: "6%",
          bottom: "8%",
          display: "flex",
          justifyContent: "center",
          pointerEvents: "none",
          zIndex: 4,
        }}
      >
        <div
          style={{
            padding: `${12 * scaleFactor}px ${22 * scaleFactor}px`,
            borderRadius: 16 * scaleFactor,
            background: palette.subtitleBg,
            border: "1px solid rgba(255, 255, 255, 0.14)",
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
            color: palette.subtitleText,
            fontSize: 32 * scaleFactor,
            fontWeight: 620,
            lineHeight: 1.4,
            textAlign: "center",
            boxShadow: `0 ${10 * scaleFactor}px ${28 * scaleFactor}px rgba(0,0,0,0.45)`,
          }}
        >
          {subtitleTokens.map((token, idx) =>
            token.highlighted ? (
              <span
                key={idx}
                style={{
                  color: "#ffd60a",
                  fontWeight: 760,
                }}
              >
                {token.text}
              </span>
            ) : (
              <span key={idx}>{token.text}</span>
            ),
          )}
          {timeline.showBilingualCaptions !== false && activeSub.translation && (
            <div
              style={{
                marginTop: 4 * scaleFactor,
                fontSize: 22 * scaleFactor,
                fontWeight: 500,
                opacity: 0.84,
              }}
            >
              {activeSub.translation}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      data-motion-stage="true"
      style={{
        position: "relative",
        width: displayWidth,
        height: displayHeight,
        overflow: "hidden",
        background: palette.bg,
        fontFamily:
          '"SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
        userSelect: "none",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          background: `radial-gradient(circle at 50% 35%, ${palette.glow} 0%, transparent 65%)`,
          pointerEvents: "none",
        }}
      />

      {activeMedia && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            opacity: activeMedia.opacity ?? 1,
            background: "#000000",
          }}
        >
          {activeMedia.type === "image" ? (
            <img
              src={activeMedia.src}
              alt={activeMedia.label || ""}
              style={{
                width: "100%",
                height: "100%",
                objectFit: timeline.aspectFitMode === "contain" ? "contain" : "cover",
              }}
            />
          ) : (
            <video
              ref={videoRef}
              key={activeMedia.src}
              src={activeMedia.src}
              muted
              playsInline
              preload="auto"
              style={{
                width: "100%",
                height: "100%",
                objectFit: timeline.aspectFitMode === "contain" ? "contain" : "cover",
              }}
            />
          )}
        </div>
      )}

      {!timeline.hideMotionLayer && renderMotionComponent()}
      {renderSubtitle()}

      {showSafeArea && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: "8% 7%",
            border: "1px dashed rgba(255, 214, 10, 0.55)",
            borderRadius: 10 * scaleFactor,
            pointerEvents: "none",
            zIndex: 8,
          }}
        >
          <span
            style={{
              position: "absolute",
              top: 4,
              left: 6,
              fontSize: Math.max(10, 18 * scaleFactor),
              color: "rgba(255, 214, 10, 0.8)",
              fontWeight: 600,
              letterSpacing: "0.04em",
            }}
          >
            SAFE AREA
          </span>
        </div>
      )}
    </div>
  );
});

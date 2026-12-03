import type { MotionTimeline } from "../schema";
import { getThemePalette } from "./easing";
import { TitleHook } from "./TitleHook";
import { KeyPointCard } from "./KeyPointCard";
import { DataCounter } from "./DataCounter";
import { SplitCompare } from "./SplitCompare";
import { HighlightQuote } from "./HighlightQuote";
import { PipOverlay } from "./PipOverlay";
import { TechFlowDiagram } from "./TechFlowDiagram";

export function MotionStage({
  timeline,
  currentTimeSec,
  displayWidth,
  displayHeight,
}: {
  timeline: MotionTimeline;
  currentTimeSec: number;
  displayWidth: number;
  displayHeight: number;
}) {
  const palette = getThemePalette(timeline.theme);
  const scaleFactor = displayWidth / timeline.width;

  const activeMedia = timeline.mediaTrack.find(
    (m) => currentTimeSec >= m.start && currentTimeSec < m.end,
  );
  const activeMotion = timeline.motionTrack.find(
    (c) => currentTimeSec >= c.start && currentTimeSec < c.end,
  );
  const activeSub = timeline.subtitleTrack.find(
    (s) => currentTimeSec >= s.start && currentTimeSec < s.end,
  );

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
    if (!activeSub) return null;
    const highlights = activeSub.highlightWords || [];
    const tokens = activeSub.text.split(
      highlights.length
        ? new RegExp(
            `(${highlights.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
            "g",
          )
        : /$^/,
    );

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
            backdropFilter: "blur(18px)",
            WebkitBackdropFilter: "blur(18px)",
            color: palette.subtitleText,
            fontSize: 32 * scaleFactor,
            fontWeight: 620,
            lineHeight: 1.4,
            textAlign: "center",
            boxShadow: `0 ${10 * scaleFactor}px ${28 * scaleFactor}px rgba(0,0,0,0.45)`,
          }}
        >
          {tokens.map((part, idx) =>
            highlights.includes(part) ? (
              <span
                key={idx}
                style={{
                  color: "#ffd60a",
                  fontWeight: 760,
                }}
              >
                {part}
              </span>
            ) : (
              <span key={idx}>{part}</span>
            ),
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
          }}
        >
          {activeMedia.type === "image" ? (
            <img
              src={activeMedia.src}
              alt={activeMedia.label || ""}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <video
              src={activeMedia.src}
              muted
              playsInline
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          )}
        </div>
      )}

      {renderMotionComponent()}
      {renderSubtitle()}
    </div>
  );
}

import type { CSSProperties } from "react";
import type { CueStyle } from "../core/types";

const accent = "#79f2ce";
const position: CSSProperties = { position: "absolute", pointerEvents: "none" };

export function TechTitleOverlay({
  text,
  style,
  elapsedMs,
  durationMs,
  width,
  height,
}: {
  text: string;
  style: CueStyle;
  elapsedMs: number;
  durationMs: number;
  width: number;
  height: number;
}) {
  // These boundaries and timings mirror the native ASS drawing.
  const opacity = Math.max(
    0,
    Math.min(
      1,
      elapsedMs / Math.min(180, durationMs / 4),
      (durationMs - elapsedMs) / Math.min(140, durationMs / 4),
    ),
  );
  const scan = Math.min(1, elapsedMs / Math.min(700, durationMs));
  const stroke = `${(Math.max(2, Math.floor(Math.min(width, height) / 360)) / width) * 100}cqw`;
  return (
    <div
      data-tech-title=""
      style={{ ...position, inset: 0, opacity, zIndex: 4 }}
    >
      <div
        aria-hidden="true"
        style={{
          ...position,
          left: "8%",
          right: "8%",
          top: "8%",
          height: "20%",
          background: style.background,
          borderTop: `${stroke} solid ${accent}55`,
          borderBottom: `${stroke} solid ${accent}55`,
        }}
      />
      {(["left", "right"] as const).flatMap((side) =>
        (["top", "bottom"] as const).map((edge) => (
          <div
            key={side + edge}
            aria-hidden="true"
            style={{
              ...position,
              [side]: "8%",
              [edge]: edge === "top" ? "8%" : "72%",
              width: "3%",
              height: "3%",
              borderInlineStart:
                side === "left" ? `${stroke} solid ${accent}` : undefined,
              borderInlineEnd:
                side === "right" ? `${stroke} solid ${accent}` : undefined,
              borderTop:
                edge === "top" ? `${stroke} solid ${accent}` : undefined,
              borderBottom:
                edge === "bottom" ? `${stroke} solid ${accent}` : undefined,
            }}
          />
        )),
      )}
      <div
        aria-hidden="true"
        style={{
          ...position,
          top: "8%",
          left: `${11 + 73 * scan}%`,
          width: "5%",
          height: stroke,
          background: "#d8fff2",
        }}
      />
      <div
        aria-hidden="true"
        style={{
          ...position,
          left: "13%",
          top: "24%",
          width: "16%",
          height: `calc(1% + ${stroke})`,
          background: accent,
          clipPath: `polygon(0 0,43.75% 0,50% calc(100% - ${stroke}),100% calc(100% - ${stroke}),100% 100%,49% 100%,42.75% ${stroke},0 ${stroke})`,
        }}
      />
      <div
        style={{
          ...position,
          insetInline: "9%",
          top: "17%",
          transform: "translateY(-50%)",
          color: style.color,
          fontFamily: style.fontFamily,
          fontSize: `${(style.fontSize / width) * 100}cqw`,
          fontWeight: 750,
          lineHeight: 1.1,
          overflowWrap: "anywhere",
          textAlign: "center",
        }}
      >
        {text}
      </div>
    </div>
  );
}

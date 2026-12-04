import type { CSSProperties } from "react";
import type { CueStyle } from "../core/types";

const layer: CSSProperties = { position: "absolute", pointerEvents: "none" };

function fontWidth(text: string) {
  return Array.from(text).reduce((width, char) => {
    if ((char.codePointAt(0) ?? 0) > 255) return width + 1.15;
    return width + (/[A-Zmw@%&]/.test(char) ? 1.1 : 0.75);
  }, 0);
}

export function TechFlowOverlay({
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
  const flow = style.techFlow;
  if (!flow) return null;
  const opacity = Math.max(
    0,
    Math.min(
      1,
      elapsedMs / Math.min(180, durationMs / 4),
      (durationMs - elapsedMs) / Math.min(140, durationMs / 4),
    ),
  );
  const strokePx = Math.max(
    1,
    Math.round((flow.strokeWidth * Math.min(width, height)) / 1080),
  );
  const stroke = `${(strokePx / width) * 100}cqw`;
  const slot = 48 / flow.nodes.length;
  const span = Math.min(0.82, 0.75 / flow.speed) * durationMs;
  const size = (pixels: number) => `${(pixels / width) * 100}cqw`;
  const nodeFont = (label: string) =>
    size(
      Math.min(
        width * 0.031,
        height * 0.043,
        (width * 0.5) / Math.max(fontWidth(label), 1),
      ),
    );
  const rect = (
    left: number,
    top: number,
    w: number | string,
    h: number | string,
    background: string,
  ): CSSProperties => ({
    ...layer,
    left: `${left}%`,
    top: `${top}%`,
    width: typeof w === "number" ? `${w}%` : w,
    height: typeof h === "number" ? `${h}%` : h,
    background,
  });
  const labelStyle: CSSProperties = {
    ...layer,
    color: style.color,
    fontFamily: style.fontFamily,
    fontWeight: 700,
    lineHeight: 1.1,
    whiteSpace: "nowrap",
    transform: "translateY(-50%)",
  };
  const rail = `polygon(0 0,0 22%,calc(100% - ${stroke}) 38%,calc(100% - ${stroke}) 62%,0 78%,0 100%,${stroke} 100%,${stroke} 78%,100% 62%,100% 38%,${stroke} 22%,${stroke} 0)`;

  // Match the timed card and circuit geometry in the native ASS renderer.
  return (
    <div data-tech-flow="" style={{ ...layer, inset: 0, zIndex: 2, opacity }}>
      <div aria-hidden="true" style={rect(8, 8, 84, 68, style.background)} />
      <div
        aria-hidden="true"
        style={{
          ...rect(8, 8, 84, 68, "transparent"),
          borderBlock: `${stroke} solid ${flow.accentColor}88`,
        }}
      />
      {[8, 92].flatMap((side) =>
        [8, 71].map((edge) => (
          <div
            key={`${side}-${edge}`}
            aria-hidden="true"
            style={{
              ...rect(side, edge, stroke, 5, flow.accentColor + "88"),
              transform: side === 92 ? "translateX(-100%)" : undefined,
            }}
          />
        )),
      )}
      <div
        style={{
          ...labelStyle,
          left: "8%",
          right: "8%",
          top: "16%",
          textAlign: "center",
          fontSize: size(
            Math.min(
              style.fontSize,
              height * 0.07,
              (width * 0.8) / Math.max(fontWidth(text), 1),
            ),
          ),
        }}
      >
        {text}
      </div>
      {flow.nodes.map((node, index) => {
        const top = 23 + index * slot;
        const center = top + slot / 2;
        const activeAt = (span * (index + 0.25)) / flow.nodes.length;
        const gain = Math.max(
          0,
          Math.min(1, (elapsedMs - activeAt) / Math.min(190, durationMs / 8)),
        );
        const alpha = (base: number) => base + (1 - base) * gain;
        return (
          <div
            key={flow.firstStep + index}
            data-flow-node=""
            data-active={gain >= 1}
          >
            <div
              aria-hidden="true"
              style={rect(22, top + 1, 65, slot - 2, flow.accentColor + "24")}
            />
            <div
              aria-hidden="true"
              style={{
                ...rect(22, top + 1, stroke, slot - 2, flow.accentColor),
                opacity: alpha(1 / 3),
              }}
            />
            <div
              aria-hidden="true"
              style={{
                ...rect(
                  15,
                  center,
                  size(strokePx * 4),
                  size(strokePx * 4),
                  flow.accentColor,
                ),
                transform: "translate(-50%, -50%)",
                opacity: alpha(0.4),
              }}
            />
            {index < flow.nodes.length - 1 && (
              <div
                aria-hidden="true"
                style={{
                  ...rect(
                    15,
                    center,
                    `calc(3% + ${stroke})`,
                    slot,
                    flow.accentColor,
                  ),
                  clipPath: rail,
                  opacity: alpha(0.2),
                }}
              />
            )}
            <span
              style={{
                ...labelStyle,
                left: "25%",
                top: `${center}%`,
                opacity: alpha(118 / 255),
                fontSize: nodeFont("00"),
              }}
            >
              {String(flow.firstStep + index).padStart(2, "0")}
            </span>
            <span
              style={{
                ...labelStyle,
                left: "33%",
                top: `${center}%`,
                opacity: alpha(118 / 255),
                fontSize: nodeFont(node),
              }}
            >
              {node}
            </span>
          </div>
        );
      })}
    </div>
  );
}

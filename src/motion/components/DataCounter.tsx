import { useMotionTextTargets } from "./motionTextTargets";
import type { MotionClip, MotionTheme } from "../schema";
import {
  clamp01,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
} from "./easing";

type DataCounterClip = Extract<MotionClip, { component: "DataCounter" }>;

export function DataCounter({
  clip,
  localTime,
  duration,
  theme,
  scaleFactor,
}: {
  clip: DataCounterClip;
  localTime: number;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
}) {
  const textTarget = useMotionTextTargets();
  const palette = getThemePalette(theme);
  const { props } = clip;
  const { opacity } = enterExitEnvelope(localTime, duration, 0.35, 0.25);
  const headSlide = easeOutCubic(clamp01(localTime / 0.35));

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: `${68 * scaleFactor}px ${52 * scaleFactor}px`,
        opacity,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 900 * scaleFactor,
          marginBottom: 30 * scaleFactor,
          transform: `translateY(${(1 - headSlide) * 20 * scaleFactor}px)`,
        }}
      >
        <h2
          {...textTarget("headline")}
          style={{
            margin: 0,
            color: palette.text,
            fontSize: 44 * scaleFactor,
            fontWeight: 700,
            letterSpacing: "-0.02em",
          }}
        >
          {props.headline}
        </h2>
        {props.caption && (
          <p
            {...textTarget("caption")}
            style={{
              margin: `${10 * scaleFactor}px 0 0`,
              color: palette.muted,
              fontSize: 24 * scaleFactor,
            }}
          >
            {props.caption}
          </p>
        )}
      </div>

      <div
        style={{
          width: "100%",
          maxWidth: 900 * scaleFactor,
          display: "grid",
          gridTemplateColumns:
            props.layout === "cards" && props.metrics.length > 1
              ? "1fr 1fr"
              : "1fr",
          gap: 22 * scaleFactor,
        }}
      >
        {props.metrics.map((m, idx) => {
          const delay = idx * 0.14;
          const countDuration = m.groupDigits ? Math.min(0.95, duration * 0.7) : 0.95;
          const t = easeOutCubic(clamp01((localTime - delay) / countDuration));
          const current = m.from + (m.to - m.from) * t;
          const digits = m.groupDigits
            ? current.toLocaleString("en-US", { minimumFractionDigits: m.decimals, maximumFractionDigits: m.decimals })
            : current.toFixed(m.decimals);
          const formatted = `${m.prefix}${digits}${m.unit}`;
          const barWidth = m.progress * t;

          return (
            <div
              key={m.label + idx}
              style={{
                padding: `${30 * scaleFactor}px ${32 * scaleFactor}px`,
                borderRadius: 24 * scaleFactor,
                background: palette.cardBg,
                border: `1px solid ${palette.cardBorder}`,
                backdropFilter: "blur(26px) saturate(170%)",
                WebkitBackdropFilter: "blur(26px) saturate(170%)",
                boxShadow: `0 ${18 * scaleFactor}px ${44 * scaleFactor}px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.16)`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 16 * scaleFactor,
                  marginBottom: 18 * scaleFactor,
                }}
              >
                <span
                  {...textTarget(`metric-label-${idx}`)}
                  style={{
                    color: palette.muted,
                    fontSize: 25 * scaleFactor,
                    fontWeight: 550,
                  }}
                >
                  {m.label}
                </span>
                <strong
                  style={{
                    fontFamily: '"SF Mono", ui-monospace, monospace',
                    fontVariantNumeric: "tabular-nums",
                    color: props.accentColor,
                    fontSize: 54 * scaleFactor,
                    fontWeight: 750,
                    letterSpacing: "-0.03em",
                  }}
                >
                  {formatted}
                </strong>
              </div>

              <div
                style={{
                  height: 14 * scaleFactor,
                  borderRadius: 9999,
                  background: "rgba(255, 255, 255, 0.1)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${barWidth}%`,
                    height: "100%",
                    borderRadius: 9999,
                    background: `linear-gradient(90deg, ${props.accentColor}cc, ${props.accentColor})`,
                    boxShadow: `0 0 ${16 * scaleFactor}px ${props.accentColor}66`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { useMotionTextTargets } from "./motionTextTargets";
import type { MotionClip, MotionTheme } from "../schema";
import {
  clamp01,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
  springOut,
} from "./easing";

type SplitCompareClip = Extract<MotionClip, { component: "SplitCompare" }>;

export function SplitCompare({
  clip,
  localTime,
  duration,
  theme,
  scaleFactor,
}: {
  clip: SplitCompareClip;
  localTime: number;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
}) {
  const textTarget = useMotionTextTargets();
  const palette = getThemePalette(theme);
  const { props } = clip;
  const { opacity } = enterExitEnvelope(localTime, duration, 0.36, 0.25);

  const firstEnter = springOut(clamp01(localTime / 0.45));
  const secondEnter = springOut(clamp01((localTime - 0.2) / 0.45));
  const horizontal = props.direction === "horizontal";

  const renderSide = (
    side: SplitCompareClip["props"]["before"],
    progress: number,
    slideSign: -1 | 1,
    defaultColor: string,
  ) => {
    const color = side.accentColor || defaultColor;
    const offset = (1 - progress) * 42 * slideSign * scaleFactor;
    const points = side.points.filter((point) => point.trim());
    return (
      <div
        style={{
          flex: 1,
          padding: `${32 * scaleFactor}px ${30 * scaleFactor}px`,
          borderRadius: 26 * scaleFactor,
          background: palette.cardBg,
          border: `1.5px solid ${color}55`,
          backdropFilter: "blur(28px) saturate(175%)",
          WebkitBackdropFilter: "blur(28px) saturate(175%)",
          boxShadow: `0 ${20 * scaleFactor}px ${48 * scaleFactor}px rgba(0,0,0,0.44), inset 0 1px 0 rgba(255,255,255,0.16)`,
          opacity: easeOutCubic(progress),
          transform: horizontal
            ? `translateX(${offset}px)`
            : `translateY(${offset}px)`,
        }}
      >
        <span
          style={{
            display: "inline-block",
            padding: `${6 * scaleFactor}px ${14 * scaleFactor}px`,
            borderRadius: 9999,
            background: `${color}22`,
            border: `1px solid ${color}66`,
            color,
            fontSize: 20 * scaleFactor,
            fontWeight: 650,
            marginBottom: 14 * scaleFactor,
          }}
        >
          {side.badge}
        </span>

        <h3
          {...textTarget(slideSign < 0 ? "before-title" : "after-title")}
          style={{
            margin: 0,
            color: palette.text,
            fontSize: 34 * scaleFactor,
            fontWeight: 700,
            lineHeight: 1.25,
          }}
        >
          {side.title}
        </h3>

        {points.length > 0 && <ul
          style={{
            margin: `${18 * scaleFactor}px 0 0`,
            padding: 0,
            listStyle: "none",
            display: "grid",
            gap: 12 * scaleFactor,
          }}
        >
          {points.map((pt, i) => (
            <li
              key={i}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12 * scaleFactor,
                color: palette.muted,
                fontSize: 24 * scaleFactor,
                lineHeight: 1.4,
              }}
            >
              <span
                style={{
                  width: 10 * scaleFactor,
                  height: 10 * scaleFactor,
                  borderRadius: "50%",
                  background: color,
                  flexShrink: 0,
                }}
              />
              <span>{pt}</span>
            </li>
          ))}
        </ul>}
      </div>
    );
  };

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: `${64 * scaleFactor}px ${52 * scaleFactor}px`,
        opacity,
      }}
    >
      {props.headline && (
        <h2
          {...textTarget("headline")}
          style={{
            margin: `0 0 ${28 * scaleFactor}px`,
            color: palette.text,
            fontSize: 42 * scaleFactor,
            fontWeight: 720,
            letterSpacing: "-0.02em",
            textAlign: "center",
          }}
        >
          {props.headline}
        </h2>
      )}

      <div
        style={{
          display: "flex",
          flexDirection: horizontal ? "row" : "column",
          gap: 22 * scaleFactor,
          width: "100%",
        }}
      >
        {renderSide(props.before, firstEnter, -1, "#ff453a")}
        {renderSide(props.after, secondEnter, 1, "#30d158")}
      </div>
    </div>
  );
}

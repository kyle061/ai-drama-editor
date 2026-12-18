import { useMotionTextTargets } from "./motionTextTargets";
import type { MotionClip, MotionTheme } from "../schema";
import {
  clamp01,
  easeOutBack,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
} from "./easing";

type TitleHookClip = Extract<MotionClip, { component: "TitleHook" }>;

const introDots = Array.from({ length: 240 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 240;
  const radius = Math.sqrt(1 - y * y);
  const angle = i * Math.PI * (3 - Math.sqrt(5));
  return { x: radius * Math.cos(angle), y, z: radius * Math.sin(angle) };
});

export function TitleHook({
  clip,
  localTime,
  duration,
  theme,
  scaleFactor,
  shortSide,
}: {
  clip: TitleHookClip;
  localTime: number;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
  shortSide: number;
}) {
  const textTarget = useMotionTextTargets();
  const palette = getThemePalette(theme);
  const { props } = clip;
  const { opacity } = enterExitEnvelope(localTime, duration, 0.32, 0.25);

  const popProgress = easeOutBack(clamp01(localTime / 0.42));
  const scale = 0.76 + 0.24 * popProgress;
  const shakeEnv =
    props.shake && localTime < 0.34 ? Math.exp(-10 * localTime) : 0;
  const shakeX = shakeEnv * Math.sin(localTime * 58) * 10 * scaleFactor;
  const shakeY = shakeEnv * Math.cos(localTime * 46) * 6 * scaleFactor;

  const sweep = easeOutCubic(clamp01((localTime - 0.18) / 0.46));
  const subReveal = easeOutCubic(clamp01((localTime - 0.24) / 0.38));

  const title = props.title;
  const highlight = props.highlight.trim();
  const splitIdx = highlight ? title.indexOf(highlight) : -1;
  const orbit = localTime * 0.72;
  const cos = Math.cos(orbit);
  const sin = Math.sin(orbit);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: `${80 * scaleFactor}px ${64 * scaleFactor}px`,
        textAlign: "center",
        opacity,
        transform: `translate3d(${shakeX}px, ${shakeY}px, 0) scale(${scale})`,
      }}
    >
      {props.techLines && (
        <div aria-hidden="true" className="motion-intro-lines" style={{ color: props.accentColor }}>
          <div className="motion-intro-grid" />
          <div className="motion-intro-orb" style={{ width: shortSide * 0.62 }}>
            {introDots.map(({ x, y, z }, i) => {
              const depth = x * sin + z * cos;
              const perspective = 0.87 / (1 - depth * 0.2);
              return (
                <i key={i} style={{
                  left: `${50 + (x * cos - z * sin) * perspective * 50}%`,
                  top: `${50 + y * perspective * 50}%`,
                  opacity: 0.12 + 0.76 * Math.max(0, depth),
                  transform: `translate(-50%, -50%) scale(${0.85 + 0.4 * Math.max(0, depth)})`,
                }} />
              );
            })}
          </div>
          {[24, 76].map((top, index) => (
            <div
              className="motion-intro-rule"
              key={top}
              style={{ top: `${top}%`, transformOrigin: index ? "right" : "left", transform: `scaleX(${sweep})` }}
            />
          ))}
        </div>
      )}
      {props.badge && (
        <div
          style={{
            marginBottom: 26 * scaleFactor,
            padding: `${8 * scaleFactor}px ${18 * scaleFactor}px`,
            borderRadius: 9999,
            background: `${props.accentColor}26`,
            border: `1.5px solid ${props.accentColor}88`,
            color: props.accentColor,
            fontSize: 20 * scaleFactor,
            fontWeight: 650,
            letterSpacing: "0.12em",
            backdropFilter: "blur(16px)",
            boxShadow: `0 ${8 * scaleFactor}px ${24 * scaleFactor}px ${props.accentColor}22`,
          }}
        >
          {props.badge}
        </div>
      )}

      <h1
        {...textTarget("title")}
        style={{
          margin: 0,
          color: palette.text,
          fontSize: props.fontSize * scaleFactor,
          fontWeight: 760,
          lineHeight: 1.18,
          letterSpacing: "-0.03em",
          maxWidth: "92%",
          position: "relative",
          overflowWrap: "anywhere",
          textShadow:
            theme === "editorial-light"
              ? "none"
              : `0 ${12 * scaleFactor}px ${32 * scaleFactor}px rgba(0,0,0,0.55)`,
        }}
      >
        {splitIdx >= 0 ? (
          <>
            <span>{title.slice(0, splitIdx)}</span>
            <span
              style={{
                position: "relative",
                display: "inline-block",
                paddingInline: 10 * scaleFactor,
                marginInline: 4 * scaleFactor,
                color: "#111113",
                zIndex: 1,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: `${4 * scaleFactor}px 0`,
                  borderRadius: 12 * scaleFactor,
                  background: props.highlightColor,
                  transformOrigin: "left center",
                  transform: `scaleX(${sweep})`,
                  zIndex: -1,
                  boxShadow: `0 ${6 * scaleFactor}px ${24 * scaleFactor}px ${props.highlightColor}55`,
                }}
              />
              {highlight}
            </span>
            <span>{title.slice(splitIdx + highlight.length)}</span>
          </>
        ) : (
          title
        )}
      </h1>

      {props.subtitle && (
        <p
          {...textTarget("subtitle")}
          style={{
            margin: `${28 * scaleFactor}px 0 0`,
            color: palette.muted,
            fontSize: 28 * scaleFactor,
            fontWeight: 500,
            lineHeight: 1.45,
            maxWidth: "82%",
            opacity: subReveal,
            transform: `translateY(${(1 - subReveal) * 18 * scaleFactor}px)`,
          }}
        >
          {props.subtitle}
        </p>
      )}
    </div>
  );
}

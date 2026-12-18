import { useMotionTextTargets } from "./motionTextTargets";
import { Sparkles, Zap, Layers, Cpu, CheckCircle2, Target } from "lucide-react";
import type { MotionClip, MotionTheme } from "../schema";
import {
  clamp01,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
  springOut,
} from "./easing";

type KeyPointClip = Extract<MotionClip, { component: "KeyPointCard" }>;

const ICONS = {
  sparkles: Sparkles,
  zap: Zap,
  layers: Layers,
  cpu: Cpu,
  check: CheckCircle2,
  target: Target,
};

export function KeyPointCard({
  clip,
  localTime,
  duration,
  theme,
  scaleFactor,
}: {
  clip: KeyPointClip;
  localTime: number;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
}) {
  const textTarget = useMotionTextTargets();
  const palette = getThemePalette(theme);
  const { props } = clip;
  const { opacity } = enterExitEnvelope(localTime, duration, 0.36, 0.25);

  const cardRise = springOut(clamp01(localTime / 0.52));
  const textFade = easeOutCubic(clamp01((localTime - 0.14) / 0.35));
  const Icon = ICONS[props.icon] || Sparkles;

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: `${72 * scaleFactor}px ${56 * scaleFactor}px`,
        opacity,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 880 * scaleFactor,
          padding: `${46 * scaleFactor}px ${44 * scaleFactor}px`,
          borderRadius: 32 * scaleFactor,
          background: palette.cardBg,
          border: `1.5px solid ${palette.cardBorder}`,
          backdropFilter: "blur(32px) saturate(180%)",
          WebkitBackdropFilter: "blur(32px) saturate(180%)",
          boxShadow: `0 ${28 * scaleFactor}px ${70 * scaleFactor}px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.2)`,
          transform: `translateY(${(1 - cardRise) * 44 * scaleFactor}px) scale(${0.94 + 0.06 * cardRise})`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 28 * scaleFactor,
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 72 * scaleFactor,
              height: 72 * scaleFactor,
              borderRadius: 20 * scaleFactor,
              background: `${props.accentColor}24`,
              border: `1.5px solid ${props.accentColor}66`,
              color: props.accentColor,
              boxShadow: `inset 0 1px 0 rgba(255,255,255,0.22)`,
            }}
          >
            <Icon size={36 * scaleFactor} strokeWidth={1.8} />
          </div>

          <span
            {...textTarget("index")}
            style={{
              fontFamily: '"SF Mono", ui-monospace, monospace',
              fontSize: 28 * scaleFactor,
              fontWeight: 700,
              color: props.accentColor,
              letterSpacing: "0.06em",
              opacity: 0.9,
            }}
          >
            {props.index}
          </span>
        </div>

        <h2
          {...textTarget("title")}
          style={{
            margin: 0,
            color: palette.text,
            fontSize: 48 * scaleFactor,
            fontWeight: 700,
            lineHeight: 1.24,
            letterSpacing: "-0.025em",
            opacity: textFade,
            transform: `translateY(${(1 - textFade) * 14 * scaleFactor}px)`,
          }}
        >
          {props.title}
        </h2>

        {props.description && (
          <p
            {...textTarget("description")}
            style={{
              margin: `${20 * scaleFactor}px 0 0`,
              color: palette.muted,
              fontSize: 28 * scaleFactor,
              fontWeight: 460,
              lineHeight: 1.55,
              opacity: textFade,
              transform: `translateY(${(1 - textFade) * 18 * scaleFactor}px)`,
            }}
          >
            {props.description}
          </p>
        )}

        <div
          style={{
            marginTop: 32 * scaleFactor,
            height: 4 * scaleFactor,
            width: `${Math.round(100 * cardRise)}%`,
            borderRadius: 9999,
            background: `linear-gradient(90deg, ${props.accentColor}, transparent)`,
          }}
        />
      </div>
    </div>
  );
}

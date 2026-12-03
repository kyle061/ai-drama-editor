import type { MotionClip, MotionTheme } from "../schema";
import { clamp01, easeOutCubic, getThemePalette, progressBetween } from "./easing";

type TechFlowClip = Extract<MotionClip, { component: "TechFlowDiagram" }>;

const FONT_STACKS: Record<string, string> = {
  "sf-pro":
    '"SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
  pingfang: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  serif: '"Songti SC", "Noto Serif SC", Georgia, serif',
  mono: '"SF Mono", ui-monospace, Menlo, Consolas, monospace',
};

export function TechFlowDiagram({
  clip,
  localTime,
  duration,
  theme,
  scaleFactor,
}: {
  clip: TechFlowClip;
  localTime: number;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
}) {
  const { props } = clip;
  const palette = getThemePalette(theme);
  const s = (px: number) => Math.round(px * scaleFactor * 100) / 100;

  const speed = props.animationSpeed ?? 1;
  const strokeWidth = props.strokeWidth ?? 3;
  const showCornerMarks = props.showCornerMarks ?? true;
  const showPulses = props.showPulses ?? true;
  const fontStack = FONT_STACKS[props.fontFamily || "sf-pro"] || FONT_STACKS["sf-pro"];
  const scaledTime = localTime * speed;

  const enter = easeOutCubic(progressBetween(scaledTime, 0, 0.45));
  const exit = 1 - progressBetween(localTime, Math.max(0.4, duration - 0.3), duration);
  const opacity = clamp01(enter * exit);

  const nodes = props.nodes || [];
  const totalCount = Math.max(1, nodes.length);
  const flowProgress = clamp01(
    progressBetween(scaledTime, 0.25, Math.max(0.8, duration - 0.35)),
  );
  const scanY = ((scaledTime * 0.42) % 1) * 100;
  const pulsePhase = (scaledTime * 1.4) % 1;

  const activeFloat = flowProgress * totalCount;
  const kw = (props.highlightKeyword || "").trim();
  const headlineParts =
    kw && props.headline.includes(kw)
      ? props.headline.split(new RegExp(`(${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "g"))
      : [props.headline];

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        opacity,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: `${s(88)}px ${s(72)}px ${s(146)}px`,
        color: palette.text,
        fontFamily: fontStack,
        overflow: "hidden",
      }}
    >
      {/* Precision Safe-Area Corner Marks (F07) */}
      {showCornerMarks && (
        <svg
          aria-hidden="true"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: "6% 5%",
            width: "90%",
            height: "88%",
            pointerEvents: "none",
            zIndex: 1,
          }}
        >
          <path
            d="M 0 42 L 0 0 L 42 0 M 958 0 L 1000 0 L 1000 42 M 0 958 L 0 1000 L 42 1000 M 958 1000 L 1000 1000 L 1000 958"
            fill="none"
            stroke={props.glowColor}
            strokeOpacity="0.65"
            strokeWidth={strokeWidth * 1.4}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {/* Tech Blueprint Grid + Deterministic Scan Line */}
      {props.showGrid && (
        <>
          <div
            style={{
              position: "absolute",
              inset: 0,
              backgroundImage: `linear-gradient(${props.glowColor}14 1px, transparent 1px), linear-gradient(90deg, ${props.glowColor}14 1px, transparent 1px)`,
              backgroundSize: `${s(44)}px ${s(44)}px`,
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: `${scanY}%`,
              height: s(2),
              background: `linear-gradient(90deg, transparent, ${props.glowColor}99, transparent)`,
              boxShadow: `0 0 ${s(18)}px ${props.glowColor}88`,
              pointerEvents: "none",
            }}
          />
        </>
      )}

      {/* Header Badge + Title */}
      <div
        style={{
          position: "relative",
          zIndex: 2,
          marginBottom: s(34),
          transform: `translateY(${s((1 - enter) * 24)}px)`,
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: s(8),
            padding: `${s(6)}px ${s(16)}px`,
            borderRadius: s(999),
            fontSize: s(20),
            fontWeight: 700,
            letterSpacing: "0.08em",
            color: props.glowColor,
            background: `${props.accentColor}22`,
            border: `1px solid ${props.glowColor}55`,
            marginBottom: s(16),
          }}
        >
          ● {props.badge}
        </span>
        <div
          style={{
            fontSize: s(50),
            fontWeight: 800,
            letterSpacing: "-0.02em",
            lineHeight: 1.18,
            wordBreak: "break-word",
          }}
        >
          {headlineParts.map((part, idx) =>
            kw && part === kw ? (
              <span
                key={idx}
                style={{
                  color: props.glowColor,
                  textShadow: `0 0 ${s(18)}px ${props.accentColor}88`,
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

      {/* Connected Tech Nodes with Animated SVG Circuit/Bezier Lines */}
      <div
        style={{
          position: "relative",
          zIndex: 2,
          display: "flex",
          flexDirection: "column",
          gap: s(26),
        }}
      >
        {nodes.map((node, idx) => {
          const nodeAccent = node.accentColor || props.accentColor;
          const nodeReveal = easeOutCubic(clamp01(activeFloat - idx * 0.85));
          const isReached = activeFloat >= idx + 0.15;
          const isCompleted = activeFloat >= idx + 0.95;
          const segProgress = clamp01(activeFloat - (idx + 0.2));
          const dashLen = 140;

          return (
            <div key={node.id} style={{ position: "relative" }}>
              {/* Animated SVG Connector Line to Next Node */}
              {idx < nodes.length - 1 && (
                <svg
                  width={s(110)}
                  height={s(42)}
                  viewBox="0 0 110 42"
                  style={{
                    position: "absolute",
                    left: s(26),
                    bottom: -s(34),
                    overflow: "visible",
                    pointerEvents: "none",
                    zIndex: 1,
                  }}
                >
                  {props.lineStyle === "circuit" ? (
                    <>
                      <path
                        d="M 18 0 L 18 14 L 46 24 L 46 42"
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth="2.5"
                      />
                      <path
                        d="M 18 0 L 18 14 L 46 24 L 46 42"
                        fill="none"
                        stroke={nodeAccent}
                        strokeWidth={strokeWidth}
                        strokeLinecap="round"
                        strokeDasharray={dashLen}
                        strokeDashoffset={dashLen * (1 - segProgress)}
                        style={{
                          filter: `drop-shadow(0 0 8px ${nodeAccent})`,
                        }}
                      />
                      {showPulses && segProgress > 0.05 && segProgress < 0.98 && (
                        <>
                          <circle
                            cx={18 + 28 * clamp01((segProgress - 0.25) / 0.5)}
                            cy={42 * segProgress}
                            r={4.5 + pulsePhase * 6}
                            fill="none"
                            stroke={props.glowColor}
                            strokeOpacity={1 - pulsePhase}
                            strokeWidth="1.5"
                          />
                          <circle
                            cx={18 + 28 * clamp01((segProgress - 0.25) / 0.5)}
                            cy={42 * segProgress}
                            r="4.5"
                            fill="#ffffff"
                            style={{
                              filter: `drop-shadow(0 0 10px ${props.glowColor})`,
                            }}
                          />
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <path
                        d="M 18 0 C 18 22, 46 20, 46 42"
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth={Math.max(1.5, strokeWidth - 0.5)}
                      />
                      <path
                        d="M 18 0 C 18 22, 46 20, 46 42"
                        fill="none"
                        stroke={nodeAccent}
                        strokeWidth={strokeWidth}
                        strokeLinecap="round"
                        strokeDasharray={dashLen}
                        strokeDashoffset={dashLen * (1 - segProgress)}
                        style={{
                          filter: `drop-shadow(0 0 8px ${nodeAccent})`,
                        }}
                      />
                    </>
                  )}
                </svg>
              )}

              {/* Tech Node Card */}
              <div
                style={{
                  position: "relative",
                  zIndex: 2,
                  display: "flex",
                  alignItems: "center",
                  gap: s(20),
                  padding: `${s(22)}px ${s(26)}px`,
                  borderRadius: s(20),
                  background: isReached
                    ? `linear-gradient(135deg, rgba(24,28,38,0.92), ${nodeAccent}1a)`
                    : "rgba(255,255,255,0.04)",
                  border: `1.5px solid ${isReached ? `${nodeAccent}99` : "rgba(255,255,255,0.1)"}`,
                  boxShadow: isReached
                    ? `0 ${s(12)}px ${s(32)}px rgba(0,0,0,0.45), 0 0 ${s(22)}px ${nodeAccent}33`
                    : "none",
                  opacity: 0.35 + 0.65 * nodeReveal,
                  transform: `translateX(${s((1 - nodeReveal) * 28)}px)`,
                }}
              >
                <div
                  style={{
                    width: s(56),
                    height: s(56),
                    borderRadius: s(14),
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: s(22),
                    fontWeight: 800,
                    color: "#fff",
                    background: isReached ? nodeAccent : "rgba(255,255,255,0.1)",
                    boxShadow: isReached ? `0 0 ${s(16)}px ${nodeAccent}88` : "none",
                    flexShrink: 0,
                  }}
                >
                  {node.step}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: s(30),
                      fontWeight: 700,
                      marginBottom: s(4),
                    }}
                  >
                    {node.title}
                  </div>
                  {node.subtitle && (
                    <div
                      style={{
                        fontSize: s(21),
                        color: palette.muted,
                        lineHeight: 1.35,
                      }}
                    >
                      {node.subtitle}
                    </div>
                  )}
                </div>
                <span
                  style={{
                    padding: `${s(5)}px ${s(12)}px`,
                    borderRadius: s(999),
                    fontSize: s(16),
                    fontWeight: 700,
                    color: isCompleted
                      ? "#30d158"
                      : isReached
                        ? props.glowColor
                        : "rgba(255,255,255,0.4)",
                    background: isCompleted
                      ? "rgba(48,209,88,0.16)"
                      : isReached
                        ? `${nodeAccent}26`
                        : "rgba(255,255,255,0.06)",
                    whiteSpace: "nowrap",
                  }}
                >
                  {isCompleted ? "已完成 ✓" : isReached ? "执行中 ⚡" : "待执行"}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

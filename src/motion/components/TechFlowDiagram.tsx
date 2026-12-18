import { useMotionTextTargets } from "./motionTextTargets";
import type { MotionClip, MotionTheme } from "../schema";
import { MOTION_FONT_STACKS } from "../stylePreferences";
import {
  clamp01,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
  progressBetween,
} from "./easing";

type TechFlowClip = Extract<MotionClip, { component: "TechFlowDiagram" }>;

const colorWash = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;

function tracePath(from: number, to: number, circuit: boolean) {
  const span = to - from;
  if (circuit)
    return `M40 ${from} V${from + span * 0.22} L74 ${from + span * 0.38} V${from + span * 0.62} L40 ${from + span * 0.78} V${to}`;
  return `M40 ${from} C100 ${from + span * 0.28} 100 ${from + span * 0.72} 40 ${to}`;
}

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
  const textTarget = useMotionTextTargets();
  const { props } = clip;
  const { nodes, glowColor, accentColor } = props;
  const palette = getThemePalette(theme);
  const light = theme === "editorial-light";
  const speed = props.animationSpeed ?? 1;
  const strokeWidth = (props.strokeWidth ?? 3) * scaleFactor;

  const { enter, opacity } = enterExitEnvelope(
    localTime,
    duration,
    Math.min(0.45 / speed, duration * 0.25),
    Math.min(0.28, duration * 0.15),
  );
  const scaledTime = localTime * speed;
  // The speed control shifts the animation within the clip. Even a very
  // short or slowed clip completes its traces before the exit.
  const timelineProgress = Math.pow(
    progressBetween(
      localTime,
      Math.min(0.2, duration * 0.08),
      duration - Math.min(0.35, duration * 0.2),
    ),
    1 / speed,
  );
  const nodeSpace = 1000 / nodes.length;
  const nodeY = (index: number) => (index + 0.5) * nodeSpace;
  const scan = (scaledTime * 0.28) % 1;
  const keyword = (props.highlightKeyword || "").trim();
  const headlineParts = keyword
    ? props.headline.split(
        new RegExp(`(${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "g"),
      )
    : [props.headline];
  const titleSize =
    props.headline.length > 32 ? "min(4.8cqw, 5.4cqh)" : "min(6.5cqw, 7cqh)";
  const nodeTitleSize = nodes.length > 4 ? "4.3cqh" : "4.8cqh";

  return (
    <div
      data-tech-flow=""
      style={{
        position: "absolute",
        inset: 0,
        containerType: "size",
        pointerEvents: "none",
        overflow: "hidden",
        opacity,
        color: palette.text,
        fontFamily: MOTION_FONT_STACKS[props.fontFamily || "sf-pro"],
        background: light
          ? "linear-gradient(100deg, #f5f8f7e8 0%, #f5f8f7f4 65%, #eff5f0da 100%)"
          : "linear-gradient(100deg, #101619e6 0%, #101619f0 65%, #111819db 100%)",
      }}
    >
      {props.showGrid && (
        <>
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              backgroundImage: `radial-gradient(circle, ${colorWash(glowColor, light ? 24 : 20)} 1px, transparent 1px), linear-gradient(${colorWash(glowColor, 8)} 1px, transparent 1px), linear-gradient(90deg, ${colorWash(glowColor, 8)} 1px, transparent 1px)`,
              backgroundSize:
                "min(2cqw, 3cqh) min(2cqw, 3cqh), 10cqw 10cqw, 10cqw 10cqw",
              maskImage: "linear-gradient(110deg, #000, #0008 55%, #000)",
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              insetInline: 0,
              top: `${scan * 100}%`,
              height: "10cqh",
              transform: "translateY(-100%)",
              background: `linear-gradient(transparent, ${colorWash(glowColor, 7)})`,
              borderBottom: `1px solid ${colorWash(glowColor, 32)}`,
            }}
          />
        </>
      )}
      {props.showCornerMarks !== false && (
        <svg
          aria-hidden="true"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: "4% 4%",
            width: "92%",
            height: "92%",
          }}
        >
          <path
            d="M0 54V0H54 M946 0h54v54 M1000 946v54h-54 M54 1000H0v-54"
            fill="none"
            stroke={glowColor}
            strokeOpacity="0.52"
            strokeWidth={strokeWidth * 0.63}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M65 0h870 M1000 65v870 M935 1000H65 M0 935V65"
            fill="none"
            stroke={glowColor}
            strokeOpacity="0.18"
            strokeWidth={strokeWidth * 0.34}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}

      <div
        style={{
          position: "absolute",
          inset: "8% 8% 16%",
          display: "grid",
          gridTemplateRows: "auto minmax(0, 1fr) auto",
          gap: "min(2.3cqw, 2.4cqh)",
        }}
      >
        <div
          style={{
            minWidth: 0,
            transform: `translateY(${(1 - enter) * 2}cqh)`,
          }}
        >
          {props.badge && (
            <div
              {...textTarget("badge")}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "min(1.4cqw, 1.7cqh)",
                color: light ? palette.text : glowColor,
                fontSize: "min(2.1cqw, 2.5cqh)",
                fontWeight: 700,
                letterSpacing: "0.12em",
                marginBottom: "1.5cqh",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: "min(4cqw, 5cqh)",
                  height: strokeWidth * 0.68,
                  background: glowColor,
                  boxShadow: `0 0 1.25cqh ${colorWash(glowColor, 68)}`,
                }}
              />
              {props.badge}
            </div>
          )}
          <div
            {...textTarget("headline")}
            style={{
              maxWidth: "100%",
              fontSize: titleSize,
              lineHeight: 1.15,
              fontWeight: 800,
              letterSpacing: "-0.035em",
              overflowWrap: "anywhere",
            }}
          >
            {headlineParts.map((part, index) => (
              <span
                key={index}
                style={
                  keyword && part === keyword
                    ? {
                        color: light ? palette.text : glowColor,
                        textDecoration: light ? "underline" : undefined,
                        textDecorationColor: glowColor,
                        textShadow: `0 0 2cqh ${colorWash(glowColor, 30)}`,
                      }
                    : undefined
                }
              >
                {part}
              </span>
            ))}
          </div>
        </div>

        <div
          style={{
            position: "relative",
            display: "grid",
            gridTemplateColumns: "min(11cqw, 12cqh) minmax(0, 1fr)",
            gridTemplateRows: `repeat(${nodes.length}, minmax(0, 1fr))`,
          }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 100 1000"
            preserveAspectRatio="none"
            style={{
              position: "absolute",
              top: 0,
              width: "min(11cqw, 12cqh)",
              height: "100%",
              overflow: "visible",
            }}
          >
            {nodes.slice(0, -1).map((node, index) => {
              const path = tracePath(
                nodeY(index),
                nodeY(index + 1),
                props.lineStyle === "circuit",
              );
              const reveal = clamp01(
                timelineProgress * nodes.length - index - 0.28,
              );
              const color = node.accentColor || accentColor;
              return (
                <g key={node.id} fill="none" strokeLinecap="round">
                  <path
                    d={path}
                    stroke={color}
                    strokeOpacity="0.22"
                    strokeWidth={strokeWidth}
                    vectorEffect="non-scaling-stroke"
                  />
                  <path
                    d={path}
                    pathLength={100}
                    stroke={color}
                    strokeWidth={strokeWidth}
                    vectorEffect="non-scaling-stroke"
                    strokeDasharray="100 100"
                    strokeDashoffset={(1 - reveal) * 100}
                    opacity={reveal > 0 ? 1 : 0}
                  />
                  {props.showPulses !== false && reveal > 0 && reveal < 1 && (
                    <path
                      d={path}
                      pathLength={100}
                      stroke={glowColor}
                      strokeWidth={strokeWidth * 2}
                      vectorEffect="non-scaling-stroke"
                      strokeDasharray="8 100"
                      strokeDashoffset={8 - reveal * 100}
                      style={{ filter: `drop-shadow(0 0 1cqh ${color})` }}
                    />
                  )}
                </g>
              );
            })}
          </svg>
          {nodes.map((node, index) => {
            const color = node.accentColor || accentColor;
            const activation = timelineProgress * nodes.length - index;
            const reveal = easeOutCubic(activation * 1.45);
            const active = activation > 0;
            const completed = activation >= 1;
            return (
              <div key={node.id} style={{ display: "contents" }}>
                <div
                  aria-hidden="true"
                  style={{
                    alignSelf: "center",
                    justifySelf: "start",
                    marginLeft: "40%",
                    transform: "translateX(-50%)",
                    width: "min(2.5cqw, 3.1cqh)",
                    height: "min(2.5cqw, 3.1cqh)",
                    display: "grid",
                    placeItems: "center",
                    zIndex: 1,
                    borderRadius: "50%",
                    border: `${strokeWidth * 0.72}px solid ${colorWash(color, active ? 95 : 40)}`,
                    background: light ? "#f5f8f7" : "#172019",
                    boxShadow: active
                      ? `0 0 1.8cqh ${colorWash(color, 48)}`
                      : undefined,
                  }}
                >
                  <span
                    style={{
                      width: "42%",
                      height: "42%",
                      borderRadius: "50%",
                      background: colorWash(
                        color,
                        completed ? 100 : active ? 80 : 40,
                      ),
                    }}
                  />
                </div>
                <div
                  style={{
                    position: "relative",
                    display: "grid",
                    gridTemplateColumns: "min(9cqw, 10cqh) minmax(0, 1fr)",
                    alignItems: "center",
                    minHeight: 0,
                    padding: "0 min(1.5cqw, 1.9cqh)",
                    marginBlock: "0.5cqh",
                    border: `${strokeWidth * 0.35}px solid ${colorWash(color, active ? 54 : 18)}`,
                    borderLeft: `${strokeWidth * (active ? 1.14 : 0.68)}px solid ${colorWash(color, active ? 92 : 30)}`,
                    borderRadius: "min(0.65cqw, 0.78cqh)",
                    background: `linear-gradient(90deg, ${colorWash(color, active ? 15 : 5)}, ${palette.cardBg} 56%)`,
                    transform: `translateX(${(1 - reveal) * 1.3}cqw)`,
                    opacity: 0.68 + 0.32 * reveal,
                  }}
                >
                  <div
                    style={{
                      fontFamily: MOTION_FONT_STACKS.mono,
                      color: light
                        ? palette.text
                        : active
                          ? color
                          : palette.muted,
                      fontSize: "min(3.5cqw, 4.1cqh)",
                      fontWeight: 750,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {node.step}
                  </div>
                  <div style={{ minWidth: 0, overflow: "hidden" }}>
                    <div
                      {...textTarget(`node-title-${node.id}`)}
                      style={{
                        fontSize: `min(3.85cqw, ${node.title.length > 26 ? "3.3cqh" : nodeTitleSize})`,
                        fontWeight: 720,
                        lineHeight: 1.15,
                        overflowWrap: "anywhere",
                      }}
                    >
                      {node.title}
                    </div>
                    {node.subtitle && (
                      <div
                        {...textTarget(`node-subtitle-${node.id}`)}
                        style={{
                          marginTop: "0.4cqh",
                          color: palette.muted,
                          fontSize: "min(2.6cqw, 2.75cqh)",
                          lineHeight: 1.18,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {node.subtitle}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div
          aria-hidden="true"
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${nodes.length}, minmax(0, 1fr))`,
            gap: "min(0.7cqw, 1cqh)",
            height: strokeWidth * 0.65,
          }}
        >
          {nodes.map((node, index) => (
            <div
              key={node.id}
              style={{
                position: "relative",
                background: colorWash(node.accentColor || accentColor, 22),
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${clamp01(timelineProgress * nodes.length - index) * 100}%`,
                  height: "100%",
                  background: node.accentColor || accentColor,
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

import { useMotionTextTargets } from "./motionTextTargets";
import type { MotionClip, MotionTheme } from "../schema";
import {
  clamp01,
  easeOutCubic,
  enterExitEnvelope,
  getThemePalette,
} from "./easing";

type HighlightQuoteClip = Extract<MotionClip, { component: "HighlightQuote" }>;

export function HighlightQuote({
  clip,
  localTime,
  duration,
  theme,
  scaleFactor,
}: {
  clip: HighlightQuoteClip;
  localTime: number;
  duration: number;
  theme: MotionTheme;
  scaleFactor: number;
}) {
  const textTarget = useMotionTextTargets();
  const palette = getThemePalette(theme);
  const { props } = clip;
  const { opacity } = enterExitEnvelope(localTime, duration, 0.35, props.holdUntilEnd ? 0 : 0.25);

  const revealRatio = easeOutCubic(
    clamp01(localTime / Math.max(0.8, duration * 0.72 / (props.animationSpeed ?? 1))),
  );
  const chars = Array.from(props.quote);
  const litCharCount = Math.floor(chars.length * revealRatio);

  const keywordRanges: Array<{ start: number; end: number }> = [];
  for (const kw of props.keywords) {
    if (!kw) continue;
    const idx = props.quote.indexOf(kw);
    if (idx >= 0) {
      const start = Array.from(props.quote.slice(0, idx)).length;
      const len = Array.from(kw).length;
      keywordRanges.push({ start, end: start + len });
    }
  }

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: `${80 * scaleFactor}px ${62 * scaleFactor}px`,
        opacity,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 900 * scaleFactor,
          padding: `${44 * scaleFactor}px ${42 * scaleFactor}px`,
          borderRadius: 30 * scaleFactor,
          background: palette.cardBg,
          border: `1px solid ${palette.cardBorder}`,
          backdropFilter: "blur(30px) saturate(180%)",
          WebkitBackdropFilter: "blur(30px) saturate(180%)",
          boxShadow: `0 ${26 * scaleFactor}px ${64 * scaleFactor}px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.18)`,
        }}
      >
        <div
          aria-hidden="true"
          style={{
            fontSize: 56 * scaleFactor,
            lineHeight: 0.7,
            color: props.accentColor,
            fontFamily: "Georgia, serif",
            marginBottom: 18 * scaleFactor,
          }}
        >
          “
        </div>

        <p
          {...textTarget("quote")}
          style={{
            margin: 0,
            fontSize: props.fontSize * scaleFactor,
            fontWeight: 680,
            lineHeight: 1.48,
            letterSpacing: "-0.015em",
            wordBreak: "break-word",
          }}
        >
          {chars.map((ch, idx) => {
            const isLit = idx <= litCharCount;
            const isKeyword = keywordRanges.some(
              (r) => idx >= r.start && idx < r.end,
            );
            return (
              <span
                key={idx}
                style={{
                  color:
                    isKeyword && isLit
                      ? props.accentColor
                      : isLit
                        ? palette.text
                        : palette.muted,
                  opacity: isLit ? 1 : 0.42,
                  fontWeight: isKeyword ? 780 : 650,
                  textShadow:
                    isKeyword && isLit
                      ? `0 0 ${18 * scaleFactor}px ${props.accentColor}55`
                      : "none",
                }}
              >
                {ch}
              </span>
            );
          })}
        </p>

        {props.speaker && (
          <div
            style={{
              marginTop: 28 * scaleFactor,
              display: "flex",
              alignItems: "center",
              gap: 12 * scaleFactor,
              color: palette.muted,
              fontSize: 22 * scaleFactor,
              fontWeight: 520,
            }}
          >
            <span
              style={{
                width: 28 * scaleFactor,
                height: 2 * scaleFactor,
                background: props.accentColor,
                borderRadius: 9999,
              }}
            />
            <span {...textTarget("speaker")}>{props.speaker}</span>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Sparkles, CheckCircle2 } from "lucide-react";

export interface AiVisualStep {
  targetSelector: string;
  badge: string;
  detail: string;
  color?: string;
}

export interface AiVisualRun {
  id: number;
  title: string;
  steps: AiVisualStep[];
  stepIndex: number;
  done: boolean;
}

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

function measureSelector(selector: string): BoxRect | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return {
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
    cx: r.left + r.width / 2,
    cy: r.top + r.height / 2,
  };
}

export function AiActionOverlay({ run }: { run: AiVisualRun | null }) {
  const [origin, setOrigin] = useState<BoxRect | null>(null);
  const [target, setTarget] = useState<BoxRect | null>(null);

  const currentStep = run ? run.steps[Math.min(run.stepIndex, run.steps.length - 1)] : null;

  useEffect(() => {
    if (!run || !currentStep) {
      setOrigin(null);
      setTarget(null);
      return;
    }

    const update = () => {
      const orig =
        measureSelector('[data-ai-target="ai-trigger"]') || {
          x: window.innerWidth / 2 - 60,
          y: 12,
          w: 120,
          h: 30,
          cx: window.innerWidth / 2,
          cy: 27,
        };
      const tgt =
        measureSelector(currentStep.targetSelector) ||
        measureSelector('[data-ai-target="timeline-lane"]');
      setOrigin(orig);
      setTarget(tgt);
    };

    update();
    window.addEventListener("resize", update);
    const raf = window.requestAnimationFrame(update);
    return () => {
      window.removeEventListener("resize", update);
      window.cancelAnimationFrame(raf);
    };
  }, [run, currentStep]);

  if (!run || !currentStep) return null;

  const accent = currentStep.color || "#0a84ff";
  const pathD =
    origin && target
      ? (() => {
          const sx = origin.cx;
          const sy = origin.y + origin.h;
          const tx = target.cx;
          const ty = target.cy;
          const dy = Math.max(60, Math.abs(ty - sy) * 0.55);
          return `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
        })()
      : "";

  const calloutTop = target
    ? target.y > 96
      ? target.y - 54
      : target.y + target.h + 14
    : 90;
  const calloutLeft = target
    ? Math.min(window.innerWidth - 260, Math.max(16, target.cx - 120))
    : window.innerWidth / 2 - 120;

  return (
    <div className="ai-action-overlay" aria-live="polite">
      {/* Top-center Apple Liquid Glass AI Execution Dock */}
      <div className="ai-exec-dock">
        <span className="ai-exec-icon" style={{ background: accent }}>
          {run.done ? <CheckCircle2 size={14} /> : <Sparkles size={14} />}
        </span>
        <div className="ai-exec-copy">
          <strong>{run.title}</strong>
          <span>
            {run.done
              ? "全部操作已完成并自动保存快照 ✓"
              : `步骤 ${run.stepIndex + 1}/${run.steps.length} · ${currentStep.detail}`}
          </span>
        </div>
        <div className="ai-exec-dots">
          {run.steps.map((_, idx) => (
            <i
              key={idx}
              className={
                idx < run.stepIndex || run.done
                  ? "done"
                  : idx === run.stepIndex
                    ? "active"
                    : ""
              }
            />
          ))}
        </div>
      </div>

      {/* Animated SVG Glowing Connector Line from AI Button -> Target Operation */}
      {origin && target && pathD && (
        <svg className="ai-beam-svg" width="100%" height="100%">
          <defs>
            <linearGradient id="aiBeamGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#5e5ce6" />
              <stop offset="50%" stopColor={accent} />
              <stop offset="100%" stopColor="#64d2ff" />
            </linearGradient>
            <filter id="aiBeamGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <path
            d={pathD}
            fill="none"
            stroke="url(#aiBeamGrad)"
            strokeWidth="5"
            strokeOpacity="0.28"
            filter="url(#aiBeamGlow)"
          />
          <path
            d={pathD}
            className="ai-beam-dash"
            fill="none"
            stroke="url(#aiBeamGrad)"
            strokeWidth="2.4"
            strokeLinecap="round"
            filter="url(#aiBeamGlow)"
          />
          <circle cx={origin.cx} cy={origin.y + origin.h} r="4.5" fill="#64d2ff" />
          <circle cx={target.cx} cy={target.cy} r="5.5" fill={accent} filter="url(#aiBeamGlow)" />
        </svg>
      )}

      {/* Pulsing Target Spotlight Frame */}
      {target && (
        <div
          className="ai-target-halo"
          style={{
            left: target.x - 5,
            top: target.y - 5,
            width: target.w + 10,
            height: target.h + 10,
            borderColor: accent,
            boxShadow: `0 0 0 1px ${accent}, 0 0 24px ${accent}66`,
          }}
        />
      )}

      {/* Directional Floating Callout Pointing at the Active Operation */}
      {target && (
        <div
          className="ai-target-callout"
          style={{
            left: calloutLeft,
            top: calloutTop,
            borderColor: `${accent}88`,
          }}
        >
          <span className="ai-callout-badge" style={{ background: accent }}>
            {currentStep.badge}
          </span>
          <span className="ai-callout-text">{currentStep.detail}</span>
        </div>
      )}
    </div>
  );
}

import React, { useEffect, useState } from "react";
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

interface SwarmCursorSpec {
  id: string;
  name: string;
  color: string;
  targets: string[];
  offsetX: number;
  offsetY: number;
}

const SWARM_CURSORS: SwarmCursorSpec[] = [
  {
    id: "c1",
    name: "✂️ 粗剪 AI",
    color: "#ff453a",
    targets: ['[data-ai-target="timeline-blade"]', '[data-ai-target="timeline-media-lane"]'],
    offsetX: -12,
    offsetY: -4,
  },
  {
    id: "c2",
    name: "🧲 磁吸 AI",
    color: "#ffd60a",
    targets: ['[data-ai-target="timeline-magnet"]', '[data-ai-target="timeline-pack"]'],
    offsetX: 6,
    offsetY: 2,
  },
  {
    id: "c3",
    name: "✨ 动效 AI",
    color: "#0a84ff",
    targets: ['[data-ai-target="timeline-lane"]', ".motion-component-list"],
    offsetX: -80,
    offsetY: -6,
  },
  {
    id: "c4",
    name: "⚡ 分镜 AI",
    color: "#bf5af2",
    targets: ['[data-ai-target="timeline-lane"]', '[data-ai-target="timeline-pack"]'],
    offsetX: 110,
    offsetY: 4,
  },
  {
    id: "c5",
    name: "📝 字幕 AI",
    color: "#ff9f0a",
    targets: [".pro-lane.subtitle", ".motion-left-tabs"],
    offsetX: -40,
    offsetY: 0,
  },
  {
    id: "c6",
    name: "🎵 混音 AI",
    color: "#30d158",
    targets: [".pro-lane.audio", '[data-ai-target="timeline-lane"]'],
    offsetX: 60,
    offsetY: 2,
  },
  {
    id: "c7",
    name: "🎨 调色 AI",
    color: "#ff375f",
    targets: [".motion-stage-frame", ".motion-topbar-controls"],
    offsetX: 48,
    offsetY: -36,
  },
  {
    id: "c8",
    name: "📐 构图 AI",
    color: "#64d2ff",
    targets: [".motion-stage-frame", '[data-ai-target="timeline-media-lane"]'],
    offsetX: -54,
    offsetY: 42,
  },
  {
    id: "c9",
    name: "🔍 质检 AI",
    color: "#5e5ce6",
    targets: [".motion-inspector", ".motion-status-pill"],
    offsetX: -24,
    offsetY: -16,
  },
  {
    id: "c10",
    name: "🚀 渲染 AI",
    color: "#32d74b",
    targets: [".motion-inspector", '[data-ai-target="timeline-pack"]'],
    offsetX: 30,
    offsetY: 64,
  },
];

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

export const AiActionOverlay = React.memo(function AiActionOverlay({
  run,
}: {
  run: AiVisualRun | null;
}) {
  const [origin, setOrigin] = useState<BoxRect | null>(null);
  const [target, setTarget] = useState<BoxRect | null>(null);
  const [cursorCoords, setCursorCoords] = useState<
    Array<{ id: string; name: string; color: string; x: number; y: number }>
  >([]);

  const currentStep = run ? run.steps[Math.min(run.stepIndex, run.steps.length - 1)] : null;

  useEffect(() => {
    if (!run || !currentStep) {
      setOrigin(null);
      setTarget(null);
      setCursorCoords([]);
      return;
    }

    let rafId = 0;
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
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

        // Compute live positions for all 10 colorful AI agent cursors
        const coords = SWARM_CURSORS.map((spec, i) => {
          const sel = spec.targets[(run.stepIndex + i) % spec.targets.length];
          const box = measureSelector(sel) || tgt || orig;
          const jitterX = (run.stepIndex + 1) * (i % 2 === 0 ? 18 : -16);
          const jitterY = (run.stepIndex % 2 === 0 ? 1 : -1) * (6 + (i % 3) * 5);
          const x = Math.min(
            window.innerWidth - 110,
            Math.max(24, box.cx + spec.offsetX + jitterX),
          );
          const y = Math.min(
            window.innerHeight - 44,
            Math.max(48, box.cy + spec.offsetY + jitterY),
          );
          return { id: spec.id, name: spec.name, color: spec.color, x, y };
        });
        setCursorCoords(coords);
      });
    };

    scheduleUpdate();
    const scrollEl = document.querySelector(".timeline-scroll");
    window.addEventListener("resize", scheduleUpdate);
    scrollEl?.addEventListener("scroll", scheduleUpdate, { passive: true });
    return () => {
      window.removeEventListener("resize", scheduleUpdate);
      scrollEl?.removeEventListener("scroll", scheduleUpdate);
      if (rafId) window.cancelAnimationFrame(rafId);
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
          <strong>{run.title} · 10 AI 光标协同执行</strong>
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

      {/* 10 Colorful Figma-Style Multiplayer AI Agent Cursors */}
      {cursorCoords.map((cur, idx) => (
        <div
          key={cur.id}
          className="ai-swarm-cursor"
          style={{
            transform: `translate3d(${cur.x}px, ${cur.y}px, 0)`,
            transitionDelay: `${(idx % 5) * 35}ms`,
          }}
        >
          <span
            className="ai-cursor-ripple"
            style={{ borderColor: cur.color }}
          />
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            className="ai-cursor-arrow"
          >
            <path
              d="M3 2 L17 9.5 L10.2 11.4 L8.2 18 Z"
              fill={cur.color}
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className="ai-cursor-tag"
            style={{
              background: cur.color,
              boxShadow: `0 4px 14px ${cur.color}88`,
            }}
          >
            {cur.name}
          </span>
        </div>
      ))}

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
});

import React, { useLayoutEffect, useState } from "react";
import { CheckCircle2, Sparkles } from "lucide-react";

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

function visibleBounds(selector: string) {
  const target = document.querySelector(selector);
  if (!target) return null;
  const rect = target.getBoundingClientRect();
  const limits = [".timeline-scroll", ".timeline-layout", ".inspector-content"].flatMap((ancestor) => {
    const element = target.closest(ancestor);
    return element ? [element.getBoundingClientRect()] : [];
  });
  const left = Math.max(0, rect.left, ...limits.map((box) => box.left));
  const top = Math.max(0, rect.top, ...limits.map((box) => box.top));
  const right = Math.min(window.innerWidth, rect.right, ...limits.map((box) => box.right));
  const bottom = Math.min(window.innerHeight, rect.bottom, ...limits.map((box) => box.bottom));
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

export const AiActionOverlay = React.memo(function AiActionOverlay({
  run, followStep,
}: {
  run: AiVisualRun | null;
  followStep?: AiVisualStep;
}) {
  const step = followStep ?? run?.steps[run.stepIndex];
  const [bounds, setBounds] = useState<{
    origin: ReturnType<typeof visibleBounds>;
    target: ReturnType<typeof visibleBounds>;
  } | null>(null);

  useLayoutEffect(() => {
    if (!step) return;
    const originSelector = followStep ? '[data-ai-target="mep-follow-origin"]' : '[data-ai-target="ai-trigger"]';
    let frame = 0;
    const measure = () => {
      frame = 0;
      setBounds({
        origin: visibleBounds(originSelector) ?? (followStep ? visibleBounds(".mep-follow-copy") : null),
        target: visibleBounds(step.targetSelector),
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    for (const selector of [originSelector, step.targetSelector, ".timeline-scroll", ".timeline-layout", ".mep-follow-copy"]) {
      const element = document.querySelector(selector);
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      cancelAnimationFrame(frame);
    };
  }, [step, followStep]);

  if (!step) return null;

  const color = step.color || "#0a84ff";
  const target = bounds?.target;
  const origin = bounds?.origin;
  const sx = origin ? (followStep ? origin.left : (origin.left + origin.right) / 2) : undefined;
  const sy = origin?.bottom;
  const tx = target ? (target.left + target.right) / 2 : undefined;
  const ty = target?.top;
  const bend = sy !== undefined && ty !== undefined ? (sy + ty) / 2 : 0;
  const path = sx !== undefined && sy !== undefined && tx !== undefined && ty !== undefined
    ? `M ${sx} ${sy} C ${sx} ${bend}, ${tx} ${bend}, ${tx} ${ty}`
    : "";

  return (
    <div className="ai-action-overlay" aria-hidden={followStep ? true : undefined}>
      {!followStep && run && (
        <div className="ai-exec-dock" role="status">
          <span className="ai-exec-icon" style={{ background: color }}>
            {run.done ? <CheckCircle2 size={14} /> : <Sparkles size={14} />}
          </span>
          <div className="ai-exec-copy">
            <strong>{run.title}</strong>
            <span>{run.done ? "操作已应用" : step.detail}</span>
          </div>
        </div>
      )}
      {path && (
        <svg className="ai-beam-svg" width="100%" height="100%" aria-hidden="true">
          <path d={path} fill="none" stroke={color} strokeWidth="1.5" strokeOpacity="0.45" />
          <path d={path} className="ai-beam-dash" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx={tx} cy={ty} r="3.5" fill={color} />
        </svg>
      )}
      {target && (
        <div className="ai-target-halo" style={{
          left: target.left, top: target.top,
          width: target.right - target.left, height: target.bottom - target.top,
          borderColor: color, boxShadow: "0 0 10px " + color + "66",
        }} />
      )}
    </div>
  );
});

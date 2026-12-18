import { useRef, useState, type MouseEvent } from "react";
import { Volume2 } from "lucide-react";
import { clipGainAt, MAX_CLIP_GAIN_POINTS, type ClipGainPoints } from "./clipGain";
import type { AudioClip } from "./schema";

export type EditClipGain = (clip: AudioClip, points: ClipGainPoints) => void;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const roundGain = (value: number) => Math.round(clamp(value) * 100) / 100;
const pointTop = (gain: number) => 100 * (1 - gain);

export function TimelineAudioClip({ clip, pps, row, locked, playhead, selected, onSelect, onEdit }: {
  clip: AudioClip;
  pps: number;
  row: number;
  locked: boolean;
  playhead: number;
  selected: boolean;
  onSelect: () => void;
  onEdit: EditClipGain;
}) {
  const graph = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; original: AudioClip; sourceTime: number; startY: number; startGain: number }>();
  const [draft, setDraft] = useState<ClipGainPoints>();
  const start = clip.sourceStart ?? 0;
  const duration = clip.end - clip.start;
  const end = start + duration;
  const points = draft ?? clip.gainPoints ?? [];
  const visible = points.filter(({ sourceTime }) => sourceTime >= start && sourceTime <= end);
  const x = (sourceTime: number) => 100 * (sourceTime - start) / duration;
  const line = [
    { sourceTime: start, gain: clipGainAt(points, start) },
    ...visible,
    { sourceTime: end, gain: clipGainAt(points, end) },
  ].map(({ sourceTime, gain }) => `${x(sourceTime)},${pointTop(gain)}`).join(" ");
  const label = clip.label || clip.src;

  const addPoint = (at: number) => {
    if (locked || points.length >= MAX_CLIP_GAIN_POINTS || points.some((point) => Math.abs(point.sourceTime - at) < 0.002)) return;
    const next = points.length === 0 && at > start && at < end
      ? [{ sourceTime: start, gain: 1 }, { sourceTime: end, gain: 1 }]
      : [...points];
    next.push({ sourceTime: at, gain: clipGainAt(points, at) });
    next.sort((a, b) => a.sourceTime - b.sourceTime);
    onEdit(clip, next);
  };

  const addAtPointer = (event: MouseEvent) => {
    if (locked || !graph.current) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = graph.current.getBoundingClientRect();
    const at = start + clamp((event.clientX - bounds.left) / bounds.width) * duration;
    addPoint(Math.min(end, Math.max(start, Math.round(at * 1000) / 1000)));
  };

  const dragPoints = (gesture: NonNullable<typeof drag.current>, clientY: number) => {
    const height = graph.current?.clientHeight || 1;
    const gain = roundGain(gesture.startGain + (gesture.startY - clientY) / height);
    return (gesture.original.gainPoints ?? []).map((point) =>
      point.sourceTime === gesture.sourceTime ? { ...point, gain } : point);
  };

  return (
    <div
      data-ai-target={`clip-${clip.id}`}
      title={clip.linkedMediaId ? "视频原声 · 与素材联动" : undefined}
      className={`timeline-clip timeline-audio-clip${selected ? " selected" : ""}`}
      style={{
        left: clip.start * pps,
        width: Math.max(20, duration * pps),
        top: `calc(${row} * var(--audio-lane) + 5px)`,
      }}
      onDoubleClick={addAtPointer}
      onClick={(event) => {
        if (event.detail === 0) event.stopPropagation();
        onSelect();
      }}
    >
      <button type="button" className="clip-label w-full text-left" aria-pressed={selected}
        aria-label={`选中音频 ${label}`}>
        <Volume2 /><span>{label}</span>
      </button>
      <div className="timeline-gain-editor" data-volume-envelope={clip.id} aria-label={`${label}音量曲线`}>
        <button
          type="button"
          className="timeline-gain-add"
          aria-label={`为${label}添加音量点`}
          title="双击添加音量点 · 拖动调节音量"
          disabled={locked}
          onKeyDown={(event) => {
            if (!["Enter", " "].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const time = playhead > clip.start && playhead < clip.end ? playhead - clip.start : duration / 2;
            addPoint(start + time);
          }}
        />
        <div ref={graph} className="timeline-gain-graph">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={line} fill="none" vectorEffect="non-scaling-stroke" />
          </svg>
          {visible.map(({ sourceTime, gain }) => {
            const percent = Math.round(gain * 100);
            const at = (clip.start + sourceTime - start).toFixed(2);
            return (
              <button
                key={sourceTime}
                type="button"
                role="slider"
                className="timeline-gain-point"
                aria-label={`${label} ${at} 秒音量`}
                aria-orientation="vertical"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-valuetext={`${percent}%`}
                title={`${at} 秒 · ${percent}% · Delete 移除`}
                disabled={locked}
                style={{ left: `${x(sourceTime)}%`, top: `${pointTop(gain)}%` }}
                onPointerDown={(event) => {
                  if (locked || event.button !== 0 || drag.current) return;
                  event.stopPropagation();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = {
                    pointer: event.pointerId, original: clip, sourceTime, startY: event.clientY, startGain: gain,
                  };
                }}
                onPointerMove={(event) => {
                  if (drag.current?.pointer !== event.pointerId) return;
                  event.stopPropagation();
                  setDraft(dragPoints(drag.current, event.clientY));
                }}
                onPointerUp={(event) => {
                  if (drag.current?.pointer !== event.pointerId) return;
                  event.stopPropagation();
                  if (!locked && event.clientY !== drag.current.startY) {
                    onEdit(drag.current.original, dragPoints(drag.current, event.clientY));
                  }
                  drag.current = undefined;
                  setDraft(undefined);
                }}
                onLostPointerCapture={() => {
                  drag.current = undefined;
                  setDraft(undefined);
                }}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  const key = event.key;
                  if (locked || event.metaKey || event.ctrlKey || event.altKey ||
                      !["ArrowUp", "ArrowDown", "Home", "End", "Delete", "Backspace"].includes(key)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (key === "Delete" || key === "Backspace") {
                    onEdit(clip, points.filter((point) => point.sourceTime !== sourceTime));
                    return;
                  }
                  const gain = key === "Home" ? 0 : key === "End" ? 1 : roundGain(percent / 100 + (key === "ArrowUp" ? .05 : -.05));
                  onEdit(clip, points.map((point) => point.sourceTime === sourceTime ? { ...point, gain } : point));
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

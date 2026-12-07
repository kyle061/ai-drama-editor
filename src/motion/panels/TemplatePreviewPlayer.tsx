import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { MotionStage } from "../components/MotionStage";
import type { MotionTimeline } from "../schema";

export function TemplatePreviewPlayer({ timeline, end, maxWidth, maxHeight }: {
  timeline: MotionTimeline;
  end: number;
  maxWidth: number;
  maxHeight: number;
}) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const stage = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(maxWidth);
  const scale = Math.min(maxWidth / timeline.width, availableWidth / timeline.width, maxHeight / timeline.height);

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setAvailableWidth(entry.contentRect.width);
    });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || end <= 0) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const elapsed = (now - last) / 1000;
      last = now;
      setTime((previous) => (previous + elapsed) % end);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [end, playing]);

  return (
    <div className="template-player">
      <div className="template-player-stage" ref={stage}>
        <MotionStage
          timeline={timeline}
          currentTimeSec={Math.min(time, end)}
          displayWidth={Math.round(scale * timeline.width)}
          displayHeight={Math.round(scale * timeline.height)}
        />
      </div>
      <div className="template-player-controls">
        <button type="button" className="button subtle small" disabled={end <= 0}
          aria-label={playing ? "暂停模板预览" : "播放模板预览"}
          onClick={() => setPlaying((value) => !value)}>
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <input type="range" aria-label="模板预览位置" min={0} max={end} step={1 / timeline.fps}
          disabled={end <= 0} value={Math.min(time, end)}
          onChange={(event) => {
            setPlaying(false);
            setTime(Number(event.currentTarget.value));
          }} />
      </div>
    </div>
  );
}

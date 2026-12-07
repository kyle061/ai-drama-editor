import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { Modal } from "../../ui/Modal";
import { MotionStage } from "../components/MotionStage";
import type { MotionTimeline } from "../schema";
import { useMotionDucking, useMotionPreviewAudio } from "../useMotionPreviewAudio";
import { readVersionResponse, VersionComparisonSchema, type VersionComparison } from "../versions";

function VersionScene({
  label, detail, timeline, time, playing, previewRatio,
}: {
  label: string;
  detail: string;
  timeline: MotionTimeline;
  time: number;
  playing: boolean;
  previewRatio: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [mediaFailed, setMediaFailed] = useState(false);
  const ratio = timeline.width / timeline.height;
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const resize = () => {
      const width = Math.min(element.clientWidth, element.clientHeight * ratio);
      if (width > 0) setSize({ width, height: width / ratio });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, [ratio]);

  return (
    <section aria-label={label} className="min-w-0">
      <div className="grid gap-1 px-1 pb-2 text-[12px]">
        <strong className="truncate">{label}</strong>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 text-[var(--muted)]">
          <span className="min-w-0 truncate" title={detail}>{detail}</span>
          <span className="shrink-0 tabular-nums">
            {timeline.width}×{timeline.height} · {timeline.durationSec.toFixed(2)} 秒
          </span>
        </div>
      </div>
      <div
        ref={host}
        className="grid max-h-[min(48dvh,420px)] place-items-center overflow-hidden rounded-lg border border-[var(--line)] bg-black"
        style={{ aspectRatio: previewRatio }}
        onErrorCapture={(event) => {
          if (event.target instanceof HTMLImageElement || event.target instanceof HTMLVideoElement) {
            setMediaFailed(true);
          }
        }}
      >
        {time >= timeline.durationSec ? (
          <span className="text-[12px] text-white/75">已到片尾</span>
        ) : size && (
          <MotionStage
            timeline={timeline}
            currentTimeSec={time}
            displayWidth={size.width}
            displayHeight={size.height}
            playing={playing}
          />
        )}
      </div>
      {mediaFailed && <p className="warning text-[12px]" role="status">此版本中有素材无法读取。</p>}
    </section>
  );
}

function VersionAudio({ timeline, time, playing }: {
  timeline: MotionTimeline;
  time: number;
  playing: boolean;
}) {
  const { result: ducking } = useMotionDucking(timeline, true);
  useMotionPreviewAudio({
    timeline, time, playing: playing && time < timeline.durationSec,
    rate: 1, muted: false, ducking: ducking?.plan, enabled: true,
  });
  return ducking?.error ? <span className="warning text-[12px]">{ducking.error}</span> : null;
}

function VersionPlayback({ comparison, initialTime, restoring, onRestore }: {
  comparison: VersionComparison;
  initialTime: number;
  restoring: boolean;
  onRestore: (time: number) => void;
}) {
  const { saved, current, snapshot } = comparison;
  const duration = Math.max(saved.durationSec, current.durationSec);
  const previewRatio = Math.min(saved.width / saved.height, current.width / current.height);
  const [time, setTime] = useState(() => Math.max(0, Math.min(initialTime, duration)));
  const timeRef = useRef(time);
  const [playing, setPlaying] = useState(false);
  const [sound, setSound] = useState<"muted" | "saved" | "current">("muted");
  const unchanged = useMemo(() => JSON.stringify(saved) === JSON.stringify(current), [saved, current]);
  const active = playing && !restoring;

  const seek = (target: number) => {
    setPlaying(false);
    timeRef.current = Math.max(0, Math.min(target, duration));
    setTime(timeRef.current);
  };
  const toggle = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (timeRef.current >= duration) seek(0);
    setPlaying(true);
  };

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const started = performance.now() - timeRef.current * 1000;
    const advance = (now: number) => {
      const next = Math.min((now - started) / 1000, duration);
      timeRef.current = next;
      setTime(next);
      if (next < duration) frame = requestAnimationFrame(advance);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [active, duration]);

  return (
    <div className="grid min-h-0 gap-3 overflow-y-auto text-[13px]">
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <VersionScene label="保存的版本" detail={snapshot.reason} timeline={saved} time={time}
          playing={active} previewRatio={previewRatio} />
        <VersionScene label="当前已保存版本" detail={current.title} timeline={current} time={time}
          playing={active} previewRatio={previewRatio} />
      </div>
      <div className="grid gap-2 rounded-xl border border-[var(--line)] p-2 sm:p-3">
        <div className="flex items-center gap-2">
          <time className="shrink-0 text-[12px] tabular-nums">{time.toFixed(2)} 秒</time>
          <input
            aria-label="对照播放位置"
            aria-valuetext={`${time.toFixed(2)} 秒`}
            type="range"
            className="min-w-0 flex-1 accent-[var(--accent)]"
            min={0}
            max={duration}
            step="any"
            value={time}
            disabled={restoring}
            onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          />
          <time className="shrink-0 text-[12px] tabular-nums">{duration.toFixed(2)} 秒</time>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button className="icon-button" type="button" disabled={restoring}
              aria-label="对照上一帧" onClick={() => seek(timeRef.current - 1 / current.fps)}>
              <SkipBack size={15} />
            </button>
            <button className="button" type="button" disabled={restoring} onClick={toggle}>
              {active ? <Pause size={15} /> : <Play size={15} />}
              {active ? "暂停" : "同步播放"}
            </button>
            <button className="icon-button" type="button" disabled={restoring}
              aria-label="对照下一帧" onClick={() => seek(timeRef.current + 1 / current.fps)}>
              <SkipForward size={15} />
            </button>
          </div>
          <label className="flex! items-center gap-2 text-[12px]">
            试听
            <select
              aria-label="版本试听"
              value={sound}
              disabled={restoring}
              onChange={(event) => {
                const side = event.currentTarget.value;
                setSound(side === "saved" || side === "current" ? side : "muted");
              }}
            >
              <option value="muted">静音</option>
              <option value="saved">保存的版本</option>
              <option value="current">当前版本</option>
            </select>
          </label>
          {sound !== "muted" && (
            <VersionAudio key={sound} timeline={comparison[sound]} time={time} playing={active} />
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {unchanged && <p className="text-[12px] text-[var(--muted)]">两个版本的时间线一致。</p>}
        <button className="button primary" type="button" disabled={restoring || unchanged}
          onClick={() => {
            setPlaying(false);
            onRestore(timeRef.current);
          }}>
          <RotateCcw size={15} />
          {restoring ? "正在恢复…" : "恢复此版本"}
        </button>
      </div>
    </div>
  );
}

export function VersionComparisonDialog({
  selection, initialTime, onClose, onRestore,
}: {
  selection: { id: string; projectId: string };
  initialTime: number;
  onClose: () => void;
  onRestore: (comparison: VersionComparison, at: number) => Promise<void>;
}) {
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");
  const preview = useQuery({
    queryKey: ["motion-version-compare", selection.projectId, selection.id],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ compare: selection.id });
      const result = await readVersionResponse(await fetch(`/__motion/snapshots?${params}`, { signal }),
        VersionComparisonSchema, "版本对照读取失败。");
      if (result.restore.projectId !== selection.projectId) throw new Error("当前工程已切换。");
      return result;
    },
    staleTime: Infinity,
    gcTime: 0,
  });

  const restore = async (comparison: VersionComparison, at: number) => {
    if (restoring) return;
    setRestoring(true);
    setError("");
    try {
      await onRestore(comparison, at);
    } catch (error) {
      setError(error instanceof Error ? error.message : "恢复版本失败。");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Modal
      title="版本对照"
      className="studio-export-dialog"
      onClose={() => { if (!restoring) onClose(); }}
    >
      <div className="grid min-h-0 gap-2 overflow-y-auto">
        {preview.isFetching ? (
          <p className="text-[13px] text-[var(--muted)]" role="status">正在读取版本…</p>
        ) : preview.isError ? (
          <p className="warning text-[13px]" role="alert">{preview.error.message}</p>
        ) : preview.data && (
          <VersionPlayback
            key={preview.dataUpdatedAt}
            comparison={preview.data}
            initialTime={initialTime}
            restoring={restoring}
            onRestore={(at) => { if (preview.data) void restore(preview.data, at); }}
          />
        )}
        {(error || preview.isError) && (
          <div className="flex flex-wrap items-center gap-2">
            {error && <p className="warning text-[13px]" role="alert">{error}</p>}
            <button className="button" type="button" disabled={preview.isFetching} onClick={() => {
              setError("");
              void preview.refetch();
            }}>重新读取</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

import { Download, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { renderCoverPng, type CoverStyle } from "../coverDesign";
import { CoverFrameResultSchema, type CoverFrameRequest, type CoverFrameResult } from "../coverFrames";
import { getMotionFrame, mediaAspectFit } from "../renderFrames";
import type { AspectFitMode, MotionTimeline } from "../schema";
import { readVersionResponse, type VersionTarget } from "../versions";

const designs = {
  landscape: { label: "横版", width: 1280, height: 720 },
  portrait: { label: "竖版", width: 720, height: 1280 },
} as const;

type Design = keyof typeof designs;
type CoverJob = "recommend" | "current" | Design;

interface CoverOutput {
  key: string;
  title: string;
  width: number;
  height: number;
  at: number;
  png: Blob;
}

function CoverPreview({ cover, label, sequence, onDownload }: {
  cover: CoverOutput;
  label?: string;
  sequence: number;
  onDownload: () => void;
}) {
  const [image, setImage] = useState<{ png: Blob; url: string }>();
  useEffect(() => {
    const url = URL.createObjectURL(cover.png);
    setImage({ png: cover.png, url });
    return () => URL.revokeObjectURL(url);
  }, [cover.png]);
  const url = image?.png === cover.png ? image.url : undefined;
  if (!url) return null;
  const name = cover.title.normalize("NFKC").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60) || "ClipForge";
  return (
    <figure className="m-0 grid min-w-0 gap-2 rounded-lg border border-[var(--line)] p-2">
      <img className="motion-cover-preview" src={url} alt={`${label ?? ""}封面预览`} />
      <figcaption className="row wrap gap-2">
        <span className="muted text-xs">{cover.width} × {cover.height} · {cover.at.toFixed(2)} 秒</span>
        <a className="button small" href={url} onClick={onDownload}
          download={`${name}_${cover.width}x${cover.height}_${String(sequence).padStart(2, "0")}.png`}>
          <Download size={12} /> 下载{label ?? "封面"} PNG
        </a>
      </figcaption>
    </figure>
  );
}

export function CoverDesigner({
  timeline, at, width, height, previewTimeline, exportFit, projectId, mediaRevision, rendering, sequence,
  style, onStyleChange, onSeek, onBusyChange, onDownload, getSavedTarget,
}: {
  timeline: MotionTimeline;
  at: number;
  width: number;
  height: number;
  previewTimeline: MotionTimeline;
  exportFit?: AspectFitMode;
  projectId: string;
  mediaRevision: number;
  rendering: boolean;
  sequence: number;
  style: CoverStyle;
  onStyleChange: (style: CoverStyle) => void;
  onSeek: (at: number) => void;
  onBusyChange: (busy: boolean) => void;
  onDownload: () => void;
  getSavedTarget: () => Promise<VersionTarget>;
}) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [job, setJob] = useState<CoverJob>();
  const [outputs, setOutputs] = useState<Partial<Record<Exclude<CoverJob, "recommend">, CoverOutput>>>({});
  const [frames, setFrames] = useState<CoverFrameResult & { key: string; selected: number }>();
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  const sourceKey = JSON.stringify([projectId, timeline.durationSec, timeline.mediaTrack, mediaRevision]);
  const previewKey = JSON.stringify([sourceKey, width, height, previewTimeline.fps, previewTimeline.aspectFitMode, exportFit]);
  const candidates = frames?.key === previewKey ? frames : undefined;
  const selected = candidates?.selected === at ? candidates.frames.find((frame) => frame.atSec === at) : undefined;
  const caption = title.trim() || timeline.title;
  const currentKey = JSON.stringify([previewKey, at, caption, style, timeline.stylePreferences?.accentColor, selected?.x, selected?.y]);
  const scope = useRef({ sourceKey, previewKey, currentKey });
  scope.current = { sourceKey, previewKey, currentKey };

  const recommend = async (width: number, height: number, fps: number, fit: CoverFrameRequest["fit"], signal: AbortSignal) => {
    const target = await getSavedTarget();
    signal.throwIfAborted();
    const response = await fetch("/__motion/cover-frames", {
      method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...target, width, height, fps, fit }),
    });
    return readVersionResponse(response, CoverFrameResultSchema, "无法推荐封面画面。");
  };

  const run = async (mode: CoverJob) => {
    if (request.current || rendering) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    request.current = controller;
    setError("");
    setJob(mode);
    if (mode !== "recommend") onBusyChange(true);
    try {
      if (mode === "recommend") {
        const result = await recommend(width, height, previewTimeline.fps, exportFit ?? "project", signal);
        if (signal.aborted || scope.current.previewKey !== previewKey) return;
        const first = result.frames[0];
        if (!first) throw new Error("没有找到清晰的候选画面，可以手动定位到封面帧。");
        setFrames({ ...result, key: previewKey, selected: first.atSec });
        onSeek(first.atSec);
        return;
      }
      const design = mode === "current" ? { width, height } : designs[mode];
      const key = mode === "current" ? currentKey : sourceKey;
      let frame = mode === "current" ? selected : undefined;
      if (mode !== "current" && projectId && timeline.mediaTrack.length) {
        const result = await recommend(design.width, design.height, timeline.fps, "cover", signal);
        frame = result.frames[0];
      }
      const time = frame?.atSec ?? at;
      const png = await renderCoverPng({
        ...design, timeline: mode === "current" ? previewTimeline : timeline,
        fit: mode === "current" ? undefined : "cover", at: time, title: caption, style, frame, signal,
        preview: document.querySelector<HTMLVideoElement>(".motion-export-preview video[data-clipforge-media]"),
      });
      if (controller.signal.aborted || key !== (mode === "current" ? scope.current.currentKey : scope.current.sourceKey)) return;
      setOutputs((previous) => ({ ...previous, [mode]: { ...design, key, png, at: time, title: caption } }));
    } catch (failure) {
      if (!controller.signal.aborted && scope.current.sourceKey === sourceKey) {
        setError(signal.aborted ? "封面处理超时，请重试或使用当前帧。" :
          failure instanceof Error && failure.name !== "EncodingError" ? failure.message : "无法生成当前画面的封面。");
      }
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        if (!controller.signal.aborted) {
          setJob(undefined);
          if (mode !== "recommend") onBusyChange(false);
        }
      }
    }
  };
  const disabled = rendering || Boolean(job);
  const current = outputs.current?.key === currentKey ? outputs.current : undefined;

  return (
    <details className="motion-cover-designer">
      <summary>设计封面</summary>
      <div className="motion-export-options">
        <label>
          封面标题
          <input value={title} maxLength={120} placeholder={timeline.title} disabled={disabled}
            onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label>
          封面样式
          <select aria-label="封面样式" value={style} disabled={disabled}
            onChange={(event) => onStyleChange(event.target.value === "tech" ? "tech" : "clean")}>
            <option value="clean">简洁标题</option>
            <option value="tech">科技线条</option>
          </select>
        </label>
        {(Object.keys(designs) as Design[]).map((orientation) => (
          <button key={orientation} type="button" className="button small" disabled={disabled}
            onClick={() => void run(orientation)}>
            <Sparkles size={12} /> {job === orientation ? `正在设计${designs[orientation].label}…` : `设计${designs[orientation].label}`}
          </button>
        ))}
        <button type="button" className="button small" disabled={disabled || !projectId || !timeline.mediaTrack.length}
          onClick={() => void run("recommend")}>
          {job === "recommend" ? "正在本机选帧…" : "推荐封面画面"}
        </button>
        <button type="button" className="button small" disabled={disabled} onClick={() => void run("current")}>
          {job === "current" ? "正在生成封面…" : "预览当前帧封面"}
        </button>
      </div>
      {candidates && (
        <div className="my-2 grid grid-cols-3 gap-2" role="group" aria-label="推荐封面候选">
          {candidates.frames.map((frame) => {
            const { media } = getMotionFrame(previewTimeline, frame.atSec, false);
            const fit = mediaAspectFit(previewTimeline, media);
            const image = `data:image/jpeg;base64,${frame.jpeg}`;
            return (
              <button type="button" key={frame.atSec} disabled={disabled} aria-pressed={selected === frame}
                className={`button min-w-0 flex-col p-1 text-xs ${selected === frame ? "primary" : ""}`}
                onClick={() => {
                  setFrames({ ...candidates, selected: frame.atSec });
                  onSeek(frame.atSec);
                  setError("");
                }}>
                <span className="grid h-20 w-full place-items-center overflow-hidden rounded bg-black">
                  <span className="relative overflow-hidden" style={{ width: `min(100%, ${80 * width / height}px)`, aspectRatio: width / height }}>
                    {fit === "blur" && <img alt="" src={image} className="absolute inset-0 h-full w-full scale-[1.16] object-cover blur-sm brightness-[0.72]" />}
                    <img alt="" src={image} className="absolute inset-0 h-full w-full"
                      style={{ objectFit: fit === "cover" ? "cover" : "contain", objectPosition: `${frame.x * 100}% ${frame.y * 100}%` }} />
                  </span>
                </span>
                <span>{frame.person ? "人物" : "画面"} · {frame.atSec.toFixed(2)} 秒</span>
              </button>
            );
          })}
        </div>
      )}
      {error && <p className="warning" role="alert">{error}</p>}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {(Object.keys(designs) as Design[]).map((orientation) => {
          const output = outputs[orientation];
          return output?.key === sourceKey && (
            <CoverPreview key={orientation} cover={output} label={designs[orientation].label}
              sequence={sequence} onDownload={onDownload} />
          );
        })}
      </div>
      {current && <CoverPreview cover={current} sequence={sequence} onDownload={onDownload} />}
    </details>
  );
}

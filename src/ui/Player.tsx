import {
  useState,
  useRef,
  useEffect,
  type CSSProperties,
  type RefObject,
  type ReactNode,
} from "react";
import "media-chrome/lang/zh-CN";
import { setLanguage } from "media-chrome/utils/i18n";
import {
  MediaController,
  MediaFullscreenButton,
  MediaPlaybackRateButton,
} from "media-chrome/react";
import {
  Clapperboard,
  Plus,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat2,
  ScanLine,
  Volume2,
  VolumeX,
  Captions,
  ChevronUp,
  Scissors,
} from "lucide-react";
import type {
  Project,
  Clip,
  MediaAsset,
  AtomicOperationRecord,
} from "../core/types";
import { operationTarget, operationNames } from "./OperationTrace";
import { clipDurationMs, formatTimecode, frameSize } from "../core/time";
import { TechFlowOverlay } from "./TechFlowOverlay";
import { TechTitleOverlay } from "./TechTitleOverlay";
import { CUE_FADE_IN_MS, cueRange, isVisualCue } from "../core/subtitles";
import { mediaUrl } from "./api";
import { pictureStyle, layerOf } from "./videoLayout";
import { filterToCss } from "../core/filters";
import { defaultCaptionStyle } from "./CaptionStyleEditor";
import { AudioLevelMeter } from "./AudioLevelMeter";
const time = (n: number) => formatTimecode(n).slice(0, -1);
setLanguage("zh-CN");
type Props = {
  canvasHint?: ReactNode;
  operation?: AtomicOperationRecord;
  operationApplied?: boolean;
  project: Project;
  rate: number;
  clip?: Clip;
  asset?: MediaAsset;
  videoRef: RefObject<HTMLVideoElement>;
  playhead: number;
  duration: number;
  playing: boolean;
  loop: boolean;
  muted: boolean;
  volume: number;
  onPlay: () => void;
  onSeek: (ms: number) => void;
  onLoop: () => void;
  onMute: () => void;
  onVolume: (n: number) => void;
  onRate: (n: number) => void;
  onFrame: (n: number) => void;
  onTick: () => void;
  onEnded: () => void;
  onError: () => void;
  onImport: () => void;
  canSplit?: boolean;
  onSplit?: () => void;
  disabled: boolean;
};
export function Player(p: Props) {
  const [guides, setGuides] = useState(false);
  const [subtitles, setSubtitles] = useState(true);
  const operationAt = p.operation
    ? operationTarget(p.operation, p.project.clips, p.operationApplied).at
    : undefined;
  const marker =
    p.operation && operationAt !== undefined
      ? {
          at: operationAt,
          name:
            operationNames[p.operation.operationType] ||
            p.operation.operationType,
          applied: !!p.operationApplied,
        }
      : undefined;
  const hasPicture = p.project.clips.some((clip) => clip.track === "video");
  const fadeDuration = p.clip?.transitionIn?.durationMs || 0;
  const cssFilter = filterToCss(p.clip?.filter);
  const opacity = fadeDuration
    ? Math.min(
        1,
        Math.max(0, (p.playhead - p.clip!.timelineInMs) / fadeDuration),
      )
    : 1;
  const { width, height } = frameSize(p.project.aspect, "1080");
  const visible = p.project.cues.flatMap((cue) => {
    const range = cueRange(cue, p.project.clips);
    if (!range || range.inMs > p.playhead || range.outMs <= p.playhead)
      return [];
    return [{ cue, elapsedMs: p.playhead - range.inMs, durationMs: range.outMs - range.inMs }];
  });
  return (
    <div className="preview-player" id="preview-surface">
      <div className="preview-meta">
        <div className="preview-heading">
          <strong>预览</strong>
          {p.asset && (
            <span className="preview-source" title={p.asset.name}>
              {p.asset.name}
            </span>
          )}
        </div>
        <div className="preview-tools">
          <div className="preview-format">
            <span>{p.project.aspect}</span>
            <span>{p.project.fps} fps</span>
          </div>
          <button
            className="icon-button"
            aria-label="切换安全参考线"
            aria-pressed={guides}
            onClick={() => setGuides(!guides)}
            title="安全参考线"
          >
            <ScanLine />
          </button>
          <button
            className="icon-button"
            aria-label="显示预览字幕"
            aria-pressed={subtitles}
            onClick={() => setSubtitles(!subtitles)}
            title="预览字幕"
          >
            <Captions />
          </button>
        </div>
      </div>
      {p.canvasHint && (
        <div className="canvas-context-slot">{p.canvasHint}</div>
      )}
      <div className="player-stage" data-empty={!hasPicture}>
        <div
          className={"video-frame aspect-" + p.project.aspect.replace(":", "-")}
        >
          <div style={pictureStyle(p.project, p.clip)}>
            {p.asset && p.asset.kind !== "image" ? (
              <MediaController
                id="editor-media"
                ref={(el) => {
                  if (el)
                    el.fullscreenElement =
                      document.getElementById("preview-surface")!;
                }}
                noHotkeys
                noVolumePref
                noMutedPref
                gesturesDisabled
                autohide="-1"
                className="media-controller"
                style={{ opacity }}
              >
                <video
                  slot="media"
                  ref={p.videoRef}
                  src={mediaUrl(p.project.id, p.asset.id)}
                  preload="auto"
                  playsInline
                  style={{
                    objectPosition: `${p.clip!.cropX * 100}% ${p.clip!.cropY * 100}%`,
                  }}
                  onTimeUpdate={p.onTick}
                  onEnded={p.onEnded}
                  onError={p.onError}
                  onRateChange={(e) => p.onRate(e.currentTarget.playbackRate)}
                />
              </MediaController>
            ) : p.asset ? (
              <img
                className="preview-image"
                alt={p.asset.name}
                src={mediaUrl(p.project.id, p.asset.id)}
                style={{
                  opacity,
                  objectPosition: `${p.clip!.cropX * 100}% ${p.clip!.cropY * 100}%`,
                  filter: cssFilter,
                }}
              />
            ) : hasPicture ? (
              <div className="preview-gap">当前位置无画面</div>
            ) : null}
          </div>
          {p.project.clips
            .filter(
              (c) =>
                c.track === "video" &&
                c.id !== p.clip?.id &&
                p.playhead >= c.timelineInMs &&
                p.playhead < c.timelineInMs + clipDurationMs(c),
            )
            .sort((a, b) => layerOf(a) - layerOf(b))
            .map((c) => {
              const asset = p.project.assets.find((a) => a.id === c.assetId);
              return (
                asset && (
                  <PictureLayer
                    key={c.id}
                    project={p.project}
                    clip={c}
                    asset={asset}
                    at={p.playhead}
                    playing={p.playing}
                    rate={p.rate}
                    onError={p.onError}
                  />
                )
              );
            })}
          {guides && (
            <div className="safe-guides" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
          {visible.map(({ cue, elapsedMs, durationMs }) =>
            cue.style?.animation === "tech-line" ? (
              <TechTitleOverlay
                key={cue.id}
                text={cue.text}
                style={cue.style}
                elapsedMs={elapsedMs}
                durationMs={durationMs}
                width={width}
                height={height}
              />
            ) : cue.style?.animation === "tech-flow" ? (
              <TechFlowOverlay
                key={cue.id}
                text={cue.text}
                style={cue.style}
                elapsedMs={elapsedMs}
                durationMs={durationMs}
                width={width}
                height={height}
              />
            ) : null,
          )}
          {subtitles &&
            (["top", "center", "bottom"] as const).map((position) => (
              <div
                key={position}
                className="subtitle-overlay"
                style={{
                  position: "absolute",
                  left: "8%",
                  right: "8%",
                  bottom: position === "bottom" ? "8%" : "auto",
                  top:
                    position === "top"
                      ? "8%"
                      : position === "center"
                        ? "50%"
                        : "auto",
                  transform:
                    position === "center" ? "translateY(-50%)" : undefined,
                }}
              >
                {visible
                  .filter(
                    ({ cue }) =>
                      !isVisualCue(cue) &&
                      (cue.style?.position || "bottom") === position,
                  )
                  .map(({ cue, elapsedMs }) => {
                    const style = cue.style || defaultCaptionStyle;
                    return (
                      <div
                        key={cue.id}
                        style={{
                          fontFamily: style.fontFamily,
                          fontSize: `max(12px, ${(style.fontSize / width) * 100}cqw)`,
                          color: style.color,
                          opacity:
                            style.animation === "fade-in"
                              ? Math.min(elapsedMs / CUE_FADE_IN_MS, 1)
                              : undefined,
                          lineHeight: 1.25,
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                          textAlign: "center",
                          marginTop: 4,
                        }}
                      >
                        <span
                          style={{
                            background: style.background,
                            boxDecorationBreak: "clone",
                            padding: "2px 4px",
                          }}
                        >
                          {cue.text}
                        </span>
                      </div>
                    );
                  })}
              </div>
            ))}
        </div>
        {!hasPicture && (
          <div className="preview-empty">
            <Clapperboard size={26} aria-hidden="true" />
            <strong>添加素材开始剪辑</strong>
            <button
              className="button"
              onClick={p.onImport}
              disabled={p.disabled}
            >
              <Plus size={15} aria-hidden="true" /> 导入素材
            </button>
          </div>
        )}
        {hasPicture && !p.disabled && (
          <div
            className="player-floating-hud"
            role="toolbar"
            aria-label="画布悬浮控制"
          >
            <button
              type="button"
              className="icon-button"
              title="上一帧（←）"
              aria-label="上一帧"
              disabled={!p.duration}
              onClick={() => p.onFrame(-1)}
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              className="player-hud-play"
              title={p.playing ? "暂停（空格）" : "播放（空格）"}
              aria-label={p.playing ? "暂停" : "播放"}
              disabled={!p.duration}
              onClick={p.onPlay}
            >
              {p.playing ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button
              type="button"
              className="icon-button"
              title="下一帧（→）"
              aria-label="下一帧"
              disabled={!p.duration}
              onClick={() => p.onFrame(1)}
            >
              <SkipForward size={14} />
            </button>
            {p.canSplit && p.onSplit && (
              <button
                type="button"
                className="player-hud-split"
                title="在此帧剪开（S）"
                aria-label="在当前帧分割片段"
                onClick={p.onSplit}
              >
                <Scissors size={13} />
                <span>分割</span>
              </button>
            )}
          </div>
        )}
      </div>
      <div className="player-controls">
        <div className="monitor-scrub-row">
          <span className="mono monitor-current" title="当前播放时间">
            {time(p.playhead)}
          </span>
          <MonitorProgress
            duration={p.duration}
            playhead={p.playhead}
            marker={marker}
            onSeek={p.onSeek}
          />
          <span className="mono monitor-duration" title="总时长">
            {time(p.duration)}
          </span>
        </div>
        <div className="transport">
          <div className="playback-buttons">
            <button
              className="icon-button"
              aria-label="上一帧"
              title="上一帧（←）"
              disabled={!p.duration}
              onClick={() => p.onFrame(-1)}
            >
              <SkipBack />
            </button>
            <button
              className="play-button"
              aria-label={p.playing ? "暂停播放" : "播放成片"}
              disabled={!p.duration}
              onClick={p.onPlay}
            >
              {p.playing ? <Pause /> : <Play />}
            </button>
            <button
              className="icon-button"
              aria-label="下一帧"
              title="下一帧（→）"
              disabled={!p.duration}
              onClick={() => p.onFrame(1)}
            >
              <SkipForward />
            </button>
          </div>
          <div className="monitor-controls">
            <button
              className="icon-button monitor-loop"
              aria-label="循环播放"
              aria-pressed={p.loop}
              title="循环播放"
              onClick={p.onLoop}
            >
              <Repeat2 />
            </button>
            {p.asset?.kind === "video" && (
              <MediaPlaybackRateButton
                mediaController="editor-media"
                rates={[0.5, 1, 1.5, 2]}
                aria-label="预览播放速度"
                title="预览播放速度"
              />
            )}
            <MonitorAudio
              muted={p.muted}
              volume={p.volume}
              onMute={p.onMute}
              onVolume={p.onVolume}
            />
            <AudioLevelMeter
              mediaRef={p.videoRef}
              playing={p.playing}
              muted={p.muted}
              volume={p.volume}
            />
            {p.asset?.kind === "video" && (
              <MediaFullscreenButton
                mediaController="editor-media"
                aria-label="全屏预览"
                title="全屏预览"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MonitorAudio({
  muted,
  volume,
  onMute,
  onVolume,
}: Pick<Props, "muted" | "volume" | "onMute" | "onVolume">) {
  const menu = useRef<HTMLDetailsElement>(null);
  const toggle = useRef<HTMLElement>(null);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const details = menu.current;
      if (details?.open && !details.contains(event.target as Node))
        details.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  return (
    <div className="monitor-audio">
      <button
        className="icon-button preview-mute"
        onClick={onMute}
        aria-label={muted ? "取消预览静音" : "预览静音"}
        title={muted ? "取消预览静音" : "预览静音"}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
      <details
        className="monitor-volume-menu"
        ref={menu}
        onBlur={(event) => {
          if (
            event.relatedTarget &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            event.currentTarget.open = false;
        }}
        onKeyDown={(event) => {
          if (event.key === " " && event.target === toggle.current)
            event.stopPropagation();
          if (event.key === "Escape" && event.currentTarget.open) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            toggle.current?.focus();
          }
        }}
      >
        <summary
          ref={toggle}
          className="icon-button"
          aria-label="调节预览音量"
          title="调节预览音量"
        >
          <ChevronUp />
        </summary>
        <label className="monitor-volume-panel">
          <span>预览音量</span>
          <output aria-hidden="true">{Math.round(volume * 100)}%</output>
          <input
            aria-label="预览音量"
            aria-valuetext={`${Math.round(volume * 100)}%`}
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(event) => onVolume(event.currentTarget.valueAsNumber)}
          />
        </label>
      </details>
    </div>
  );
}

function MonitorProgress({
  duration,
  playhead,
  marker,
  onSeek,
}: {
  duration: number;
  playhead: number;
  marker?: { at: number; name: string; applied: boolean };
  onSeek: (ms: number) => void;
}) {
  const [pointerPosition, setPointerPosition] = useState<number | null>(null);
  const scale = useRef<HTMLDivElement>(null);
  const max = Math.max(0, Math.ceil(duration) - 1);
  const position = Math.min(max, Math.max(0, Math.round(playhead)));
  const percent = (at: number) =>
    max ? Math.min(100, Math.max(0, (at / max) * 100)) : 0;
  const style: CSSProperties & { "--monitor-played": string } = {
    "--monitor-played": `${percent(position)}%`,
  };
  const markerPercent = marker ? percent(marker.at) : 0;
  const hoverPosition =
    max && pointerPosition !== null ? pointerPosition : null;

  return (
    <div className="monitor-progress" data-marker={!!marker} style={style}>
      <div className="monitor-progress-scale" ref={scale}>
        <div className="monitor-progress-track" aria-hidden="true" />
        {marker && (
          <div
            className="player-operation-target"
            data-applied={marker.applied}
            data-align={markerPercent >= 50 ? "end" : "start"}
            style={{ left: `${markerPercent}%` }}
          >
            <button
              type="button"
              className="monitor-operation-label"
              disabled={!max}
              title={`${marker.name} · ${time(marker.at)}`}
              aria-label={`定位${marker.name} · ${time(marker.at)}`}
              onClick={() => onSeek(marker.at)}
            >
              {marker.name}
            </button>
          </div>
        )}
        {hoverPosition !== null && (
          <div
            className="monitor-seek-time mono"
            aria-hidden="true"
            style={
              { "--monitor-hover": `${hoverPosition * 100}%` } as CSSProperties
            }
          >
            {time(hoverPosition * max)}
          </div>
        )}
      </div>
      <input
        className="player-scrub"
        aria-label="预览播放位置"
        aria-valuetext={formatTimecode(position)}
        type="range"
        min={0}
        max={max || 1}
        step={1}
        value={position}
        onChange={(event) => onSeek(event.currentTarget.valueAsNumber)}
        onPointerMove={(event) => {
          const bounds = scale.current?.getBoundingClientRect();
          if (event.pointerType !== "mouse" || !bounds?.width) return;
          setPointerPosition(
            Math.max(
              0,
              Math.min(1, (event.clientX - bounds.left) / bounds.width),
            ),
          );
        }}
        onPointerLeave={() => setPointerPosition(null)}
        onPointerCancel={() => setPointerPosition(null)}
        disabled={!max}
      />
    </div>
  );
}

function PictureLayer({
  project,
  clip,
  asset,
  at,
  playing,
  rate,
  onError,
}: {
  project: Project;
  clip: Clip;
  asset: MediaAsset;
  at: number;
  playing: boolean;
  rate: number;
  onError: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      const expected = (clip.sourceInMs + at - clip.timelineInMs) / 1000;
      if (Math.abs(el.currentTime - expected) > (playing ? 0.15 : 0.001))
        el.currentTime = expected;
      el.playbackRate = rate;
      if (playing) void el.play().catch(onError);
      else el.pause();
    };
    sync();
    el.addEventListener("loadedmetadata", sync, { once: true });
    return () => {
      el.removeEventListener("loadedmetadata", sync);
    };
  }, [at, playing, rate, clip.sourceInMs, clip.timelineInMs]);
  const opacity = clip.transitionIn
    ? Math.min(
        1,
        Math.max(0, (at - clip.timelineInMs) / clip.transitionIn.durationMs),
      )
    : 1;
  const style = {
    width: "100%",
    height: "100%",
    objectFit: "cover" as const,
    objectPosition: `${clip.cropX * 100}% ${clip.cropY * 100}%`,
  };
  return (
    <div
      data-video-layer={layerOf(clip)}
      style={{ ...pictureStyle(project, clip), opacity, pointerEvents: "none" }}
    >
      {asset.kind === "image" ? (
        <img
          alt={asset.name}
          src={mediaUrl(project.id, asset.id)}
          style={style}
          onError={onError}
        />
      ) : (
        <video
          ref={ref}
          src={mediaUrl(project.id, asset.id)}
          muted
          playsInline
          preload="metadata"
          style={style}
          onError={onError}
        />
      )}
    </div>
  );
}

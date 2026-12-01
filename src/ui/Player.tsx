import {
  useState,
  useRef,
  useEffect,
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
} from "lucide-react";
import type {
  Project,
  Clip,
  MediaAsset,
  AtomicOperationRecord,
} from "../core/types";
import { operationTarget, operationNames } from "./OperationTrace";
import { formatTimecode } from "../core/time";
import { CUE_FADE_IN_MS, cueRange } from "../core/subtitles";
import { mediaUrl } from "./api";
import { pictureStyle, layerOf } from "./videoLayout";
import { clipDurationMs } from "../core/time";
import { defaultCaptionStyle } from "./CaptionStyleEditor";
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
  disabled: boolean;
};
export function Player(p: Props) {
  const [guides, setGuides] = useState(false);
  const [subtitles, setSubtitles] = useState(true);
  const operationAt = p.operation
    ? operationTarget(p.operation, p.project.clips, p.operationApplied).at
    : undefined;
  const fadeDuration = p.clip?.transitionIn?.durationMs || 0;
  const opacity = fadeDuration
    ? Math.min(
        1,
        Math.max(0, (p.playhead - p.clip!.timelineInMs) / fadeDuration),
      )
    : 1;
  const visible = p.project.cues.flatMap((cue) => {
    const range = cueRange(cue, p.project.clips);
    if (!range || range.inMs > p.playhead || range.outMs <= p.playhead)
      return [];
    return [{ cue, elapsedMs: p.playhead - range.inMs }];
  });
  return (
    <div className="preview-player" id="preview-surface">
      <div className="preview-meta">
        <div className="row">
          <strong>画面预览</strong>
        </div>
        <span>
          {p.project.aspect} <span className="meta-separator">/</span>{" "}
          {p.project.fps} fps
        </span>
      </div>
      {p.canvasHint && (
        <div className="canvas-context-slot">{p.canvasHint}</div>
      )}
      <div className="player-stage">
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
                  preload="metadata"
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
                }}
              />
            ) : (
              <div className="monitor-empty">
                <div className="empty-frame-icon">
                  <Clapperboard />
                </div>
                <strong>好故事，从第一帧开始</strong>
                <span>导入素材，或从剧本生成画面</span>
                <button
                  className="button"
                  onClick={p.onImport}
                  disabled={p.disabled}
                >
                  <Plus />
                  导入素材
                </button>
              </div>
            )}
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
                    ({ cue }) => (cue.style?.position || "bottom") === position,
                  )
                  .map(({ cue, elapsedMs }) => {
                    const style = cue.style || defaultCaptionStyle;
                    const width = p.project.aspect === "16:9" ? 1920 : 1080;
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
        <div className="stage-tools">
          <button
            aria-label="切换安全参考线"
            aria-pressed={guides}
            className={guides ? "active" : ""}
            onClick={() => setGuides(!guides)}
            title="安全参考线"
          >
            <ScanLine />
          </button>
          <button
            aria-label="显示预览字幕"
            aria-pressed={subtitles}
            className={subtitles ? "active" : ""}
            onClick={() => setSubtitles(!subtitles)}
            title="预览字幕"
          >
            <Captions />
          </button>
        </div>
        {p.asset && <span className="stage-file">{p.asset.name}</span>}
      </div>
      <div className="player-controls">
        {p.operation && operationAt !== undefined && (
          <div
            className="player-operation-target"
            data-applied={p.operationApplied}
            aria-label="播放器操作定位"
          >
            <span
              style={{
                left: `${Math.max(0, Math.min(100, (operationAt / Math.max(1, p.duration)) * 100))}%`,
              }}
            >
              {operationNames[p.operation.operationType] ||
                p.operation.operationType}
            </span>
          </div>
        )}
        <input
          className="player-scrub"
          aria-label="预览播放位置"
          type="range"
          min="0"
          max={p.duration || 1}
          step={1}
          value={Math.min(p.playhead, p.duration)}
          onChange={(e) => p.onSeek(+e.target.value)}
          disabled={!p.duration}
        />
        <div className="transport">
          <span className="mono player-time">
            <b>{time(p.playhead)}</b>
            <span> / {time(p.duration)}</span>
          </span>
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
              className={"icon-button " + (p.loop ? "active" : "")}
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
            <button
              className="icon-button preview-mute"
              onClick={p.onMute}
              aria-label={p.muted ? "取消预览静音" : "预览静音"}
              title="仅控制预览声音"
            >
              {p.muted ? <VolumeX /> : <Volume2 />}
            </button>
            <input
              className="monitor-volume"
              aria-label="预览音量"
              title="预览音量"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={p.volume}
              onChange={(e) => p.onVolume(+e.target.value)}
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

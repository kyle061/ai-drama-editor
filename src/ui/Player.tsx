import { useState, type RefObject } from "react";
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
import type { Project, Clip, MediaAsset } from "../core/types";
import { clipDurationMs, clipSpeed, formatTimecode } from "../core/time";
import { FILTER_PRESETS, filterToCss } from "../core/filters";
import { cueRange } from "../core/subtitles";
import { mediaUrl } from "./api";
const time = (n: number) => formatTimecode(n).slice(0, -1);
setLanguage("zh-CN");
type Props = {
  project: Project;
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
  const clipDur = p.clip ? clipDurationMs(p.clip) : 0;
  const localMs = p.clip ? Math.max(0, p.playhead - p.clip.timelineInMs) : 0;
  const fadeInDur =
    p.clip?.transitionIn?.type === "fade" ? p.clip.transitionIn.durationMs : 0;
  const flashInDur =
    p.clip?.transitionIn?.type === "flash" ? p.clip.transitionIn.durationMs : 0;
  const fadeOutDur = p.clip?.transitionOut?.durationMs || 0;
  let opacity = 1;
  if (fadeInDur > 0 && localMs < fadeInDur) {
    opacity = Math.min(opacity, Math.max(0, localMs / fadeInDur));
  }
  if (fadeOutDur > 0 && clipDur > 0 && clipDur - localMs < fadeOutDur) {
    opacity = Math.min(opacity, Math.max(0, (clipDur - localMs) / fadeOutDur));
  }
  const flashOpacity =
    flashInDur > 0 && localMs < flashInDur
      ? Math.max(0, 1 - localMs / flashInDur)
      : 0;
  const cssFilter = filterToCss(p.clip?.filter);
  const speed = p.clip ? clipSpeed(p.clip) : 1;
  const filterLabel =
    p.clip?.filter && p.clip.filter.preset !== "none"
      ? FILTER_PRESETS[p.clip.filter.preset]?.label
      : "";
  const visible = p.project.cues.filter((c) => {
    const r = cueRange(c, p.project.clips);
    return r && r.inMs <= p.playhead && r.outMs > p.playhead;
  });
  return (
    <div className="preview-player" id="preview-surface">
      <div className="preview-meta">
        <div className="row">
          <span className="panel-dot" />
          <strong>播放器</strong>
          <span className="preview-quality">预览</span>
          {speed !== 1 && <span className="preview-badge">{speed}x</span>}
          {filterLabel && <span className="preview-badge">{filterLabel}</span>}
        </div>
        <span>
          {p.project.aspect} <span className="meta-separator">/</span>{" "}
          {p.project.fps} fps
        </span>
      </div>
      <div className="player-stage">
        <div
          className={"video-frame aspect-" + p.project.aspect.replace(":", "-")}
        >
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
                  filter: cssFilter,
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
          ) : p.duration > 0 ? (
            <div className="monitor-gap" aria-label="时间线黑屏间隙" />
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
          {flashOpacity > 0.01 && (
            <div
              className="flash-overlay"
              aria-hidden="true"
              style={{ opacity: flashOpacity }}
            />
          )}
          {guides && (
            <div className="safe-guides" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
          {subtitles && (
            <div className="subtitle-overlay">
              {visible.map((c) => (
                <div
                  className={c.role === "source" ? "" : "translation"}
                  key={c.id}
                >
                  {c.text}
                </div>
              ))}
            </div>
          )}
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

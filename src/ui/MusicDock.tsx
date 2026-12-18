import { useState } from "react";
import { AudioLines, Plus, Upload } from "lucide-react";
import type { Project } from "../core/types";
import { clipDurationMs, formatTimecode } from "../core/time";
import { mediaUrl } from "./api";

export function MusicDock({
  project,
  selectedId,
  disabled,
  playing,
  onImport,
  onSelect,
  onAdd,
  onFit,
}: {
  project: Project;
  selectedId: string;
  disabled: boolean;
  playing: boolean;
  onImport: () => void;
  onSelect: (clipId: string) => void;
  onAdd: (assetId: string) => void;
  onFit: (clipId: string) => void;
}) {
  const [auditionId, setAuditionId] = useState("");
  const assets = project.assets.filter((asset) => asset.kind === "audio");
  const track = project.clips.filter((clip) => clip.track === "audio");
  const selected = track.find((clip) => clip.id === selectedId);
  const audition = assets.find((asset) => asset.id === auditionId);
  const videoEnd = Math.max(
    0,
    ...project.clips
      .filter((clip) => clip.track === "video")
      .map((clip) => clip.timelineInMs + clipDurationMs(clip)),
  );
  const title = (assetId: string) =>
    assets.find((asset) => asset.id === assetId)?.name || "音频片段";
  const displayTime = (ms: number) =>
    formatTimecode(ms).slice(ms < 3_600_000 ? 3 : 0, -1);
  const fitUnavailable =
    selected &&
    (selected.locked || selected.mustKeep
      ? "请先解除锁定或必保设置"
      : !videoEnd
        ? "请先添加视频"
        : videoEnd - selected.timelineInMs < 40
          ? "这段音乐在画面结尾附近或之后开始"
          : selected.timelineInMs + clipDurationMs(selected) <= videoEnd + 0.001
            ? "音乐已在画面结束前收尾"
            : "");

  return (
    <section className="music-dock" aria-label="音乐工作区">
      <div className="music-dock-head">
        <h3>项目音频</h3>
        <button className="button" disabled={disabled} onClick={onImport}>
          <Upload size={16} aria-hidden="true" />
          导入音乐
        </button>
      </div>
      {assets.length ? (
        <ul className="music-rows">
          {assets.map((asset) => (
            <li key={asset.id}>
              <button
                className="music-item"
                aria-pressed={auditionId === asset.id}
                disabled={disabled || asset.status !== "ready"}
                onClick={() =>
                  setAuditionId(auditionId === asset.id ? "" : asset.id)
                }
                title={asset.name}
              >
                <AudioLines size={16} aria-hidden="true" />
                <span>{asset.name}</span>
                <time className="mono">{displayTime(asset.durationMs)}</time>
              </button>
              <button
                className="icon-button"
                aria-label={`将 ${asset.name} 加入音轨`}
                title="追加到音轨末尾"
                disabled={disabled || asset.status !== "ready"}
                onClick={() => onAdd(asset.id)}
              >
                <Plus aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="music-note">导入 MP3、WAV、M4A 等本地音频。</p>
      )}
      {audition && !playing && !disabled && (
        <audio
          className="music-audition"
          aria-label={`试听 ${audition.name}`}
          key={audition.id}
          src={mediaUrl(project.id, audition.id)}
          preload="metadata"
          controls
        />
      )}
      <div className="music-dock-head music-track-head">
        <h3>时间线音轨</h3>
        <span>{track.length} 段</span>
      </div>
      {track.length ? (
        <ul className="music-rows">
          {track.map((clip) => (
            <li key={clip.id}>
              <button
                className="music-item"
                aria-pressed={clip.id === selectedId}
                onClick={() => onSelect(clip.id)}
                disabled={disabled}
                title={title(clip.assetId)}
              >
                <span>{title(clip.assetId)}</span>
                <time className="mono">{displayTime(clip.timelineInMs)}</time>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="music-note">导入的音乐会加入时间线音轨。</p>
      )}
      {selected && (
        <div className="music-fit">
          <button
            className="button"
            onClick={() => onFit(selected.id)}
            disabled={disabled || !!fitUnavailable}
          >
            对齐视频结尾
          </button>
          <p className="music-note">
            {fitUnavailable || "预览裁掉超出画面的音乐，确认后保存。"}
          </p>
        </div>
      )}
    </section>
  );
}

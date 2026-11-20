import { useState, useEffect } from "react";
import {
  Film,
  Music2,
  LockKeyhole,
  LockKeyholeOpen,
  RotateCcw,
  Volume2,
  Focus,
  Clock3,
  ChevronDown,
} from "lucide-react";
import { frameSize } from "../core/time";
import type {
  Aspect,
  VideoBox,
  Clip,
  MediaAsset,
  Command,
} from "../core/types";
export function Inspector({
  clip,
  aspect,
  asset,
  disabled,
  onSave,
}: {
  clip?: Clip;
  aspect: Aspect;
  asset?: MediaAsset;
  disabled: boolean;
  onSave: (commands: Command[], label: string) => unknown;
}) {
  const [start, setStart] = useState(0),
    [end, setEnd] = useState(0),
    [volume, setVolume] = useState(1),
    [audioFadeIn, setAudioFadeIn] = useState(0),
    [audioFadeOut, setAudioFadeOut] = useState(0),
    [x, setX] = useState(0.5),
    [y, setY] = useState(0.5),
    [fade, setFade] = useState(0);
  useEffect(() => {
    if (clip) {
      setStart(clip.sourceInMs / 1000);
      setEnd(clip.sourceOutMs / 1000);
      setVolume(clip.volume);
      setAudioFadeIn((clip.audioFadeInMs || 0) / 1000);
      setAudioFadeOut((clip.audioFadeOutMs || 0) / 1000);
      setX(clip.cropX);
      setY(clip.cropY);
      setFade((clip.transitionIn?.durationMs || 0) / 1000);
    }
  }, [
    clip?.id,
    clip?.sourceInMs,
    clip?.sourceOutMs,
    clip?.volume,
    clip?.audioFadeInMs,
    clip?.audioFadeOutMs,
    clip?.cropX,
    clip?.cropY,
    clip?.transitionIn?.durationMs,
  ]);
  if (!clip)
    return (
      <div className="inspector-empty">
        <Focus />
        <h3>让每一帧都恰到好处</h3>
        <p>选中时间线上的片段，调整画面、声音与入出点。</p>
        <div className="shortcut-pairs">
          <span>
            分割片段<kbd>S</kbd>
          </span>
          <span>
            逐帧查看<kbd>← →</kbd>
          </span>
          <span>
            播放 / 暂停<kbd>空格</kbd>
          </span>
        </div>
      </div>
    );
  const locked = disabled || clip.locked;
  return (
    <div className="inspector-content">
      <div className="inspector-file">
        <span className="inspector-file-icon">
          {clip.track === "video" ? <Film /> : <Music2 />}
        </span>
        <div>
          <strong>{asset?.name || "素材缺失"}</strong>
          <span>
            {clip.track === "video" ? "视频片段" : "音频片段"} ·{" "}
            {((clip.sourceOutMs - clip.sourceInMs) / 1000).toFixed(2)} 秒
          </span>
        </div>
        <button
          className={"icon-button " + (clip.locked ? "active" : "")}
          aria-label={clip.locked ? "解锁片段" : "锁定片段"}
          disabled={disabled}
          onClick={() =>
            onSave(
              [{ type: "setLock", clipId: clip.id, locked: !clip.locked }],
              "切换锁定",
            )
          }
        >
          {clip.locked ? <LockKeyhole /> : <LockKeyholeOpen />}
        </button>
      </div>
      {clip.track === "video" && (
        <VideoLayoutControls
          key={clip.id}
          clip={clip}
          aspect={aspect}
          disabled={locked}
          onSave={onSave}
        />
      )}
      {asset && (
        <details className="property-group" open>
          <summary className="cursor-pointer text-xs font-semibold">
            素材信息
          </summary>
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
            <dt className="opacity-60">原始时长</dt>
            <dd>{(asset.durationMs / 1000).toFixed(3)} 秒</dd>
            <dt className="opacity-60">视频编码</dt>
            <dd>{asset.videoCodec || "未记录"}</dd>
            <dt className="opacity-60">音频编码</dt>
            <dd>
              {asset.audioCodec || (asset.hasAudio ? "未记录" : "无音轨")}
            </dd>
            <dt className="opacity-60">码率</dt>
            <dd>
              {asset.bitrate
                ? `${Math.round(asset.bitrate / 1000)} kbps`
                : "未记录"}
            </dd>
            <dt className="opacity-60">采样率</dt>
            <dd>{asset.sampleRate ? `${asset.sampleRate} Hz` : "未记录"}</dd>
            <dt className="opacity-60">文件大小</dt>
            <dd>
              {asset.fingerprint
                ? `${(asset.fingerprint.size / 1024 / 1024).toFixed(2)} MB`
                : "未记录"}
            </dd>
            <dt className="opacity-60">媒体创建时间</dt>
            <dd className="break-all">{asset.mediaCreatedAt || "未记录"}</dd>
            <dt className="opacity-60">SHA-256</dt>
            <dd className="select-text break-all font-mono leading-relaxed">
              {asset.contentSha256 || "旧素材未计算，重新导入后可用"}
            </dd>
          </dl>
          {asset.statusReason && <p className="hint">{asset.statusReason}</p>}
        </details>
      )}
      <section className="property-group">
        <h3>
          <Clock3 />
          片段范围
        </h3>
        <div className="property-grid">
          <label>
            入点 <span>秒</span>
            <input
              aria-label="片段入点"
              type="number"
              min={0}
              step={0.1}
              value={start}
              onChange={(e) => setStart(+e.target.value)}
              disabled={locked}
            />
          </label>
          <label>
            出点 <span>秒</span>
            <input
              aria-label="片段出点"
              type="number"
              min={0}
              step={0.1}
              value={end}
              onChange={(e) => setEnd(+e.target.value)}
              disabled={locked}
            />
          </label>
        </div>
        <button
          className="button full"
          disabled={
            locked ||
            end <= start ||
            (start === clip.sourceInMs / 1000 &&
              end === clip.sourceOutMs / 1000)
          }
          onClick={() =>
            onSave(
              [
                {
                  type: "trim",
                  clipId: clip.id,
                  sourceInMs: Math.round(start * 1000),
                  sourceOutMs: Math.round(end * 1000),
                },
              ],
              "裁切片段",
            )
          }
        >
          应用裁切
        </button>
        <label className="check-label keep-label">
          <input
            type="checkbox"
            disabled={disabled}
            checked={clip.mustKeep}
            onChange={(e) =>
              onSave(
                [
                  {
                    type: "setLock",
                    clipId: clip.id,
                    mustKeep: e.target.checked,
                  },
                ],
                "设置必留片段",
              )
            }
          />
          AI 剪辑时保留此片段
        </label>
      </section>
      {clip.track === "video" && (
        <section className="property-group">
          <h3>
            <Focus />
            画面焦点
            <button
              className="icon-button"
              title="焦点居中"
              aria-label="重置画面焦点"
              disabled={locked}
              onClick={() =>
                onSave(
                  [
                    {
                      type: "setCrop",
                      clipId: clip.id,
                      cropX: 0.5,
                      cropY: 0.5,
                    },
                  ],
                  "居中画面",
                )
              }
            >
              <RotateCcw />
            </button>
          </h3>
          <div className="crop-miniature">
            <div style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />
            <i />
          </div>
          <label className="property-slider">
            水平位置<output>{Math.round(x * 100)}%</output>
            <input
              aria-label="水平画面焦点"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={x}
              disabled={locked}
              onChange={(e) => setX(+e.target.value)}
              onPointerUp={() =>
                onSave(
                  [{ type: "setCrop", clipId: clip.id, cropX: x, cropY: y }],
                  "调整画面焦点",
                )
              }
              onKeyUp={() =>
                onSave(
                  [{ type: "setCrop", clipId: clip.id, cropX: x, cropY: y }],
                  "调整画面焦点",
                )
              }
            />
          </label>
          <label className="property-slider">
            垂直位置<output>{Math.round(y * 100)}%</output>
            <input
              aria-label="垂直画面焦点"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={y}
              disabled={locked}
              onChange={(e) => setY(+e.target.value)}
              onPointerUp={() =>
                onSave(
                  [{ type: "setCrop", clipId: clip.id, cropX: x, cropY: y }],
                  "调整画面焦点",
                )
              }
              onKeyUp={() =>
                onSave(
                  [{ type: "setCrop", clipId: clip.id, cropX: x, cropY: y }],
                  "调整画面焦点",
                )
              }
            />
          </label>
          <p className="hint">切换画幅后，选择需要保留的画面区域。</p>
        </section>
      )}
      <section className="property-group">
        <h3>
          <Volume2 />
          声音
        </h3>
        <label className="property-slider">
          片段音量<output>{Math.round(volume * 100)}%</output>
          <input
            aria-label="片段音量"
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={volume}
            disabled={locked}
            onChange={(e) => setVolume(+e.target.value)}
            onPointerUp={() =>
              onSave(
                [{ type: "setVolume", clipId: clip.id, volume }],
                "调整片段音量",
              )
            }
            onKeyUp={() =>
              onSave(
                [{ type: "setVolume", clipId: clip.id, volume }],
                "调整片段音量",
              )
            }
          />
        </label>
        {volume > 1 && (
          <p className="hint">
            音量增强同时用于预览与导出。右下角监听音量仅影响预览。
          </p>
        )}
        <div className="property-grid">
          <label>
            声音淡入（秒）
            <input
              aria-label="声音淡入时长"
              type="number"
              min={0}
              max={(clip.sourceOutMs - clip.sourceInMs) / 1000 - audioFadeOut}
              step={0.1}
              value={Number.isFinite(audioFadeIn) ? audioFadeIn : ""}
              disabled={locked}
              onChange={(e) => setAudioFadeIn(e.target.valueAsNumber)}
            />
          </label>
          <label>
            声音淡出（秒）
            <input
              aria-label="声音淡出时长"
              type="number"
              min={0}
              max={(clip.sourceOutMs - clip.sourceInMs) / 1000 - audioFadeIn}
              step={0.1}
              value={Number.isFinite(audioFadeOut) ? audioFadeOut : ""}
              disabled={locked}
              onChange={(e) => setAudioFadeOut(e.target.valueAsNumber)}
            />
          </label>
        </div>
        <button
          className="button full subtle"
          disabled={
            locked ||
            !Number.isFinite(audioFadeIn) ||
            !Number.isFinite(audioFadeOut) ||
            audioFadeIn < 0 ||
            audioFadeOut < 0 ||
            (audioFadeIn + audioFadeOut) * 1000 >
              clip.sourceOutMs - clip.sourceInMs ||
            (Math.abs(audioFadeIn * 1000 - (clip.audioFadeInMs || 0)) < 0.001 &&
              Math.abs(audioFadeOut * 1000 - (clip.audioFadeOutMs || 0)) <
                0.001)
          }
          onClick={() =>
            onSave(
              [
                {
                  type: "setAudioFades",
                  clipId: clip.id,
                  fadeInMs: Math.round(audioFadeIn * 1000),
                  fadeOutMs: Math.round(audioFadeOut * 1000),
                },
              ],
              "调整声音淡入淡出",
            )
          }
        >
          应用声音淡入淡出
        </button>
        <p className="hint">
          从片段两端渐变音量，同时用于试听与导出。填 0
          可关闭，合计不能超过片段时长。
        </p>
        <button
          className="button full subtle"
          disabled={locked}
          onClick={() =>
            onSave(
              [
                {
                  type: "setVolume",
                  clipId: clip.id,
                  volume: clip.volume ? 0 : 1,
                },
              ],
              clip.volume ? "片段静音" : "恢复音量",
            )
          }
        >
          {clip.volume ? "将片段静音" : "恢复片段声音"}
        </button>
      </section>
      {clip.track === "video" && (
        <section className="property-group">
          <h3>画面淡入</h3>
          <label className="property-slider">
            淡入时长<output>{fade.toFixed(1)} 秒</output>
            <input
              aria-label="画面淡入时长"
              type="range"
              min={0}
              max={Math.min(2, (clip.sourceOutMs - clip.sourceInMs) / 1000)}
              step={0.1}
              value={fade}
              disabled={locked}
              onChange={(e) => setFade(+e.target.value)}
              onPointerUp={() =>
                onSave(
                  [
                    {
                      type: "setTransition",
                      clipId: clip.id,
                      transition: fade
                        ? { type: "fade", durationMs: Math.round(fade * 1000) }
                        : null,
                    },
                  ],
                  "设置画面淡入",
                )
              }
              onKeyUp={() =>
                onSave(
                  [
                    {
                      type: "setTransition",
                      clipId: clip.id,
                      transition: fade
                        ? { type: "fade", durationMs: Math.round(fade * 1000) }
                        : null,
                    },
                  ],
                  "设置画面淡入",
                )
              }
            />
          </label>
        </section>
      )}
    </div>
  );
}

function VideoLayoutControls({
  clip,
  aspect,
  disabled,
  onSave,
}: {
  clip: Clip;
  aspect: Aspect;
  disabled: boolean;
  onSave: (commands: Command[], label: string) => unknown;
}) {
  const size = frameSize(aspect, "1080");
  const full: VideoBox = { x: 0, y: 0, w: size.width, h: size.height };
  const [box, setBox] = useState<VideoBox>(clip.box ?? full);
  const [layer, setLayer] = useState(clip.videoLayer ?? 0);
  const [at, setAt] = useState(clip.timelineInMs / 1000);
  useEffect(() => {
    setBox(clip.box ?? full);
    setLayer(clip.videoLayer ?? 0);
    setAt(clip.timelineInMs / 1000);
  }, [
    clip.box?.x,
    clip.box?.y,
    clip.box?.w,
    clip.box?.h,
    clip.videoLayer,
    clip.timelineInMs,
    aspect,
  ]);
  const valid =
    Object.values(box).every(Number.isFinite) &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.w >= 2 &&
    box.h >= 2 &&
    box.x + box.w <= size.width &&
    box.y + box.h <= size.height &&
    Number.isFinite(at) &&
    at >= 0;
  function preset(value: VideoBox | null) {
    void onSave(
      [{ type: "setVideoLayout", clipId: clip.id, box: value }],
      "调整画面布局",
    );
  }
  const changed =
    JSON.stringify(box) !== JSON.stringify(clip.box ?? full) ||
    layer !== (clip.videoLayer ?? 0) ||
    at * 1000 !== clip.timelineInMs;
  return (
    <section className="property-group">
      <h3>
        <Focus />
        画面布局
      </h3>
      <div className="property-grid">
        <label>
          画面层
          <select
            aria-label="画面层"
            value={layer}
            disabled={disabled}
            onChange={(e) => setLayer(+e.target.value)}
          >
            {[3, 2, 1, 0].map((n) => (
              <option key={n} value={n}>
                V{n + 1} · {n ? "叠加" : "主画面"}
              </option>
            ))}
          </select>
        </label>
        <label>
          开始位置（秒）
          <input
            aria-label="画面开始位置"
            type="number"
            min={0}
            step={0.1}
            value={Number.isFinite(at) ? at : ""}
            disabled={disabled}
            onChange={(e) => setAt(e.target.valueAsNumber)}
          />
        </label>
      </div>
      <div className="my-3 flex flex-wrap gap-2" aria-label="常用画面布局">
        <button
          className="button subtle"
          disabled={disabled}
          onClick={() => preset(null)}
        >
          铺满
        </button>
        <button
          className="button subtle"
          disabled={disabled}
          onClick={() =>
            preset({
              x: Math.round(size.width * 0.65),
              y: Math.round(size.height * 0.05),
              w: Math.round(size.width * 0.3),
              h: Math.round(size.height * 0.3),
            })
          }
        >
          右上画中画
        </button>
        <button
          className="button subtle"
          disabled={disabled}
          onClick={() =>
            preset({ x: 0, y: 0, w: size.width / 2, h: size.height })
          }
        >
          左半屏
        </button>
        <button
          className="button subtle"
          disabled={disabled}
          onClick={() =>
            preset({
              x: size.width / 2,
              y: 0,
              w: size.width / 2,
              h: size.height,
            })
          }
        >
          右半屏
        </button>
      </div>
      <div className="property-grid">
        {(
          [
            ["x", "横向位置"],
            ["y", "纵向位置"],
            ["w", "画面宽度"],
            ["h", "画面高度"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            {label}（px）
            <input
              aria-label={label}
              type="number"
              min={key === "w" || key === "h" ? 2 : 0}
              step={2}
              value={Number.isFinite(box[key]) ? box[key] : ""}
              disabled={disabled}
              onChange={(e) =>
                setBox({ ...box, [key]: e.target.valueAsNumber })
              }
            />
          </label>
        ))}
      </div>
      {!valid && (
        <p className="hint" role="alert">
          位置和尺寸需在 {size.width} × {size.height} 画布内，宽高至少 2 像素。
        </p>
      )}
      <button
        className="button full"
        disabled={disabled || !valid || !changed}
        onClick={() => {
          const commands: Command[] = [
            { type: "setVideoLayout", clipId: clip.id, videoLayer: layer, box },
          ];
          if (at * 1000 !== clip.timelineInMs)
            commands.push({
              type: "move",
              clipId: clip.id,
              timelineInMs: Math.round(at * 1000),
              ripple: false,
            });
          void onSave(commands, "调整画面布局");
        }}
      >
        应用布局
      </button>
      <p className="hint">层号越大越靠上。仅调整当前片段，保存后可撤销。</p>
    </section>
  );
}

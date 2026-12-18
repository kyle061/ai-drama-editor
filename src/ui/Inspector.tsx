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
  Gauge,
  Palette,
  Sparkles,
} from "lucide-react";
import type {
  Clip,
  ClipFilterPreset,
  MediaAsset,
  Command,
} from "../core/types";
import { clipDurationMs, clipSpeed } from "../core/time";
import { FILTER_PRESETS, resolveFilter } from "../core/filters";

const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PRESET_KEYS: ClipFilterPreset[] = [
  "none",
  "cinema",
  "suspense",
  "warm",
  "cool",
  "bw",
];

export function Inspector({
  clip,
  asset,
  disabled,
  onSave,
}: {
  clip?: Clip;
  asset?: MediaAsset;
  disabled: boolean;
  onSave: (commands: Command[], label: string) => unknown;
}) {
  const [start, setStart] = useState(0),
    [end, setEnd] = useState(0),
    [speed, setSpeed] = useState(1),
    [volume, setVolume] = useState(1),
    [x, setX] = useState(0.5),
    [y, setY] = useState(0.5),
    [fadeInType, setFadeInType] = useState<"none" | "fade" | "flash">("none"),
    [fadeIn, setFadeIn] = useState(0.35),
    [fadeOut, setFadeOut] = useState(0),
    [preset, setPreset] = useState<ClipFilterPreset>("none"),
    [brightness, setBrightness] = useState(0),
    [contrast, setContrast] = useState(1),
    [saturation, setSaturation] = useState(1);

  useEffect(() => {
    if (clip) {
      setStart(clip.sourceInMs / 1000);
      setEnd(clip.sourceOutMs / 1000);
      setSpeed(clipSpeed(clip));
      setVolume(clip.volume);
      setX(clip.cropX);
      setY(clip.cropY);
      setFadeInType(clip.transitionIn ? clip.transitionIn.type : "none");
      setFadeIn((clip.transitionIn?.durationMs || 350) / 1000);
      setFadeOut((clip.transitionOut?.durationMs || 0) / 1000);
      const rf = resolveFilter(clip.filter);
      setPreset(rf.preset);
      setBrightness(rf.brightness);
      setContrast(rf.contrast);
      setSaturation(rf.saturation);
    }
  }, [
    clip?.id,
    clip?.sourceInMs,
    clip?.sourceOutMs,
    clip?.speed,
    clip?.volume,
    clip?.cropX,
    clip?.cropY,
    clip?.transitionIn?.type,
    clip?.transitionIn?.durationMs,
    clip?.transitionOut?.durationMs,
    clip?.filter?.preset,
    clip?.filter?.brightness,
    clip?.filter?.contrast,
    clip?.filter?.saturation,
  ]);

  if (!clip)
    return (
      <div className="inspector-empty">
        <Focus />
        <h3>让每一帧都恰到好处</h3>
        <p>选中时间线上的片段，调节倍速、调色、转场、画面与入出点。</p>
        <div className="shortcut-pairs">
          <span>
            分割片段<kbd>S</kbd>
          </span>
          <span>
            剃刀切分工具<kbd>C</kbd>
          </span>
          <span>
            裁去左 / 右<kbd>Q / W</kbd>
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
  const maxFade = Math.min(2, clipDurationMs(clip) / 1000);

  const applyFilterValues = (
    nextPreset: ClipFilterPreset,
    b: number,
    c: number,
    s: number,
  ) => {
    const isDefault =
      nextPreset === "none" &&
      Math.abs(b) < 0.005 &&
      Math.abs(c - 1) < 0.005 &&
      Math.abs(s - 1) < 0.005;
    void onSave(
      [
        {
          type: "setFilter",
          clipId: clip.id,
          filter: isDefault
            ? null
            : { preset: nextPreset, brightness: b, contrast: c, saturation: s },
        },
      ],
      "调整画面调色",
    );
  };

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
            {(clipDurationMs(clip) / 1000).toFixed(2)} 秒
            {clipSpeed(clip) !== 1 ? ` (${clipSpeed(clip)}x)` : ""}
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
              value={Number(start.toFixed(2))}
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
              value={Number(end.toFixed(2))}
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
            (Math.round(start * 1000) === clip.sourceInMs &&
              Math.round(end * 1000) === clip.sourceOutMs)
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
          AI 自动剪辑时必留此片段
        </label>
      </section>

      {asset?.kind !== "image" && (
        <section className="property-group">
          <h3>
            <Gauge />
            变速节奏
          </h3>
          <div className="preset-chips">
            {SPEED_PRESETS.map((v) => (
              <button
                key={v}
                className={Math.abs(speed - v) < 0.02 ? "active" : ""}
                disabled={locked}
                onClick={() => {
                  setSpeed(v);
                  void onSave(
                    [{ type: "setSpeed", clipId: clip.id, speed: v }],
                    `设置 ${v}x 倍速`,
                  );
                }}
              >
                {v}x
              </button>
            ))}
          </div>
          <label className="property-slider">
            自定义倍速<output>{speed.toFixed(2)}x</output>
            <input
              aria-label="片段倍速"
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={speed}
              disabled={locked}
              onChange={(e) => setSpeed(+e.target.value)}
              onPointerUp={() =>
                onSave(
                  [{ type: "setSpeed", clipId: clip.id, speed }],
                  `调整倍速 ${speed}x`,
                )
              }
              onKeyUp={() =>
                onSave(
                  [{ type: "setSpeed", clipId: clip.id, speed }],
                  `调整倍速 ${speed}x`,
                )
              }
            />
          </label>
        </section>
      )}

      {clip.track === "video" && (
        <section className="property-group">
          <h3>
            <Palette />
            调色滤镜
            <button
              className="icon-button"
              title="还原原片"
              aria-label="还原原片色调"
              disabled={locked}
              onClick={() => {
                setPreset("none");
                setBrightness(0);
                setContrast(1);
                setSaturation(1);
                void onSave(
                  [{ type: "setFilter", clipId: clip.id, filter: null }],
                  "还原原片色调",
                );
              }}
            >
              <RotateCcw />
            </button>
          </h3>
          <div className="preset-chips">
            {PRESET_KEYS.map((key) => (
              <button
                key={key}
                className={preset === key ? "active" : ""}
                disabled={locked}
                onClick={() => {
                  const cfg = FILTER_PRESETS[key];
                  setPreset(key);
                  setBrightness(cfg.brightness);
                  setContrast(cfg.contrast);
                  setSaturation(cfg.saturation);
                  applyFilterValues(
                    key,
                    cfg.brightness,
                    cfg.contrast,
                    cfg.saturation,
                  );
                }}
              >
                {FILTER_PRESETS[key].label}
              </button>
            ))}
          </div>
          <label className="property-slider">
            亮度<output>{Math.round(brightness * 100)}%</output>
            <input
              aria-label="亮度"
              type="range"
              min={-0.5}
              max={0.5}
              step={0.02}
              value={brightness}
              disabled={locked}
              onChange={(e) => setBrightness(+e.target.value)}
              onPointerUp={() =>
                applyFilterValues(preset, brightness, contrast, saturation)
              }
              onKeyUp={() =>
                applyFilterValues(preset, brightness, contrast, saturation)
              }
            />
          </label>
          <label className="property-slider">
            对比度<output>{Math.round(contrast * 100)}%</output>
            <input
              aria-label="对比度"
              type="range"
              min={0.5}
              max={1.8}
              step={0.02}
              value={contrast}
              disabled={locked}
              onChange={(e) => setContrast(+e.target.value)}
              onPointerUp={() =>
                applyFilterValues(preset, brightness, contrast, saturation)
              }
              onKeyUp={() =>
                applyFilterValues(preset, brightness, contrast, saturation)
              }
            />
          </label>
          <label className="property-slider">
            饱和度<output>{Math.round(saturation * 100)}%</output>
            <input
              aria-label="饱和度"
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={saturation}
              disabled={locked}
              onChange={(e) => setSaturation(+e.target.value)}
              onPointerUp={() =>
                applyFilterValues(preset, brightness, contrast, saturation)
              }
              onKeyUp={() =>
                applyFilterValues(preset, brightness, contrast, saturation)
              }
            />
          </label>
        </section>
      )}

      {clip.track === "video" && (
        <section className="property-group">
          <h3>
            <Sparkles />
            转场与淡入淡出
          </h3>
          <div className="preset-chips">
            {(
              [
                ["none", "无入场"],
                ["fade", "黑场淡入"],
                ["flash", "闪白切入"],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                className={fadeInType === t ? "active" : ""}
                disabled={locked}
                onClick={() => {
                  setFadeInType(t);
                  const ms = Math.max(80, Math.round((fadeIn || 0.35) * 1000));
                  void onSave(
                    [
                      {
                        type: "setTransition",
                        clipId: clip.id,
                        transition:
                          t === "none" ? null : { type: t, durationMs: ms },
                      },
                    ],
                    t === "none" ? "取消入场转场" : `设置${label}`,
                  );
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {fadeInType !== "none" && (
            <label className="property-slider">
              入场时长<output>{fadeIn.toFixed(2)} 秒</output>
              <input
                aria-label="画面淡入时长"
                type="range"
                min={0.1}
                max={Math.max(0.2, maxFade)}
                step={0.05}
                value={fadeIn}
                disabled={locked}
                onChange={(e) => setFadeIn(+e.target.value)}
                onPointerUp={() =>
                  onSave(
                    [
                      {
                        type: "setTransition",
                        clipId: clip.id,
                        transition: {
                          type: fadeInType,
                          durationMs: Math.round(fadeIn * 1000),
                        },
                      },
                    ],
                    "调整入场转场时长",
                  )
                }
                onKeyUp={() =>
                  onSave(
                    [
                      {
                        type: "setTransition",
                        clipId: clip.id,
                        transition: {
                          type: fadeInType,
                          durationMs: Math.round(fadeIn * 1000),
                        },
                      },
                    ],
                    "调整入场转场时长",
                  )
                }
              />
            </label>
          )}
          <label className="property-slider">
            结尾淡出<output>{fadeOut.toFixed(2)} 秒</output>
            <input
              aria-label="画面淡出时长"
              type="range"
              min={0}
              max={Math.max(0.2, maxFade)}
              step={0.05}
              value={fadeOut}
              disabled={locked}
              onChange={(e) => setFadeOut(+e.target.value)}
              onPointerUp={() =>
                onSave(
                  [
                    {
                      type: "setTransitionOut",
                      clipId: clip.id,
                      transition:
                        fadeOut >= 0.05
                          ? {
                              type: "fade",
                              durationMs: Math.round(fadeOut * 1000),
                            }
                          : null,
                    },
                  ],
                  "设置结尾淡出",
                )
              }
              onKeyUp={() =>
                onSave(
                  [
                    {
                      type: "setTransitionOut",
                      clipId: clip.id,
                      transition:
                        fadeOut >= 0.05
                          ? {
                              type: "fade",
                              durationMs: Math.round(fadeOut * 1000),
                            }
                          : null,
                    },
                  ],
                  "设置结尾淡出",
                )
              }
            />
          </label>
        </section>
      )}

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
            超过 100% 的音量增强将在导出时生效，预览最高为原始音量。
          </p>
        )}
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
    </div>
  );
}

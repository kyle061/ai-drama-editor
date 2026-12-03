import { useState } from "react";
import { Scissors, Upload } from "lucide-react";
import type { RoughCutOptions } from "../core/assistant";

const fields = [
  { key: "thresholdDb", title: "静音阈值", unit: "dB", min: -60, max: -18 },
  { key: "minSilenceMs", title: "最短停顿", unit: "ms", min: 250, max: 3000 },
  { key: "paddingMs", title: "每侧保留", unit: "ms", min: 0, max: 500 },
] as const;

export function RoughCutSettings({
  available,
  disabled,
  detecting,
  onImport,
  onPreview,
}: {
  available: boolean;
  disabled: boolean;
  detecting: boolean;
  onImport?: () => void;
  onPreview: (options: RoughCutOptions) => void;
}) {
  const [values, setValues] = useState({
    thresholdDb: "-35",
    minSilenceMs: "650",
    paddingMs: "120",
  });
  const options: RoughCutOptions = {
    thresholdDb: Number(values.thresholdDb),
    minSilenceMs: Number(values.minSilenceMs),
    paddingMs: Number(values.paddingMs),
  };
  const fieldsValid = fields.every(({ key, min, max }) => {
    const value = options[key];
    return (
      values[key] !== "" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max
    );
  });
  return (
    <form
      id="rough-cut-settings"
      aria-label="去掉长停顿"
      className="rough-cut-settings"
      onSubmit={(event) => {
        event.preventDefault();
        if (available && !disabled && fieldsValid) onPreview(options);
      }}
    >
      {!available ? (
        <>
          <p>把带原声的视频放到时间线上，即可检测停顿。</p>
          {onImport && (
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={onImport}
            >
              <Upload size={15} />
              导入素材
            </button>
          )}
        </>
      ) : (
        <>
          <p role={detecting ? "status" : undefined}>
            {detecting
              ? "正在检测时间线内的原声停顿…"
              : "在本机检测原声，只剪片段中间的长停顿。"}
          </p>
          <div className="rough-cut-fields">
            {fields.map(({ key, title, unit, min, max }) => (
              <label key={key}>
                {title}
                <span>
                  <input
                    type="number"
                    min={min}
                    max={max}
                    step={1}
                    required
                    disabled={disabled}
                    value={values[key]}
                    onChange={(event) =>
                      setValues({ ...values, [key]: event.target.value })
                    }
                  />
                  {unit}
                </span>
              </label>
            ))}
          </div>
          <button type="submit" className="button primary" disabled={disabled}>
            <Scissors size={15} />
            检测并预览
          </button>
        </>
      )}
    </form>
  );
}

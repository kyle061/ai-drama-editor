import { useState } from "react";
import type { CueStyle, Project } from "../core/types";

export const defaultCaptionStyle: CueStyle = {
  fontFamily: "sans-serif",
  fontSize: 52,
  color: "#ffffff",
  background: "#00000099",
  position: "bottom",
  maxLines: 3,
};

export function CaptionStyleEditor({
  project,
  busy,
  onApply,
}: {
  project: Project;
  busy: boolean;
  onApply: (style: CueStyle) => Promise<unknown>;
}) {
  const [style, setStyle] = useState<CueStyle>(
    project.cues.find((c) => c.style)?.style || defaultCaptionStyle,
  );
  const patch = (update: Partial<CueStyle>) =>
    setStyle({ ...style, ...update });
  return (
    <details className="tool-disclosure">
      <summary>字幕样式</summary>
      <form
        className="tool-form-section"
        onSubmit={(e) => {
          e.preventDefault();
          void onApply({ ...style, animation: undefined });
        }}
      >
        <div className="tool-field-grid">
          <label>
            字体
            <select
              aria-label="字幕字体"
              value={style.fontFamily}
              disabled={busy}
              onChange={(e) => patch({ fontFamily: e.target.value })}
            >
              <option value="sans-serif">系统无衬线</option>
              <option value="serif">系统衬线</option>
              <option value="monospace">等宽</option>
            </select>
          </label>
          <label>
            字号 / 输出像素
            <input
              aria-label="字幕字号"
              type="number"
              min={12}
              max={200}
              value={style.fontSize}
              disabled={busy}
              onChange={(e) => patch({ fontSize: +e.target.value })}
            />
          </label>
          <label>
            文字颜色
            <input
              aria-label="字幕文字颜色"
              type="color"
              value={style.color.slice(0, 7)}
              disabled={busy}
              onChange={(e) => patch({ color: e.target.value })}
            />
          </label>
          <label>
            背景颜色
            <input
              aria-label="字幕背景颜色"
              type="color"
              value={style.background.slice(0, 7)}
              disabled={busy}
              onChange={(e) => patch({ background: e.target.value + "99" })}
            />
          </label>
          <label>
            位置
            <select
              aria-label="字幕位置"
              value={style.position}
              disabled={busy}
              onChange={(e) =>
                patch({ position: e.target.value as CueStyle["position"] })
              }
            >
              <option value="bottom">底部</option>
              <option value="center">居中</option>
              <option value="top">顶部</option>
            </select>
          </label>
          <label>
            最大行数
            <input
              aria-label="字幕最大行数"
              type="number"
              min={1}
              max={6}
              value={style.maxLines}
              disabled={busy}
              onChange={(e) => patch({ maxLines: +e.target.value })}
            />
          </label>
        </div>
        <p className="tool-hint">
          应用到全部字幕，可撤销。锁定片段需先解锁。最终字体以导出预览为准。
        </p>
        <button
          className="button"
          disabled={busy || !project.cues.length}
          type="submit"
        >
          应用到全部 {project.cues.length} 条字幕
        </button>
      </form>
    </details>
  );
}

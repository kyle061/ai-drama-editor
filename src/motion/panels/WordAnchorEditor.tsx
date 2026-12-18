import { useState } from "react";
import type { MotionClip, SubtitleCue, WordAnchor } from "../schema";

const statusText: Record<NonNullable<WordAnchor["status"]>, string> = {
  word: "已对齐词时间",
  cue: "已按字幕估算",
  missing: "找不到绑定词 · 保持当前时间",
  ambiguous: "有多处相同词 · 请选择字幕",
  locked: "动效或音效已锁定 · 保持当前时间",
  overlap: "与其他动效重叠 · 保持当前时间",
};

export function WordAnchorEditor({
  clip,
  captions,
  locked,
  onUpdate,
}: {
  clip: MotionClip;
  captions: SubtitleCue[];
  locked: boolean;
  onUpdate: (clip: MotionClip) => void;
}) {
  const anchor = clip.wordAnchor;
  const [phrase, setPhrase] = useState(anchor?.phrase ?? "");
  const [cueId, setCueId] = useState(anchor?.cueId ?? "");
  const [offset, setOffset] = useState(String(anchor?.offsetSec ?? 0));
  const offsetSec = Number(offset);
  const canBind =
    !locked &&
    !!phrase.trim() &&
    Number.isFinite(offsetSec) &&
    Math.abs(offsetSec) <= 5;
  return (
    <section className="property-group">
      <h3>口播词锚点</h3>
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canBind) return;
          onUpdate({
            ...clip,
            wordAnchor: {
              phrase: phrase.trim(),
              offsetSec,
              cueId: cueId || undefined,
            },
          });
        }}
      >
        <div className="property-grid">
          <label>
            绑定词
            <input
              value={phrase}
              maxLength={40}
              placeholder="例如：破万"
              onChange={(event) => setPhrase(event.target.value)}
            />
          </label>
          <label>
            偏移 <span>秒</span>
            <input
              type="number"
              min={-5}
              max={5}
              step={0.001}
              value={offset}
              onChange={(event) => setOffset(event.target.value)}
            />
          </label>
        </div>
        <label className="grid gap-1 text-xs">
          字幕范围
          <select
            aria-label="字幕范围"
            value={cueId}
            onChange={(event) => setCueId(event.target.value)}
          >
            <option value="">在全部字幕查找</option>
            {cueId && !captions.some((cue) => cue.id === cueId) && (
              <option value={cueId}>绑定字幕已移除</option>
            )}
            {captions.map((cue) => (
              <option key={cue.id} value={cue.id}>
                {cue.start.toFixed(2)} 秒 · {cue.text.slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
        {anchor?.status && (
          <p className="text-xs text-[var(--muted)]" role="status">
            {statusText[anchor.status]} · {clip.start.toFixed(3)} 秒
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="button small" disabled={!canBind}>
            绑定并对齐
          </button>
          {anchor && (
            <button
              type="button"
              className="button subtle small"
              disabled={locked}
              onClick={() => onUpdate({ ...clip, wordAnchor: undefined })}
            >
              解除绑定
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

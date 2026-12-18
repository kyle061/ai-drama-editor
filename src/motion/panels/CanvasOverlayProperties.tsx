import { useLayoutEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import type { CanvasOverlayEdit } from "../canvasOverlayActions";
import { MIN_CLIP_DURATION_SEC, type CanvasOverlay } from "../schema";
import { canvasAnimationPhases } from "../../shared/canvasOverlayClock";
import type { WorkspaceMediaAsset } from "./MediaLibraryPanel";
import { CustomMotionCodeEditor, type CustomMotionDraft } from "./CustomMotionCodeEditor";

function layerColor(value: string, fallback: string) {
  if (/^#[a-f\d]{6}(?:[a-f\d]{2})?$/i.test(value)) return value.slice(0, 7);
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*[\d.]+)?\)$/i.exec(value);
  if (!rgb) return fallback;
  const hex = rgb.slice(1, 4).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0"));
  return "#" + hex.join("");
}

function recolorBackground(previous: string, color: string) {
  const hexAlpha = /^#[a-f\d]{6}([a-f\d]{2})$/i.exec(previous)?.[1];
  if (hexAlpha) return color + hexAlpha;
  const alpha = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/i.exec(previous)?.[1];
  if (!alpha) return color;
  const channels = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  return `rgba(${channels.join(", ")}, ${alpha})`;
}

function ClipNumberField({ label, value, min, max, step, onValue }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: string;
  onValue: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        key={value}
        defaultValue={value}
        min={min}
        max={max}
        step={step}
        onBlur={(event) => {
          const field = event.currentTarget;
          if (!field.checkValidity() || !Number.isFinite(field.valueAsNumber)) {
            field.value = String(value);
            return;
          }
          if (field.valueAsNumber !== value) onValue(field.valueAsNumber);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </label>
  );
}

function OverlayRangeFields({ overlay, onEdit }: {
  overlay: CanvasOverlay;
  onEdit: (overlay: CanvasOverlay, edit: CanvasOverlayEdit) => boolean;
}) {
  const [start, setStart] = useState(String(Number(overlay.start.toFixed(6))));
  const [end, setEnd] = useState(String(Number(overlay.end.toFixed(6))));
  const [error, setError] = useState("");
  const unchanged = start === String(Number(overlay.start.toFixed(6))) &&
    end === String(Number(overlay.end.toFixed(6)));
  return (
    <form
      className="property-grid"
      onSubmit={(event) => {
        event.preventDefault();
        // Pass through the exact untouched edge from older millisecond timelines.
        const from = start === String(Number(overlay.start.toFixed(6))) ? overlay.start : Number(start);
        const to = end === String(Number(overlay.end.toFixed(6))) ? overlay.end : Number(end);
        if (to - from < MIN_CLIP_DURATION_SEC - 0.000001) {
          setError("图层至少需要 0.25 秒。");
          return;
        }
        if (!onEdit(overlay, { type: "trim", start: from, end: to })) {
          setError("请选择相隔至少 0.25 秒的不同帧边界。");
        }
      }}
    >
      <label>入点（秒）
        <input type="number" required min="0" step="any" value={start}
          onChange={(event) => { setStart(event.target.value); setError(""); }} />
      </label>
      <label>出点（秒）
        <input type="number" required min="0" step="any" value={end}
          onChange={(event) => { setEnd(event.target.value); setError(""); }} />
      </label>
      {error && <p className="warning col-span-full" role="alert">{error}</p>}
      <button className="button small col-span-full" type="submit" disabled={unchanged}>应用时间范围</button>
    </form>
  );
}

export function CanvasOverlayProperties({
  overlay, images, locked, onUpdate, onEdit, onCodePreview, onCodeApply, onDirector, focusText, onFocusText,
}: {
  overlay: CanvasOverlay;
  images: readonly WorkspaceMediaAsset[];
  locked: boolean;
  onUpdate: (id: string, patch: Partial<CanvasOverlay>) => void;
  onEdit: (overlay: CanvasOverlay, edit: CanvasOverlayEdit) => boolean;
  onCodePreview: (id: string, draft?: CustomMotionDraft) => void;
  onCodeApply: (draft: CustomMotionDraft) => void;
  onDirector: (text: string) => void;
  focusText: boolean;
  onFocusText: () => void;
}) {
  const name = overlay.label || overlay.text || "画布图层";
  const availableImages = images.filter((asset) => asset.kind === "image" && !asset.missing);
  const imageSrc = availableImages.some((asset) => asset.src === overlay.imageSrc) ? overlay.imageSrc : "";
  const phases = canvasAnimationPhases(overlay);
  const textRef = useRef<HTMLInputElement>(null);
  const committedOnEnter = useRef(false);
  const commitText = (text: string) => {
    if (text !== overlay.text) onUpdate(overlay.id, { text });
  };
  useLayoutEffect(() => {
    const field = textRef.current;
    if (field) field.value = overlay.text;
  }, [overlay.text]);
  useLayoutEffect(() => {
    const field = textRef.current;
    if (!focusText || locked || !field) return;
    field.focus();
    field.select();
    onFocusText();
  }, [focusText, locked, onFocusText]);
  return (
    <section className="property-group" aria-label="画布图层属性">
      <h3>{name}</h3>
      {locked && <p className="muted text-xs">画布图层轨已锁定</p>}
      <fieldset disabled={locked} className="grid gap-3 border-0 m-0 p-0 min-w-0 text-xs">
        {overlay.type !== "customCode" && (
          <div role="group" aria-label="图层 AI 快捷指令" className="flex flex-wrap gap-1.5">
            {["动画更利落", "改写画面文字", "换一种风格"].map((text) => (
              <button key={text} type="button" className="button subtle small" onClick={() => onDirector(text)}>
                <Sparkles size={12} /> {text}
              </button>
            ))}
          </div>
        )}
        <OverlayRangeFields key={JSON.stringify([overlay.id, overlay.start, overlay.end])} overlay={overlay} onEdit={onEdit} />
        <div className="property-grid">
          <ClipNumberField label="水平位置（%）" value={overlay.x} min={0} max={100} step="any"
            onValue={(x) => onUpdate(overlay.id, { x })} />
          <ClipNumberField label="垂直位置（%）" value={overlay.y} min={0} max={100} step="any"
            onValue={(y) => onUpdate(overlay.id, { y })} />
          <ClipNumberField label="缩放" value={overlay.scale} min={0.3} max={3} step="any"
            onValue={(scale) => onUpdate(overlay.id, { scale })} />
          {overlay.type === "image" && (
            <ClipNumberField label="图片宽度（像素）" value={overlay.widthPx ?? 240} min={40} max={1200} step="any"
              onValue={(widthPx) => onUpdate(overlay.id, { widthPx })} />
          )}
          <label>文字颜色
            <input type="color" value={layerColor(overlay.color, "#ffffff")}
              onChange={(event) => onUpdate(overlay.id, { color: event.target.value })} />
          </label>
          <label>背景颜色
            <input type="color" value={layerColor(overlay.bgColor, "#0a84ff")}
              onChange={(event) => onUpdate(overlay.id, {
                bgColor: recolorBackground(overlay.bgColor, event.target.value),
              })} />
          </label>
        </div>
        {overlay.type === "image" && (
          <label className="motion-field">
            <span>图片素材</span>
            <select value={imageSrc} onChange={(event) => onUpdate(overlay.id, { imageSrc: event.target.value })}>
              <option value="" disabled>选择已导入的图片</option>
              {availableImages.map((asset) => <option value={asset.src} key={asset.id}>{asset.name}</option>)}
            </select>
          </label>
        )}
        <label className="motion-field">
          <span>{overlay.type === "image" ? "图片说明" : "图层文字"}</span>
          <input ref={textRef} defaultValue={overlay.text} maxLength={160}
            onBlur={(event) => { if (!committedOnEnter.current) commitText(event.currentTarget.value); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key !== "Enter" && event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              const field = event.currentTarget;
              if (event.key === "Escape") field.value = overlay.text;
              else commitText(field.value);
              committedOnEnter.current = true;
              field.blur();
              committedOnEnter.current = false;
            }} />
        </label>
        {(overlay.type !== "customCode" || !overlay.code?.trim()) && (
          <div className="property-grid">
            <label>入场动画
              <select value={phases.entrance} onChange={(event) => onUpdate(overlay.id, { animationPhases: {
                ...phases, entrance: event.target.value as typeof phases.entrance,
              } })}>
                <option value="none">无</option>
                <option value="pop">弹出</option>
                <option value="slide-up">向上滑入</option>
              </select>
            </label>
            <label>退场动画
              <select value={phases.exit} onChange={(event) => onUpdate(overlay.id, { animationPhases: {
                ...phases, exit: event.target.value as typeof phases.exit,
              } })}>
                <option value="none">无</option>
                <option value="fade">渐隐</option>
              </select>
            </label>
            <label>循环动画
              <select value={phases.loop} onChange={(event) => onUpdate(overlay.id, { animationPhases: {
                ...phases, loop: event.target.value as typeof phases.loop,
              } })}>
                <option value="none">无</option>
                <option value="breathe">呼吸</option>
              </select>
            </label>
          </div>
        )}
        {overlay.type === "customCode" && (
          <CustomMotionCodeEditor key={overlay.code ?? ""} id={overlay.id} value={overlay.code ?? ""}
            disabled={locked} onPreview={onCodePreview} onApply={onCodeApply} />
        )}
      </fieldset>
    </section>
  );
}

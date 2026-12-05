import { Plus, Sparkles, Type } from "lucide-react";
import type { CanvasOverlay } from "../schema";
import { MEDIA_LIBRARY_DRAG } from "./MediaLibraryPanel";

type OverlayKind = "text" | "sticker";
export type CanvasLibraryItem = Pick<CanvasOverlay, "id" | "text" | "y" | "bgColor"> & {
  type: OverlayKind;
  label: string;
};

export const CANVAS_LIBRARY: readonly CanvasLibraryItem[] = [
  { id: "free-text", type: "text", label: "自由文字图层", text: "标题文字", y: 24, bgColor: "rgba(10, 132, 255, 0.28)" },
  { id: "lower-text", type: "text", label: "底部小标题", text: "说明文字", y: 79, bgColor: "rgba(0, 0, 0, 0.58)" },
  { id: "highlight-sticker", type: "sticker", label: "贴纸角标", text: "✨ 重点标注", y: 16, bgColor: "rgba(255, 159, 10, 0.34)" },
  { id: "check-sticker", type: "sticker", label: "勾选贴纸", text: "✓", y: 16, bgColor: "rgba(48, 209, 88, 0.34)" },
];

export function CanvasLibraryPanel({ type, locked, onAdd }: {
  type: OverlayKind;
  locked: boolean;
  onAdd: (preset: CanvasLibraryItem) => void;
}) {
  return (
    <div className="motion-component-list" aria-label={type === "text" ? "文本素材" : "贴纸素材"}>
      {CANVAS_LIBRARY.filter((item) => item.type === type).map((item) => (
        <button type="button" key={item.id} className="motion-component-card" disabled={locked}
          aria-label={`添加${item.label}`} draggable={!locked} onClick={() => onAdd(item)}
          onDragStart={(event) => {
            event.dataTransfer.setData(MEDIA_LIBRARY_DRAG.overlay, item.id);
            event.dataTransfer.effectAllowed = "copy";
          }}>
          <span className="motion-component-icon" aria-hidden="true">
            {item.type === "text" ? <Type size={16} /> : <Sparkles size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <strong>{item.label}</strong>
            <span className="mt-1 w-fit rounded px-2 py-0.5 text-[var(--text)]"
              style={{ background: item.bgColor }}>{item.text}</span>
          </div>
          <Plus size={14} className="motion-add-glyph" />
        </button>
      ))}
    </div>
  );
}

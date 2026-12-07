import { useState } from "react";
import { Plus, Sparkles, Type } from "lucide-react";
import type { CanvasOverlay } from "../schema";
import { MEDIA_LIBRARY_DRAG } from "./MediaLibraryPanel";

type OverlayKind = "text" | "sticker";
const stickerCategories = ["庆祝", "箭头", "科技"] as const;
export type CanvasLibraryItem = Pick<CanvasOverlay, "id" | "text" | "y" | "bgColor"> & {
  type: OverlayKind;
  label: string;
  category?: typeof stickerCategories[number];
  keywords?: string;
};

export const CANVAS_LIBRARY: readonly CanvasLibraryItem[] = [
  { id: "free-text", type: "text", label: "自由文字图层", text: "标题文字", y: 24, bgColor: "rgba(10, 132, 255, 0.28)" },
  { id: "lower-text", type: "text", label: "底部小标题", text: "说明文字", y: 79, bgColor: "rgba(0, 0, 0, 0.58)" },
  { id: "highlight-sticker", type: "sticker", category: "科技", label: "贴纸角标", text: "✨ 重点标注", y: 16, bgColor: "rgba(255, 159, 10, 0.34)" },
  { id: "check-sticker", type: "sticker", category: "科技", label: "勾选贴纸", text: "✓", y: 16, bgColor: "rgba(48, 209, 88, 0.34)" },
  { id: "confetti-sticker", type: "sticker", category: "庆祝", label: "彩带", text: "🎉", y: 16, bgColor: "transparent" },
  { id: "heart-sticker", type: "sticker", category: "庆祝", label: "爱心", text: "❤️", y: 16, bgColor: "transparent" },
  { id: "thumb-sticker", type: "sticker", category: "庆祝", label: "点赞", text: "👍", y: 16, bgColor: "transparent" },
  { id: "arrow-right-sticker", type: "sticker", category: "箭头", label: "向右箭头", text: "➜", y: 16, bgColor: "rgba(10, 132, 255, 0.34)" },
  { id: "arrow-up-sticker", type: "sticker", category: "箭头", label: "向上箭头", text: "↑", y: 16, bgColor: "rgba(10, 132, 255, 0.34)" },
  { id: "scan-sticker", type: "sticker", category: "科技", label: "扫描准星", keywords: "定位 十字", text: "⌖", y: 16, bgColor: "rgba(100, 210, 255, 0.28)" },
];

export function CanvasLibraryPanel({ type, locked, onAdd }: {
  type: OverlayKind;
  locked: boolean;
  onAdd: (preset: CanvasLibraryItem) => void;
}) {
  const [category, setCategory] = useState<typeof stickerCategories[number] | "全部">("全部");
  const [search, setSearch] = useState("");
  const stickers = type === "sticker";
  const query = search.normalize("NFKC").trim().toLocaleLowerCase();
  const items = CANVAS_LIBRARY.filter((item) => item.type === type && (!stickers || (
    (category === "全部" || item.category === category) &&
    [item.label, item.text, item.category, item.keywords].join(" ").toLocaleLowerCase().includes(query)
  )));
  return (
    <div className="motion-component-list" aria-label={type === "text" ? "文本素材" : "贴纸素材"}>
      {stickers && (
        <div className="mb-2 grid gap-2">
          <input className="min-w-0 rounded-lg border border-[var(--line)] bg-[var(--studio-stage)] px-2 py-1.5 text-xs"
            aria-label="搜索贴纸" placeholder="搜索贴纸" type="search" value={search}
            onChange={(event) => setSearch(event.target.value)} />
          <div className="asset-filter-group" role="group" aria-label="贴纸分类">
            {(["全部", ...stickerCategories] as const).map((item) => (
              <button type="button" className="button subtle small" key={item} aria-pressed={category === item}
                onClick={() => setCategory(item)}>{item}</button>
            ))}
          </div>
        </div>
      )}
      {items.length === 0 && <p className="motion-empty-tip" role="status">没有匹配的贴纸。</p>}
      {items.map((item) => (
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

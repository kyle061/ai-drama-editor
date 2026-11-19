import { create } from "zustand";
type Update<T> = T | ((previous: T) => T);
export interface ProductionDraft {
  article: string;
  goal: string;
  mode: string;
  provider: string;
  seconds: number;
  voice: string;
  speed: number;
  templateKey: string;
}
export const emptyProductionDraft: ProductionDraft = {
  article: "",
  goal: "准确保留核心信息，开头清晰有吸引力，表达自然",
  mode: "copilot",
  provider: "",
  seconds: 60,
  voice: "",
  speed: 1,
  templateKey: "",
};
interface EditorState {
  conversationDrafts: Record<string, string>;
  setConversationDraft: (id: string, value: string) => void;
  productionDrafts: Record<string, ProductionDraft>;
  setProductionDraft: (id: string, patch: Partial<ProductionDraft>) => void;
  adoptProductionDraft: (id: string) => void;
  selected: string;
  playhead: number;
  playing: boolean;
  setSelected: (value: Update<string>) => void;
  setPlayhead: (value: Update<number>) => void;
  setPlaying: (value: Update<boolean>) => void;
}
const next = <T>(value: Update<T>, old: T): T =>
  typeof value === "function" ? (value as (old: T) => T)(old) : value;
export const useEditorState = create<EditorState>((set) => ({
  conversationDrafts: {},
  setConversationDraft: (id, value) =>
    set((s) => ({
      conversationDrafts: { ...s.conversationDrafts, [id]: value },
    })),
  productionDrafts: {},
  setProductionDraft: (id, patch) =>
    set((s) => ({
      productionDrafts: {
        ...s.productionDrafts,
        [id]: { ...(s.productionDrafts[id] || emptyProductionDraft), ...patch },
      },
    })),
  adoptProductionDraft: (id) =>
    set((s) =>
      s.productionDrafts[id] || !s.productionDrafts.unassigned
        ? s
        : {
            productionDrafts: {
              ...s.productionDrafts,
              [id]: { ...s.productionDrafts.unassigned },
            },
          },
    ),
  selected: "",
  playhead: 0,
  playing: false,
  setSelected: (value) => set((s) => ({ selected: next(value, s.selected) })),
  setPlayhead: (value) => set((s) => ({ playhead: next(value, s.playhead) })),
  setPlaying: (value) => set((s) => ({ playing: next(value, s.playing) })),
}));

import { create } from "zustand";
type Update<T> = T | ((previous: T) => T);
export interface ConversationOptions {
  frames: boolean | null;
  subtitles: boolean;
  seconds: number;
  language: string;
}
export const emptyConversationOptions: ConversationOptions = {
  frames: null,
  subtitles: false,
  seconds: 60,
  language: "",
};
export interface ProductionDraft {
  article: string;
  goal: string;
  mode: string;
  provider: string;
  seconds: number;
  voice: string;
  speed: number;
  templateKey: string;
  voiceProvider: string;
  asrProvider: string;
  productionLanguage: string;
  openingEffect: "none" | "tech-line" | "tech-flow";
  sourceNarration?: boolean;
  backgroundMusic?: boolean;
}
export const emptyProductionDraft: ProductionDraft = {
  article: "",
  goal: "准确保留核心信息，开头清晰有吸引力，表达自然",
  mode: "auto",
  provider: "",
  seconds: 60,
  voice: "",
  speed: 1,
  templateKey: "",
  voiceProvider: "",
  asrProvider: "",
  productionLanguage: "",
  openingEffect: "none",
};
interface EditorState {
  conversationDrafts: Record<string, string>;
  setConversationDraft: (id: string, value: string) => void;
  conversationOptions: Record<string, ConversationOptions>;
  setConversationOptions: (
    id: string,
    patch: Partial<ConversationOptions>,
  ) => void;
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
  conversationOptions: {},
  setConversationOptions: (id, patch) =>
    set((s) => ({
      conversationOptions: {
        ...s.conversationOptions,
        [id]: {
          ...(s.conversationOptions[id] || emptyConversationOptions),
          ...patch,
        },
      },
    })),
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

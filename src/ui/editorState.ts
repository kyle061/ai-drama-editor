import { create } from "zustand";
type Update<T> = T | ((previous: T) => T);
export const EDITOR_DRAFT_STORAGE_KEY = "clipforge-editor-drafts:v1";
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
type PersistedDrafts = Pick<
  EditorState,
  "conversationDrafts" | "productionDrafts"
>;

const getStorage = (): Storage | undefined => {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

function readPersistedDrafts(): PersistedDrafts {
  const storage = getStorage();
  if (!storage) return { conversationDrafts: {}, productionDrafts: {} };
  try {
    const value = JSON.parse(
      storage.getItem(EDITOR_DRAFT_STORAGE_KEY) || "{}",
    ) as Partial<PersistedDrafts>;
    const conversationDrafts =
      value.conversationDrafts && typeof value.conversationDrafts === "object"
        ? Object.fromEntries(
            Object.entries(value.conversationDrafts).filter(
              ([id, draft]) => typeof id === "string" && typeof draft === "string",
            ),
          )
        : {};
    const productionDrafts =
      value.productionDrafts && typeof value.productionDrafts === "object"
        ? Object.fromEntries(
            Object.entries(value.productionDrafts)
              .filter(
                ([id, draft]) =>
                  typeof id === "string" &&
                  !!draft &&
                  typeof draft === "object" &&
                  !Array.isArray(draft),
              )
              .map(([id, draft]) => [
                id,
                { ...emptyProductionDraft, ...(draft as Partial<ProductionDraft>) },
              ]),
          )
        : {};
    return { conversationDrafts, productionDrafts };
  } catch {
    return { conversationDrafts: {}, productionDrafts: {} };
  }
}

function writePersistedDrafts(value: PersistedDrafts) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(EDITOR_DRAFT_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Draft editing remains available when storage is disabled or full.
  }
}

export function loadEditorDrafts(): PersistedDrafts {
  return readPersistedDrafts();
}

export function persistEditorDrafts(value: PersistedDrafts) {
  writePersistedDrafts(value);
}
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
const persisted = readPersistedDrafts();

export const useEditorState = create<EditorState>((set) => ({
  conversationDrafts: persisted.conversationDrafts,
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
  productionDrafts: persisted.productionDrafts,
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

useEditorState.subscribe((state, previous) => {
  if (
    state.conversationDrafts !== previous.conversationDrafts ||
    state.productionDrafts !== previous.productionDrafts
  ) {
    writePersistedDrafts({
      conversationDrafts: state.conversationDrafts,
      productionDrafts: state.productionDrafts,
    });
  }
});

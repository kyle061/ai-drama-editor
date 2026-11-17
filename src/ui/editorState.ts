import { create } from "zustand";
type Update<T> = T | ((previous: T) => T);
interface EditorState {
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
  selected: "",
  playhead: 0,
  playing: false,
  setSelected: (value) => set((s) => ({ selected: next(value, s.selected) })),
  setPlayhead: (value) => set((s) => ({ playhead: next(value, s.playhead) })),
  setPlaying: (value) => set((s) => ({ playing: next(value, s.playing) })),
}));

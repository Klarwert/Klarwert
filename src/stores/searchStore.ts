import { create } from "zustand";

interface SearchState {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
}

/** Schnellsuche (Cmd+K oder Strg+K) */
export const useSearchStore = create<SearchState>((set) => ({
  isOpen: false,
  setOpen: (isOpen) => set({ isOpen }),
}));

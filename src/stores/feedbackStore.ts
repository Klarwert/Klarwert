import { create } from "zustand";
import type { ReportKind } from "@/lib/contribute";

export type FeedbackView = "menu" | ReportKind | "bank" | "merchants";

interface FeedbackState {
  view: FeedbackView | null;
  /** Vorbelegter Text, zum Beispiel eine Fehlermeldung */
  text: string;
  open: (view?: FeedbackView, text?: string) => void;
  close: () => void;
}

/** Ein gemeinsamer Dialog für alles, was man melden oder vorschlagen kann, von jeder Stelle aus. */
export const useFeedbackStore = create<FeedbackState>((set) => ({
  view: null,
  text: "",
  open: (view = "menu", text = "") => set({ view, text }),
  close: () => set({ view: null, text: "" }),
}));

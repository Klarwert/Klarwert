import { create } from "zustand";
import type { TanChallenge } from "@/lib/sync/providers/comdirect";

export type SyncPrompt =
  | { kind: "pin"; resolve: (pin: string | null) => void }
  | { kind: "tan"; challenge: TanChallenge; resolve: (tan: string | null) => void };

interface SyncState {
  /** Verbindungen, die gerade abgerufen werden */
  running: number[];
  /** „Jetzt aktualisieren“ läuft */
  updating: boolean;
  prompt: SyncPrompt | null;
  setUpdating: (updating: boolean) => void;
  setRunning: (id: number, running: boolean) => void;
  setPrompt: (prompt: SyncPrompt | null) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  running: [],
  updating: false,
  prompt: null,
  setUpdating: (updating) => set({ updating }),
  setRunning: (id, running) =>
    set((s) => ({ running: running ? [...s.running.filter((r) => r !== id), id] : s.running.filter((r) => r !== id) })),
  setPrompt: (prompt) => set({ prompt }),
}));

function ask(build: (resolve: (answer: string | null) => void) => SyncPrompt, signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const finish = (answer: string | null) => {
      if (useSyncStore.getState().prompt === prompt) useSyncStore.getState().setPrompt(null);
      resolve(answer);
    };
    const prompt = build(finish);
    signal?.addEventListener("abort", () => finish(null), { once: true });
    useSyncStore.getState().setPrompt(prompt);
  });
}

export const askForPin = () => ask((resolve) => ({ kind: "pin", resolve }));
export const askForTan = (challenge: TanChallenge, signal: AbortSignal) =>
  ask((resolve) => ({ kind: "tan", challenge, resolve }), signal);

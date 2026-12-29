import { create } from "zustand";
import type { SyncProviderId } from "@/db/types";
import type { FintsChoice } from "@/lib/sync/providers/fints";
import type { TanChallenge } from "@/lib/sync/types";

export type SyncPrompt =
  | { kind: "pin"; bank: string; resolve: (pin: string | null) => void }
  | { kind: "choice"; what: "method" | "medium"; choices: FintsChoice[]; resolve: (id: string | null) => void }
  | { kind: "tan"; challenge: TanChallenge; resolve: (tan: string | null) => void };

export interface ConnectTarget {
  provider: SyncProviderId;
  /** Enable Banking: gewünschte Bank, null = aus der Liste wählen */
  bankName: string | null;
  /** Gesetzt, wenn eine abgelaufene Verbindung erneuert wird */
  connectionId: number | null;
  /** FinTS: Kürzel der Bankengruppe wie in `guides.ts`, oder gleich die Bankleitzahl */
  fints?: { group?: string; code?: string };
}

interface SyncState {
  /** Verbindungen, die gerade neu angemeldet werden sollen, eine nach der anderen */
  renewals: ConnectTarget[];
  requestRenewals: (targets: ConnectTarget[]) => void;
  finishRenewal: () => void;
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
  renewals: [],
  requestRenewals: (renewals) => set({ renewals }),
  finishRenewal: () => set((s) => ({ renewals: s.renewals.slice(1) })),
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

export const askForPin = (bank: string) => ask((resolve) => ({ kind: "pin", bank, resolve }));
export const askForChoice = (what: "method" | "medium", choices: FintsChoice[]) => ask((resolve) => ({ kind: "choice", what, choices, resolve }));
export const askForTan = (challenge: TanChallenge, signal: AbortSignal) =>
  ask((resolve) => ({ kind: "tan", challenge, resolve }), signal);

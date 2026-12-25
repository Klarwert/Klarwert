import { create } from "zustand";
import type { TransactionScope } from "@/db/repositories/transactions";
import type { PeriodType } from "@/lib/periods";
import { usePeriodStore } from "@/stores/periodStore";

export type PageKey =
  | "uebersicht"
  | "vermoegen"
  | "depot"
  | "transaktionen"
  | "kategorien"
  | "vertraege"
  | "sammlungen"
  | "budgets"
  | "steuer"
  | "rechner"
  | "profil";

export type SettingsTab = "allgemein" | "haushalt" | "banken" | "sicherheit" | "daten";

/** Ausschnitt der Buchungen, den ein Klick in ein Diagramm oder auf einen Betrag öffnet. */
export interface TransactionsTarget {
  label: string;
  scope: TransactionScope;
  /** Ohne Angabe gelten alle Buchungen, egal aus welchem Jahr. */
  period?: { type: PeriodType; anchorIso: string };
}

interface NavigationState {
  currentPage: PageKey;
  target: TransactionsTarget | null;
  /** Seite, von der aus gesprungen wurde. Sie bleibt im Hintergrund stehen, damit der Rückweg genau dort endet. */
  origin: PageKey | null;
  settingsTab: SettingsTab;
  navigate: (page: PageKey) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  openSettings: (tab: SettingsTab) => void;
  openTransactions: (target: TransactionsTarget) => void;
  clearTarget: () => void;
  back: () => void;
}

export const useNavigationStore = create<NavigationState>((set) => ({
  currentPage: "uebersicht",
  target: null,
  origin: null,
  settingsTab: "allgemein",
  navigate: (page) => set({ currentPage: page, target: null, origin: null }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  openSettings: (settingsTab) => set({ currentPage: "profil", target: null, origin: null, settingsTab }),
  openTransactions: (target) => {
    if (target.period) {
      usePeriodStore.getState().setType("transaktionen", target.period.type);
      usePeriodStore.getState().setAnchorIso("transaktionen", target.period.anchorIso);
    }
    set((s) => ({ currentPage: "transaktionen", target, origin: s.currentPage === "transaktionen" ? s.origin : s.currentPage }));
  },
  clearTarget: () => set({ target: null }),
  back: () => set((s) => (s.origin ? { currentPage: s.origin, target: null, origin: null } : s)),
}));

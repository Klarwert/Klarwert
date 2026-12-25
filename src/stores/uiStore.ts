import { create } from "zustand";
import type { AccountType, AssetKind } from "@/db/types";

export interface AssetCreatePrefill {
  /** Art schon gewählt (Konto oder Sachwert): das Modal fragt nicht noch einmal danach. */
  kind?: AssetKind;
  accountType?: AccountType;
  name?: string;
  iban?: string;
  ibanLocked?: boolean;
}

interface UiState {
  /** Die Vermögen-Seite öffnet daraufhin einmalig das Modal zum Anlegen von Hand. */
  pendingOpenCreateAsset: boolean;
  /** Vorbefüllung für den nächsten CreateAssetModal-Öffnungsvorgang (z. B. Auto-Konto-Vorschlag). */
  pendingAssetPrefill: AssetCreatePrefill | null;
  /** Die Auswahl „Konto hinzufügen“, auf Wunsch gleich mit der Anleitung eines Anbieters */
  addAccount: { open: boolean; providerId: string | null };
  openAddAccount: (providerId?: string) => void;
  closeAddAccount: () => void;
  requestOpenCreateAsset: (prefill?: AssetCreatePrefill) => void;
  consumeOpenCreateAssetRequest: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  pendingOpenCreateAsset: false,
  pendingAssetPrefill: null,
  addAccount: { open: false, providerId: null },
  openAddAccount: (providerId) => set({ addAccount: { open: true, providerId: providerId ?? null } }),
  closeAddAccount: () => set({ addAccount: { open: false, providerId: null } }),
  requestOpenCreateAsset: (prefill) => set({ pendingOpenCreateAsset: true, pendingAssetPrefill: prefill ?? null }),
  consumeOpenCreateAssetRequest: () => set({ pendingOpenCreateAsset: false, pendingAssetPrefill: null }),
}));

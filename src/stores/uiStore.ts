import { create } from "zustand";
import type { AccountType, AssetKind } from "@/db/types";

export interface AssetCreatePrefill {
  /** Art schon gewählt (Konto oder Sachwert): das Modal fragt nicht noch einmal danach. */
  kind?: AssetKind;
  accountType?: AccountType;
  name?: string;
  /** Anbieter, aus dem mit der Kontoart der Namensvorschlag entsteht */
  provider?: string;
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
  /** Kontonummern auf den eigenen Namen, die noch zu keinem Konto gehören */
  ownAccountsOpen: boolean;
  setOwnAccountsOpen: (open: boolean) => void;
  /** Dieser Vertrag öffnet sich, sobald die Vertragsseite steht. */
  contractId: number | null;
  setContractId: (id: number | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  pendingOpenCreateAsset: false,
  pendingAssetPrefill: null,
  addAccount: { open: false, providerId: null },
  openAddAccount: (providerId) => set({ addAccount: { open: true, providerId: providerId ?? null } }),
  closeAddAccount: () => set({ addAccount: { open: false, providerId: null } }),
  requestOpenCreateAsset: (prefill) => set({ pendingOpenCreateAsset: true, pendingAssetPrefill: prefill ?? null }),
  consumeOpenCreateAssetRequest: () => set({ pendingOpenCreateAsset: false, pendingAssetPrefill: null }),
  ownAccountsOpen: false,
  setOwnAccountsOpen: (ownAccountsOpen) => set({ ownAccountsOpen }),
  contractId: null,
  setContractId: (contractId) => set({ contractId }),
}));

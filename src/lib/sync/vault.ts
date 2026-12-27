import { invoke } from "@tauri-apps/api/core";

/**
 * Zugangsdaten zu Banken und Kursanbietern. Sie liegen verschlüsselt beim nativen Teil (src-tauri/src/vault.rs),
 * nie in der Datenbank, in Sicherungen oder in Protokollen.
 *
 * Von hier aus lassen sie sich hinterlegen und löschen, aber nicht mehr auslesen. Benutzt werden sie nur im
 * nativen Teil, eine Anfrage nennt dafür bloß den Anbieter (`auth` in native.ts).
 */

export interface EnableBankingAccess {
  appId: string;
  privateKeyPem: string;
  redirectUrl: string;
}

export interface ComdirectAccess {
  clientId: string;
  clientSecret: string;
  username: string;
}

/** Was hinterlegt ist, ohne Schlüssel und Kennwörter */
export interface VaultOverview {
  enableBanking: { appId: string; redirectUrl: string } | null;
  /** Letzte Stellen der Zugangsnummer, zum Wiedererkennen */
  comdirect: { usernameEnd: string } | null;
  /** Enable Banking: Kennung der Freigabe je Verbindung, ohne den Schlüssel nutzlos */
  sessions: Record<string, string>;
  alpaca: boolean;
  /** Die Datei ist da, lässt sich aber nicht lesen. Der native Teil hebt sie auf, bevor er eine neue anlegt. */
  unreadable: boolean;
}

export const getVaultOverview = (): Promise<VaultOverview> => invoke<VaultOverview>("vault_overview");

export const saveEnableBanking = (access: EnableBankingAccess): Promise<void> => invoke("vault_set_enable_banking", { access });

/** `null` entfernt den Zugang. */
export const saveComdirect = (access: ComdirectAccess | null): Promise<void> => invoke("vault_set_comdirect", { access });

export const setSession = (connectionId: number, session: string | null): Promise<void> =>
  invoke("vault_set_session", { connection: String(connectionId), session });

/** Leere Werte entfernen den Zugang. */
export const saveAlpaca = (key: string, secret: string): Promise<void> => invoke("set_api_credential", { key, secret });

/** Löscht alle Bankzugänge. Der Zugang zum Kursanbieter bleibt. */
export const deleteVault = (): Promise<void> => invoke("vault_delete");

/** Für das vollständige Zurücksetzen */
export async function deleteAllSecrets(): Promise<void> {
  await deleteVault();
  if ((await getVaultOverview()).alpaca) await saveAlpaca("", "");
}

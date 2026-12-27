import { invoke } from "@tauri-apps/api/core";
import { withoutWrites, writesDone } from "@/db/client";

/** Verschlüsselung, Sperre und Entfernen. Die Arbeit macht der native Teil (`src-tauri/src/protection.rs`). */

export interface ProtectionStatus {
  /**
   * locked: Passwort nötig. needs_code: kein Schlüssel auf diesem Gerät. no_keychain: Schlüsselbund gesperrt.
   * unreadable: Datenbank beschädigt oder von einem anderen Gerät.
   */
  state: "ready" | "locked" | "needs_code" | "no_keychain" | "unreadable";
  /** Wo der Schlüssel liegt */
  place: "keychain" | "password" | "file";
  detail: string | null;
  /** Kennung des Schlüssels. Sie verrät ihn nicht, zeigt aber, ob es noch derselbe ist. */
  key_id: string | null;
}

export const getProtectionStatus = () => invoke<ProtectionStatus>("protection_status");

// Umlaute lassen sich auf zwei Arten tippen. Vereinheitlicht passt das Passwort auf jedem Gerät.
const normalized = (password: string) => password.normalize("NFC");

export const unlock = (secret: { password: string } | { code: string }) =>
  invoke<"ready" | "wrong" | "unreadable">("protection_unlock", "password" in secret ? { password: normalized(secret.password) } : secret);

/** `false`: Das bisherige Passwort stimmt nicht. Ohne `next` entfällt die Sperre. */
export const setAppPassword = (current: string | null, next: string | null) =>
  invoke<boolean>("protection_set_password", { current: current && normalized(current), next: next && normalized(next) });

/** `null` bei falschem Passwort */
export const getRecoveryCode = (password: string | null) => invoke<string | null>("protection_code", { password: password && normalized(password) });

const RENEWED = "thesarium.codeRenewed";

/**
 * Verschlüsselt alles mit einem neuen Schlüssel und lädt neu, danach zeigt Thesarium den neuen Code. `false`: Das Passwort
 * stimmt nicht. Nach einem Fehler ist die Datenbank geschlossen, dann hilft nur neu laden.
 */
export async function renewRecoveryCode(password: string | null): Promise<boolean> {
  const left = await withoutWrites(() => invoke<number | null>("protection_renew_code", { password: password && normalized(password) }));
  if (left === null) return false;
  sessionStorage.setItem(RENEWED, String(left));
  window.location.reload();
  return true;
}

/** Wurde der Code gerade erneuert? Dann die Zahl der Sicherungen, die weiter nur mit dem alten aufgehen, sonst `null`. */
export function renewedCode(): number | null {
  const left = sessionStorage.getItem(RENEWED);
  return left === null ? null : Number(left);
}

export const forgetRenewedCode = () => sessionStorage.removeItem(RENEWED);

/** Sicherungen aus der Zeit vor 0.2 verschlüsseln. Erst wenn der Code sicher abgelegt ist, bis dahin sind sie der Rückweg. */
export const encryptOldBackups = () => invoke("protection_encrypt_old_backups");

const CODE = /[0-9A-Z]{4}(?:-[0-9A-Z]{4}){6}/i;

/** Findet den Code in einem gespeicherten Notfallblatt. */
export const findRecoveryCode = (text: string): string | null => CODE.exec(text)?.[0].toUpperCase() ?? null;

/** Sperrt und lädt neu, damit auch im Speicher nichts zurückbleibt. Laufendes Speichern wird vorher fertig. */
export async function lockApp(): Promise<void> {
  await writesDone();
  await invoke("protection_lock");
  window.location.reload();
}

export async function startOver(): Promise<void> {
  await invoke("protection_start_over");
  window.location.reload();
}

export interface Remains {
  path: string;
  size: number;
  /** Sicherungen und Exporte, die sich auf Wunsch behalten lassen */
  in_documents: boolean;
}

/** Was beim restlosen Entfernen gelöscht würde. */
export const previewRemoval = () => invoke<Remains[]>("removal_preview");

/** Löscht alles und beendet Thesarium. */
export const removeThesarium = (keepDocuments: boolean) => invoke("remove_thesarium", { keepDocuments });

/** Zeigt die App im Finder oder startet die Deinstallation. Die Daten bleiben. */
export const showThesariumProgram = () => invoke("show_thesarium_program");

import { invoke } from "@tauri-apps/api/core";
import { withoutWrites } from "@/db/client";
import { getSetting } from "@/db/repositories/settings";
import { timestampToIsoDate } from "@/lib/dates";

/**
 * Automatische Sicherungen: verschlüsselte Kopien der Datenbank. Angelegt, aufgeräumt und
 * zurückgeholt werden sie im nativen Teil (`src-tauri/src/backups.rs`). Backups zum Mitnehmen als
 * JSON-Datei stehen in `src/db/repositories/backup.ts`.
 */

export interface AutoBackup {
  path: string;
  name: string;
  size: number;
}

export interface BackupFolders {
  /** Hier liegen die Sicherungen immer. */
  standard: string | null;
  /** Ordner nach Wahl für eine zweite Kopie, z. B. in einer Cloud oder auf einem USB-Stick */
  chosen: string | null;
  /** `false`, wenn der gewählte Ordner gerade fehlt */
  available: boolean;
}

export interface CreatedBackup {
  path: string;
  /** Der native Teil hat die fertige Datei noch einmal ganz gelesen. `false`: Die Datenbank selbst ist beschädigt. */
  verified: boolean;
  /** Ob die zweite Kopie im gewählten Ordner angekommen und lesbar ist. `null` ohne einen solchen Ordner. */
  copied: boolean | null;
}

export const createAutoBackup = () => withoutWrites(() => invoke<CreatedBackup>("create_backup"));

/** Neueste zuerst */
export const listAutoBackups = () => invoke<AutoBackup[]>("list_backups");

export const deleteAutoBackups = () => invoke("delete_backups");

/** Eine Sicherung aus einem beliebigen Ordner, gewählt im Dialog des Systems. `null`: abgebrochen. */
export const pickBackup = () => invoke<AutoBackup | null>("pick_backup");

/**
 * Ersetzt alle Daten durch die Sicherung und legt vorher den jetzigen Stand ab. Danach neu laden.
 * `other_key`: Die Sicherung stammt von einem anderen Gerät und braucht dessen Wiederherstellungscode.
 * `keepCode`: Auf einem neuen Gerät gilt dieser Code danach weiter.
 */
export const restoreAutoBackup = (path: string, code: string | null, keepCode: boolean) =>
  withoutWrites(() => invoke<"restored" | "other_key">("restore_backup", { path, code, keepCode }));

export const getBackupFolders = () => invoke<BackupFolders>("backup_folders");

/** Öffnet den Ordnerdialog des Systems. `false`: abgebrochen. */
export const chooseBackupFolder = () => invoke<boolean>("choose_backup_folder");

export const forgetBackupFolder = () => invoke("forget_backup_folder");

const NAME = /^thesarium-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/;

function createdAt(name: string): Date | null {
  const match = NAME.exec(name);
  return match && new Date(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`);
}

/** Tag und Uhrzeit aus dem Dateinamen, in der eigenen Zeitzone */
export function backupTime(name: string): { date: string; time: string } | null {
  const at = createdAt(name);
  return at && { date: timestampToIsoDate(at.toISOString()), time: at.toTimeString().slice(0, 5) };
}

const DAY_MS = 86_400_000;
const INTERVAL_DAYS = { daily: 1, weekly: 7 };

/** Ist es wieder Zeit für eine Sicherung? Jede zählt, auch die vor einem Update. */
export function isBackupDue(newest: string | undefined, interval: "daily" | "weekly" | "off", now: Date): boolean {
  if (interval === "off") return false;
  const last = newest && createdAt(newest);
  return !last || now.getTime() - last.getTime() >= INTERVAL_DAYS[interval] * DAY_MS;
}

/** `null`: Es war noch keine fällig. */
export async function createBackupIfDue(now = new Date()): Promise<CreatedBackup | null> {
  const interval = await getSetting("auto_backup");
  if (interval === "off") return null;
  const [newest] = await listAutoBackups();
  if (!isBackupDue(newest?.name, interval, now)) return null;
  return createAutoBackup();
}

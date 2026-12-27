import { invoke } from "@tauri-apps/api/core";
import { listBankConnections } from "@/db/repositories/bankConnections";
import { getSetting } from "@/db/repositories/settings";
import type { ProtectionStatus } from "@/lib/protection";
import { getQuoteSettings, saveQuoteSettings } from "@/lib/quotes";
import { disconnect } from "@/lib/sync/connect";
import { deleteAllSecrets } from "@/lib/sync/vault";
import { setUpdateSearch } from "@/lib/updater";

interface CheckedBackup {
  name: string;
  /** `null`: nicht rechtzeitig lesbar, zum Beispiel weil die Cloud die Datei erst holen muss */
  readable: boolean | null;
}

/** Ergebnis einer Prüfung, die der native Teil gerade eben gemacht hat (`src-tauri/src/security.rs`). */
export interface SecurityReport {
  encrypted: boolean;
  intact: boolean;
  backup: CheckedBackup | null;
  /** Zweite Kopie im Ordner nach Wahl */
  copy: CheckedBackup | null;
  /** Pfad des Programms von Scalable */
  scalable: string | null;
}

export const checkSecurity = () => invoke<SecurityReport>("security_check");

export type Finding =
  | "encrypted" | "notEncrypted" | "damaged" | "keyInFile"
  | "backupGood" | "backupBad" | "backupUnknown" | "backupMissing" | "copyBad" | "copyUnknown";

const GOOD: ReadonlySet<Finding> = new Set<Finding>(["encrypted", "backupGood"]);

/** Was die Prüfung ergeben hat, das Wichtigste zuerst. Alles in Ordnung ist es nur, wenn jeder Punkt geprüft und gut ist. */
export function readReport(report: SecurityReport, place: ProtectionStatus["place"]): { findings: Finding[]; good: boolean } {
  const { backup, copy } = report;
  const findings: Finding[] = [report.encrypted ? "encrypted" : "notEncrypted"];
  if (!report.intact) findings.push("damaged");
  if (place === "file") findings.push("keyInFile");
  findings.push(!backup ? "backupMissing" : backup.readable === null ? "backupUnknown" : backup.readable ? "backupGood" : "backupBad");
  if (copy && !copy.readable) findings.push(copy.readable === null ? "copyUnknown" : "copyBad");
  return { findings, good: findings.every((f) => GOOD.has(f)) };
}

/** Wohin Thesarium zurzeit von selbst Verbindungen aufbaut, ohne die Banken */
export async function getServices(): Promise<{ quotes: "yahoo" | "alpaca" | null; updates: boolean }> {
  const quotes = await getQuoteSettings();
  return {
    quotes: quotes.enabled && quotes.providerId !== "manual" ? quotes.providerId : null,
    updates: (await getSetting("check_updates_on_startup")) === "1",
  };
}

/**
 * Trennt alle Banken, löscht jeden Zugang und schaltet Kurse und Update-Suche ab. Konten und Buchungen bleiben.
 * Liefert die Banken, deren Freigabe sich nicht beenden ließ.
 */
export async function disconnectEverything(): Promise<string[]> {
  // Zuerst abschalten, was von selbst läuft. Dann bleibt es auch aus, wenn danach etwas schiefgeht.
  await saveQuoteSettings({ ...(await getQuoteSettings()), enabled: false });
  await setUpdateSearch(false);
  const stillGranted: string[] = [];
  for (const connection of await listBankConnections()) {
    if (!(await disconnect(connection.id))) stillGranted.push(connection.name);
  }
  await deleteAllSecrets();
  return stillGranted;
}

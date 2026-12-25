import { documentDir, downloadDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, readFile, stat } from "@tauri-apps/plugin-fs";
import { getKnownImportFiles, importFileKey, type ImportFileKey, type ImportFileResult, type ImportFolder } from "@/db/repositories/importFiles";
import { getSetting } from "@/db/repositories/settings";
import { importAndRecord } from "@/lib/import/autoImport";

/**
 * Schaut in einem Ordner nach neuen Kontoauszügen. Klarwert liest dort nur, die Dateien bleiben
 * unverändert liegen. Beim Ordner „Downloads“ erlaubt die App sich selbst nur CSV- und Excel-Dateien
 * (siehe src-tauri/capabilities/default.json).
 */

export type WatchedFolder = Exclude<ImportFolder, "manual">;

const IMPORTABLE = /\.(csv|xlsx)$/i;
const DAY_MS = 86_400_000;
/** Ältere Downloads sind meist längst eingelesen oder gehören nicht hierher. */
const MAX_AGE_DAYS = 90;
/** Eine gerade erst geänderte Datei schreibt der Browser vielleicht noch. */
const SETTLE_MS = 3_000;

export interface FoundFile extends ImportFileKey {
  folder: WatchedFolder;
  path: string;
}

export interface ScanResult {
  imported: (ImportFileResult & { name: string })[];
  waiting: number;
}

export async function getImportFolderPath(folder: WatchedFolder): Promise<string> {
  return folder === "downloads" ? downloadDir() : join(await documentDir(), "Klarwert", "Import");
}

export async function ensureImportFolder(): Promise<string> {
  const dir = await getImportFolderPath("klarwert");
  if (!(await exists(dir))) await mkdir(dir, { recursive: true });
  return dir;
}

export async function getWatchedFolder(): Promise<WatchedFolder | null> {
  const value = await getSetting("import_watch");
  return value === "off" ? null : value;
}

async function listFiles(folder: WatchedFolder): Promise<FoundFile[]> {
  const dir = await getImportFolderPath(folder);
  const files: FoundFile[] = [];
  for (const entry of await readDir(dir)) {
    // Im eigenen Ordner lohnt sich bei PDFs eine Erklärung, unter Downloads liegen sie aus anderen Gründen.
    if (!entry.isFile || entry.name.startsWith(".")) continue;
    if (!IMPORTABLE.test(entry.name) && !(folder === "klarwert" && /\.pdf$/i.test(entry.name))) continue;
    const path = await join(dir, entry.name);
    try {
      const info = await stat(path);
      files.push({ folder, name: entry.name, path, size: info.size, modifiedMs: info.mtime?.getTime() ?? 0 });
    } catch (e) {
      console.warn("[Importordner] Datei übersprungen", e);
    }
  }
  return files;
}

export async function openFoundFile(file: Pick<FoundFile, "path" | "name" | "modifiedMs">): Promise<File> {
  return new File([await readFile(file.path)], file.name, { lastModified: file.modifiedMs });
}

/** Öffnet eine Datei aus dem Verlauf noch einmal, etwa um ihr Konto zu wählen. */
export async function reopenImportFile(key: ImportFileKey): Promise<File> {
  if (key.folder === "manual") throw new Error("Von Hand gewählte Dateien lassen sich nicht erneut öffnen.");
  return openFoundFile({ ...key, path: await join(await getImportFolderPath(key.folder), key.name) });
}

let running: Promise<ScanResult> | null = null;

/** Liest alle neuen Dateien ein. Läuft schon eine Suche, gilt deren Ergebnis. */
export function scanImportFolder(now = Date.now()): Promise<ScanResult> {
  running ??= scan(now).finally(() => (running = null));
  return running;
}

async function scan(now: number): Promise<ScanResult> {
  const result: ScanResult = { imported: [], waiting: 0 };
  const folder = await getWatchedFolder();
  if (!folder) return result;
  const known = await getKnownImportFiles();
  const files = (await listFiles(folder))
    .filter((f) => !known.has(importFileKey(f)) && now - f.modifiedMs > SETTLE_MS)
    .filter((f) => folder === "klarwert" || now - f.modifiedMs < MAX_AGE_DAYS * DAY_MS)
    // Ältere zuerst, damit der Kontostand am Ende aus dem neuesten Auszug stammt.
    .sort((a, b) => a.modifiedMs - b.modifiedMs);

  for (const file of files) {
    const outcome = await importAndRecord(await openFoundFile(file), file);
    if (outcome.status === "imported") result.imported.push({ ...outcome, name: file.name });
    if (outcome.status === "waiting") result.waiting += 1;
  }
  return result;
}

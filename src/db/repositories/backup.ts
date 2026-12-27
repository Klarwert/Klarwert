import type Database from "@tauri-apps/plugin-sql";
import { join } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { mkdir, writeTextFile } from "@tauri-apps/plugin-fs";
import { z } from "zod";
import { getDb, runInTransaction } from "@/db/client";
import { seedTemplateCategories } from "@/db/repositories/categories";
import { withoutFormula } from "@/lib/csv";
import { ValidationError } from "@/lib/errors";

/**
 * Backups zum Mitnehmen: alle Daten als JSON- oder CSV-Dateien. Die automatischen Sicherungen stehen in
 * `src/lib/backups.ts`.
 *
 * Die Reihenfolge der Tabellen spielt keine Rolle: Export und Import laufen mit
 * `defer_foreign_keys`, Verweise werden erst am Ende geprüft. Die Liste muss aber vollständig sein,
 * sonst fehlen Daten im Backup (ein Test vergleicht sie mit der Datenbank). `_migrations` und `meta` gehören zur Installation, nicht zu den
 * Daten, und bleiben deshalb außen vor.
 */
export const BACKUP_TABLES = [
  "persons",
  "sparzwecke",
  "import_profiles",
  "tags",
  "custom_fields",
  "categories",
  "category_aliases",
  "merchants",
  "merchant_aliases",
  "merchant_suppressions",
  "assets",
  "asset_owners",
  "value_history",
  "import_profile_account_map",
  "imports",
  "file_history",
  "contracts",
  "recurring_payments",
  "rules",
  "rule_condition_groups",
  "rule_conditions",
  "transactions",
  "payment_details",
  "transaction_splits",
  "transaction_tags",
  "transaction_custom_values",
  "categorization_log",
  "collections",
  "collection_transactions",
  "dismissed_transfer_patterns",
  "dismissed_transfer_names",
  "dismissed_own_ibans",
  "person_aliases",
  "budgets",
  "budget_periods",
  "steuer_themen",
  "steuer_thema_categories",
  "steuer_thema_keywords",
  "depot_positions",
  "depot_prices",
  "depot_transactions",
  "securities",
  "security_dividends",
  "security_exposure",
  "stock_splits",
  "portfolio_targets",
  "savings_plans",
  "watchlist",
  "bank_connections",
  "bank_connection_accounts",
  "notifications",
  "history_log",
  "operations",
  "exports",
  "calculator_scenarios",
  "widgets",
  "settings",
];

/** Ohne diese Tabellen ist eine Datei kein Thesarium-Backup. */
const REQUIRED_TABLES = ["settings", "persons", "assets", "categories", "transactions"];

const BackupSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  /** Stand der Datenbank beim Export, seit Version 2. */
  schema_version: z.number().int().optional(),
  exported_at: z.string(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])))),
});

export type BackupData = z.infer<typeof BackupSchema>;

async function getSchemaVersion(db: Database): Promise<number> {
  const rows = await db.select<{ v: number | null }[]>("select max(version) as v from _migrations");
  return rows[0]?.v ?? 0;
}

export async function exportBackupJson(): Promise<string> {
  const db = await getDb();
  const tables: BackupData["tables"] = {};
  // Ein Lesefehler bricht den Export ab. Ein Backup mit stillen Lücken wäre schlimmer als keines.
  for (const table of BACKUP_TABLES) tables[table] = await db.select(`select * from ${table}`);
  const backup: BackupData = {
    version: 2,
    schema_version: await getSchemaVersion(db),
    exported_at: new Date().toISOString(),
    tables,
  };
  return JSON.stringify(backup, null, 2);
}

/** Prüft eine Backup-Datei, ohne etwas zu ändern. */
export async function readBackup(json: string): Promise<BackupData> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    throw new ValidationError("Die Datei ist kein gültiges Thesarium-Backup.", String(e));
  }
  const parsed = BackupSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError("Die Datei ist kein gültiges Thesarium-Backup.", parsed.error.message);

  const missing = REQUIRED_TABLES.filter((t) => !Array.isArray(parsed.data.tables[t]));
  if (missing.length > 0) throw new ValidationError(`Das Backup ist unvollständig. Es fehlen: ${missing.join(", ")}`);

  const current = await getSchemaVersion(await getDb());
  if ((parsed.data.schema_version ?? 0) > current) {
    throw new ValidationError("Das Backup stammt aus einer neueren Version von Thesarium. Bitte aktualisiere zuerst die App.");
  }
  return { ...parsed.data, tables: renewTables(parsed.data.tables) };
}

/** Bis Stand 48 hieß der Verlauf der Dateien anders, und der eigene Ordner trug den früheren Namen der App. */
function renewTables(tables: BackupData["tables"]): BackupData["tables"] {
  const { import_files: files, ...rest } = tables;
  const own = (value: unknown, known: string[]) => (known.includes(String(value)) ? value : "own") as string;
  return {
    ...rest,
    ...(files && { file_history: files.map((row) => ({ ...row, folder: own(row.folder, ["downloads", "manual"]) })) }),
    settings: rest.settings.map((row) => (row.key === "import_watch" ? { ...row, value: own(row.value, ["off", "downloads"]) } : row)),
  };
}

/** Ersetzt alle Daten durch das Backup. Schlägt etwas fehl, bleibt alles wie vorher. */
export async function importBackupJson(json: string): Promise<void> {
  const data = await readBackup(json);
  await runInTransaction(async (db) => {
    await db.execute("pragma defer_foreign_keys = on");
    for (const table of BACKUP_TABLES) await db.execute(`delete from ${table}`);
    for (const table of BACKUP_TABLES) await insertRows(db, table, data.tables[table] ?? []);

    const violations = await db.select<{ table: string }[]>("pragma foreign_key_check");
    if (violations.length > 0) {
      throw new ValidationError(
        "Das Backup ist unvollständig oder beschädigt. Es wurde nichts verändert.",
        `${violations.length} Fremdschlüssel-Verletzung(en), u. a. in "${violations[0].table}"`,
      );
    }
  });
  await seedTemplateCategories();
}

/**
 * Spaltennamen lassen sich nicht als Parameter übergeben. Deshalb zählen nur die Spalten, die es in
 * der Datenbank wirklich gibt, nie die Namen aus der Datei.
 */
async function insertRows(db: Database, table: string, rows: BackupData["tables"][string]): Promise<void> {
  if (rows.length === 0) return;
  const info = await db.select<{ name: string }[]>(`pragma table_info(${table})`);
  // Alte Backups kennen neuere Spalten nicht, dort soll der Standardwert der Datenbank gelten.
  const columns = info.map((c) => c.name).filter((name) => name in rows[0]);
  if (columns.length === 0) return;

  const perStatement = Math.max(1, Math.floor(900 / columns.length));
  for (let i = 0; i < rows.length; i += perStatement) {
    const chunk = rows.slice(i, i + perStatement);
    const values = chunk
      .map((_, r) => `(${columns.map((_c, c) => `$${r * columns.length + c + 1}`).join(", ")})`)
      .join(", ");
    await db.execute(
      `insert into ${table} (${columns.join(", ")}) values ${values}`,
      chunk.flatMap((row) => columns.map((c) => row[c] ?? null)),
    );
  }
}

// --- Dateien ------------------------------------------------------------------------

const timestamp = () => new Date().toISOString().replace(/[:.]/g, "-");

type Row = Record<string, string | number | null>;

function toCsv(rows: Row[]): string {
  const headers = Object.keys(rows[0]);
  const cell = (value: string | number | null) => {
    const text = value === null ? "" : typeof value === "string" ? withoutFormula(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers.join(","), ...rows.map((row) => headers.map((h) => cell(row[h])).join(","))].join("\n");
}

/**
 * Schreibt jede Tabelle als CSV-Datei in einen neuen Ordner und liefert ihn. `null`: abgebrochen.
 *
 * Den Ort wählt der Nutzer: Die Dateien sind lesbar, und „Dokumente“ gleichen viele Systeme mit einer Cloud ab.
 */
export async function exportCsvBackup(): Promise<string | null> {
  // `recursive`, sonst dürfte Thesarium im neuen Unterordner nichts anlegen.
  const chosen = await open({ directory: true, recursive: true });
  if (!chosen) return null;
  const db = await getDb();
  const dir = await join(chosen, `Thesarium-Tabellen-${timestamp()}`);
  await mkdir(dir, { recursive: true });
  for (const table of BACKUP_TABLES) {
    const rows = await db.select<Row[]>(`select * from ${table}`);
    if (rows.length > 0) await writeTextFile(await join(dir, `${table}.csv`), toCsv(rows));
  }
  return dir;
}

export async function deleteAllData(): Promise<void> {
  const db = await getDb();
  // Gelöschte Inhalte in der Datei überschreiben, statt sie nur als frei zu markieren.
  await db.execute("pragma secure_delete = on");
  await runInTransaction(async (tx) => {
    await tx.execute("pragma defer_foreign_keys = on");
    for (const table of BACKUP_TABLES) await tx.execute(`delete from ${table}`);
    await tx.execute("insert or replace into settings (key, value) values ('onboarding_done', '0')");
  });
  await db.select("pragma wal_checkpoint(truncate)");
  await seedTemplateCategories();
}

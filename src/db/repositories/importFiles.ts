import { getDb } from "@/db/client";

export type ImportFolder = "klarwert" | "downloads" | "manual";
export type ImportFileStatus = "imported" | "waiting" | "failed" | "ignored";
export type ImportFileKind = "account" | "depot";
/**
 * account: Konto unklar, columns: Aufbau unklar, changed: bekannte Buchungen haben andere Beträge,
 * paypal: keine eigenen Buchungen, sondern die Händler zu Buchungen der Bank (`rowsKnown`)
 */
export type ImportFileReason = "paypal" | "account" | "columns" | "changed" | "pdf" | "size" | "empty" | "error";

export interface ImportFileKey {
  folder: ImportFolder;
  name: string;
  size: number;
  modifiedMs: number;
}

export interface ImportFileResult {
  status: ImportFileStatus;
  reason: ImportFileReason | null;
  kind: ImportFileKind | null;
  signature: string | null;
  assetId: number | null;
  cashAssetId: number | null;
  rowsNew: number;
  rowsKnown: number;
}

export interface ImportFileRow {
  id: number;
  folder: ImportFolder;
  name: string;
  size: number;
  modified_ms: number;
  status: ImportFileStatus;
  reason: ImportFileReason | null;
  kind: ImportFileKind | null;
  asset_name: string | null;
  rows_new: number;
  rows_known: number;
  created_at: string;
}

export const importFileKey = (f: ImportFileKey) => [f.folder, f.name, f.size, f.modifiedMs].join("|");

export async function getKnownImportFiles(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.select<Pick<ImportFileRow, "folder" | "name" | "size" | "modified_ms">[]>("select folder, name, size, modified_ms from import_files");
  return new Set(rows.map((r) => importFileKey({ ...r, modifiedMs: r.modified_ms })));
}

/** Dieselbe Datei steht nur einmal im Verlauf, es gilt das letzte Ergebnis. */
export async function saveImportFile(file: ImportFileKey, result: ImportFileResult): Promise<void> {
  const db = await getDb();
  await db.execute(
    `insert into import_files (folder, name, size, modified_ms, signature, status, reason, kind, asset_id, cash_asset_id, rows_new, rows_known)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     on conflict (folder, name, size, modified_ms) do update set
       signature = excluded.signature, status = excluded.status, reason = excluded.reason, kind = excluded.kind,
       asset_id = excluded.asset_id, cash_asset_id = excluded.cash_asset_id, rows_new = excluded.rows_new,
       rows_known = excluded.rows_known, created_at = datetime('now')`,
    [file.folder, file.name, file.size, file.modifiedMs, result.signature, result.status, result.reason, result.kind, result.assetId, result.cashAssetId, result.rowsNew, result.rowsKnown],
  );
}

export async function listImportFiles(limit: number, status?: ImportFileStatus): Promise<ImportFileRow[]> {
  const db = await getDb();
  return db.select<ImportFileRow[]>(
    `select f.*, a.name as asset_name from import_files f left join assets a on a.id = f.asset_id
     where f.status ${status ? "= $2" : "!= 'ignored'"} order by f.created_at desc, f.id desc limit $1`,
    status ? [limit, status] : [limit],
  );
}

export async function ignoreImportFile(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("update import_files set status = 'ignored' where id = $1", [id]);
}

/** Wohin Dateien mit diesen Spalten bisher kamen. Nur eindeutig, wenn es immer dasselbe Konto war. */
export async function findTargetBySignature(signature: string): Promise<{ assetId: number; cashAssetId: number | null } | null> {
  const db = await getDb();
  const rows = await db.select<{ asset_id: number; cash_asset_id: number | null }[]>(
    `select f.asset_id, max(f.cash_asset_id) as cash_asset_id from import_files f
     join assets a on a.id = f.asset_id and a.is_deleted = 0 and a.is_archived = 0
     where f.signature = $1 and f.status = 'imported' group by f.asset_id`,
    [signature],
  );
  return rows.length === 1 ? { assetId: rows[0].asset_id, cashAssetId: rows[0].cash_asset_id } : null;
}

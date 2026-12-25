import type Database from "@tauri-apps/plugin-sql";
import { getDb, runInTransaction } from "@/db/client";
import type { DepotPosition, DepotTransaction, DepotTransactionType } from "@/db/types";
import { logOperation } from "@/db/repositories/operations";
import { buildHoldings, formatSharesForStorage, SHARE_EPSILON, toLedger } from "@/lib/portfolio/ledger";

export async function listDepotTransactions(assetId?: number): Promise<DepotTransaction[]> {
  const db = await getDb();
  return assetId === undefined
    ? db.select<DepotTransaction[]>("select * from depot_transactions order by trade_date asc, id asc")
    : db.select<DepotTransaction[]>("select * from depot_transactions where asset_id = $1 order by trade_date asc, id asc", [assetId]);
}

export interface DepotTransactionInput {
  asset_id: number;
  trade_date: string;
  type: DepotTransactionType;
  isin: string | null;
  name: string;
  shares: number;
  amount_cents: number;
  fee_cents: number;
  tax_cents: number;
  currency: string;
  external_id: string | null;
  note?: string;
}

export function depotFingerprint(tx: DepotTransactionInput): string {
  return [tx.trade_date, tx.type, tx.isin ?? "", formatSharesForStorage(tx.shares), tx.amount_cents].join("|");
}

export async function insertDepotTransaction(
  db: Database,
  tx: DepotTransactionInput,
  source: DepotTransaction["source"],
): Promise<number> {
  const result = await db.execute(
    `insert into depot_transactions
      (asset_id, trade_date, type, isin, name, shares, amount_cents, fee_cents, tax_cents, currency, source, external_id, fingerprint, note)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      tx.asset_id,
      tx.trade_date,
      tx.type,
      tx.isin,
      tx.name,
      formatSharesForStorage(tx.shares),
      tx.amount_cents,
      tx.fee_cents,
      tx.tax_cents,
      tx.currency,
      source,
      tx.external_id,
      depotFingerprint(tx),
      tx.note ?? "",
    ],
  );
  return result.lastInsertId as number;
}

/** Trägt zusammengehörige Buchungen gemeinsam ein, z. B. Ausgang und Eingang eines Depotübertrags. */
export async function createDepotTransactions(txs: DepotTransactionInput[], alsoInside?: (db: Database) => Promise<void>): Promise<void> {
  await runInTransaction(async (db) => {
    for (const tx of txs) {
      const id = await insertDepotTransaction(db, tx, "manual");
      await logOperation(db, "insert", "depot_transactions", id, tx, null);
    }
    await alsoInside?.(db);
    for (const assetId of new Set(txs.map((tx) => tx.asset_id))) await rebuildLedgerPositions(db, assetId);
  });
}

/**
 * Ändert eine Buchung. Importierte Zeilen behalten ihren Fingerabdruck, sonst käme beim nächsten
 * Import derselben Datei die alte Fassung als neue Buchung zurück.
 */
export async function updateDepotTransaction(id: number, tx: DepotTransactionInput): Promise<void> {
  await runInTransaction(async (db) => {
    const [previous] = await db.select<DepotTransaction[]>("select * from depot_transactions where id = $1", [id]);
    if (!previous) return;
    await db.execute(
      `update depot_transactions
       set asset_id = $1, trade_date = $2, type = $3, isin = $4, name = $5, shares = $6, amount_cents = $7
         , fee_cents = $8, tax_cents = $9, note = $10, fingerprint = $11
       where id = $12`,
      [
        tx.asset_id,
        tx.trade_date,
        tx.type,
        tx.isin,
        tx.name,
        formatSharesForStorage(tx.shares),
        tx.amount_cents,
        tx.fee_cents,
        tx.tax_cents,
        tx.note ?? "",
        previous.source === "manual" ? depotFingerprint(tx) : previous.fingerprint,
        id,
      ],
    );
    await logOperation(db, "update", "depot_transactions", id, tx, previous);
    for (const assetId of new Set([previous.asset_id, tx.asset_id])) await rebuildLedgerPositions(db, assetId);
  });
}

export async function deleteDepotTransaction(id: number): Promise<void> {
  await runInTransaction(async (db) => {
    const rows = await db.select<DepotTransaction[]>("select * from depot_transactions where id = $1", [id]);
    if (!rows[0]) return;
    await db.execute("delete from depot_transactions where id = $1", [id]);
    await logOperation(db, "delete", "depot_transactions", id, {}, rows[0]);
    await rebuildLedgerPositions(db, rows[0].asset_id);
  });
}

/**
 * Berechnet den Bestand eines Depots aus seinen Buchungen. Liefert der Anbieter den Bestand selbst
 * (source 'sync'), gilt dieser und es wird nichts berechnet. Von Hand gepflegte Positionen bleiben,
 * außer für Wertpapiere, zu denen es jetzt Buchungen gibt: sonst zählten sie doppelt.
 */
export async function rebuildLedgerPositions(db: Database, assetId: number): Promise<void> {
  const positions = await db.select<DepotPosition[]>("select * from depot_positions where asset_id = $1", [assetId]);
  if (positions.some((p) => p.source === "sync")) return;

  const rows = await db.select<DepotTransaction[]>(
    "select * from depot_transactions where asset_id = $1 order by trade_date asc, id asc",
    [assetId],
  );
  const holdings = buildHoldings(toLedger(rows));
  const covered = new Set(holdings.map((h) => h.isin));

  for (const position of positions) {
    if (position.source === "manual" && !covered.has(position.isin)) continue;
    await db.execute("delete from depot_positions where id = $1", [position.id]);
    if (position.source === "manual") await logOperation(db, "delete", "depot_positions", position.id, {}, position);
  }
  for (const h of holdings) {
    if (h.shares <= SHARE_EPSILON) continue;
    await db.execute(
      `insert into depot_positions (asset_id, isin, name, shares_amount, purchase_price_cents, currency, source)
       values ($1, $2, $3, $4, $5, 'EUR', 'ledger')`,
      [assetId, h.isin, h.name, formatSharesForStorage(h.shares), h.costCents / h.shares],
    );
  }
}

import type Database from "@tauri-apps/plugin-sql";
import { runInTransaction } from "@/db/client";
import { upsertDepotPrice } from "@/db/repositories/depot";
import {
  depotFingerprint,
  insertDepotTransaction,
  rebuildLedgerPositions,
  type DepotTransactionInput,
} from "@/db/repositories/depotTransactions";
import { logOperation } from "@/db/repositories/operations";
import { saveDetectedSecurity } from "@/db/repositories/securities";
import type { DepotPosition, DepotTransaction } from "@/db/types";
import { todayIso } from "@/lib/dates";
import { formatSharesForStorage, SHARE_EPSILON } from "@/lib/portfolio/ledger";
import { coversSplit } from "@/lib/portfolio/missingSplits";
import type { SyncDepotPosition, SyncDepotTransaction } from "./types";

export interface DepotSyncResult {
  transactionsNew: number;
  transactionsKnown: number;
  positions: number;
}

/**
 * Schreibt Depotbestand und Depotbuchungen. Liefert der Anbieter den Bestand (`positions`), ersetzt
 * er den bisherigen. Sonst wird der Bestand aus allen Buchungen berechnet.
 */
export async function applyDepotSync(
  assetId: number,
  data: { positions: SyncDepotPosition[] | null; transactions: SyncDepotTransaction[] },
  source: "sync" | "import",
  outer?: Database,
): Promise<DepotSyncResult> {
  return runInTransaction(async (db) => {
    const { added, known } = await addTransactions(db, assetId, data.transactions, source);
    for (const tx of data.transactions) {
      if (tx.isin) await saveDetectedSecurity({ isin: tx.isin, name: tx.name, assetClass: tx.assetClass }, db);
    }

    if (data.positions) await replacePositions(db, assetId, data.positions);
    else await rebuildLedgerPositions(db, assetId);

    await db.execute("update assets set last_import_at = $1 where id = $2", [new Date().toISOString(), assetId]);
    const count = await db.select<{ n: number }[]>("select count(*) as n from depot_positions where asset_id = $1", [assetId]);
    return { transactionsNew: added, transactionsKnown: known, positions: count[0].n };
  }, outer);
}

/** Gleiche Kennung = bekannt. Ohne Kennung zählt der Inhalt, wobei jede Bestandsbuchung nur einmal passt. */
async function addTransactions(
  db: Database,
  assetId: number,
  transactions: SyncDepotTransaction[],
  source: "sync" | "import",
): Promise<{ added: number; known: number }> {
  const existing = await db.select<{ external_id: string | null; fingerprint: string }[]>(
    "select external_id, fingerprint from depot_transactions where asset_id = $1",
    [assetId],
  );
  const ids = new Set(existing.map((r) => r.external_id).filter((id): id is string => id !== null));
  const withoutId = new Map<string, number>();
  for (const row of existing) {
    if (row.external_id === null) withoutId.set(row.fingerprint, (withoutId.get(row.fingerprint) ?? 0) + 1);
  }

  const fresh: SyncDepotTransaction[] = [];
  let known = 0;
  for (const tx of transactions) {
    if (tx.externalId && ids.has(tx.externalId)) {
      known += 1;
      continue;
    }
    const input: DepotTransactionInput = {
      asset_id: assetId,
      trade_date: tx.date,
      type: tx.type,
      isin: tx.isin,
      name: tx.name,
      shares: tx.shares,
      amount_cents: tx.amountCents,
      fee_cents: tx.feeCents,
      tax_cents: tx.taxCents,
      currency: tx.currency,
      external_id: tx.externalId,
    };
    // Von Hand erfasste Buchungen haben keine Kennung, sollen aber nicht doppelt erscheinen.
    const fingerprint = depotFingerprint(input);
    const open = withoutId.get(fingerprint) ?? 0;
    if (open > 0) {
      withoutId.set(fingerprint, open - 1);
      known += 1;
      continue;
    }
    await insertDepotTransaction(db, input, source);
    if (tx.externalId) ids.add(tx.externalId);
    fresh.push(tx);
  }
  await replaceOwnSplits(db, assetId, fresh);
  return { added: fresh.length, known };
}

/** Meldet die Bank einen Split, den der Nutzer schon selbst eingetragen hat, gilt ihre Buchung. Beide zusammen zählten doppelt. */
async function replaceOwnSplits(db: Database, assetId: number, fresh: SyncDepotTransaction[]): Promise<void> {
  const own = await db.select<DepotTransaction[]>("select * from depot_transactions where asset_id = $1 and type = 'split' and source = 'manual'", [assetId]);
  for (const split of own) {
    const rows = fresh.filter((tx) => tx.isin === split.isin);
    if (!coversSplit(rows, { date: split.trade_date, added: Number(split.shares) })) continue;
    await db.execute("delete from depot_transactions where id = $1", [split.id]);
    await logOperation(db, "delete", "depot_transactions", split.id, {}, split);
  }
}

async function replacePositions(db: Database, assetId: number, positions: SyncDepotPosition[]): Promise<void> {
  const previous = await db.select<DepotPosition[]>("select * from depot_positions where asset_id = $1", [assetId]);
  for (const p of previous) {
    if (p.source === "manual") await logOperation(db, "delete", "depot_positions", p.id, {}, p);
  }
  await db.execute("delete from depot_positions where asset_id = $1", [assetId]);

  const today = todayIso();
  for (const p of positions) {
    if (p.shares <= SHARE_EPSILON) continue;
    const known = previous.find((old) => old.isin === p.isin);
    await db.execute(
      `insert into depot_positions (asset_id, isin, name, shares_amount, purchase_price_cents, currency, source)
       values ($1, $2, $3, $4, $5, $6, 'sync')`,
      [
        assetId,
        p.isin,
        p.name,
        formatSharesForStorage(p.shares),
        p.purchasePriceCents ?? known?.purchase_price_cents ?? p.priceCents ?? 0,
        p.currency,
      ],
    );
    await saveDetectedSecurity({ isin: p.isin, name: p.name, assetClass: p.assetClass }, db);
    if (p.priceCents !== null) {
      await upsertDepotPrice(p.isin, p.priceDate ?? today, p.priceCents, p.currency, "auto", db);
    }
  }
}

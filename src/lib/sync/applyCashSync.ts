import type Database from "@tauri-apps/plugin-sql";
import { runInTransaction } from "@/db/client";
import type { DepotKind } from "@/db/types";
import { normalizeFingerprint } from "@/db/repositories/transactions";
import { getAnchor } from "@/db/repositories/valueHistory";
import { finalizeAccountImport } from "@/lib/import/runImport";
import { reconcile, type ReconcileExisting } from "./reconcile";
import type { SyncBalance, SyncCashTransaction } from "./types";

export interface CashSyncResult {
  rowsNew: number;
  rowsKnown: number;
  /** Um diesen Betrag wurde der Kontostand an die Bank angeglichen, 0 wenn er schon stimmte */
  balanceCorrectionCents: number;
}

interface ExistingRow {
  id: number;
  booking_date: string;
  value_date: string | null;
  amount_cents: number;
  counterparty: string;
  purpose: string | null;
  sync_id: string | null;
  depot_kind: DepotKind | null;
}

/**
 * Schreibt abgerufene Kontobuchungen. Bereits bekannte Buchungen (auch aus einer CSV-Datei oder
 * gelöschte) werden erkannt und nicht doppelt angelegt. Neue laufen durch dieselbe Kategorisierung
 * wie beim Dateiimport.
 */
export async function applyCashSync(
  assetId: number,
  transactions: SyncCashTransaction[],
  balance: SyncBalance | null,
  outer?: Database,
): Promise<CashSyncResult> {
  return runInTransaction(async (db) => {
    const isFirstImport = !(await getAnchor(assetId));

    // Auch Gelöschtes zählt als bekannt, sonst käme es beim nächsten Abruf zurück.
    const existing = await db.select<ExistingRow[]>(
      "select id, booking_date, value_date, amount_cents, counterparty, purpose, sync_id, depot_kind from transactions where asset_id = $1 and source = 'import' order by id asc",
      [assetId],
    );
    const { matches, unmatched } = reconcile(
      transactions.map((t) => ({
        sourceId: t.syncId,
        bookingDate: t.bookingDate,
        valueDate: t.valueDate,
        amountCents: t.amountCents,
        counterparty: t.counterparty,
        purpose: t.purpose,
      })),
      existing.map(
        (r): ReconcileExisting => ({
          id: r.id,
          sourceId: r.sync_id,
          bookingDate: r.booking_date,
          valueDate: r.value_date,
          amountCents: r.amount_cents,
          counterparty: r.counterparty,
          purpose: r.purpose,
        }),
      ),
    );

    const known = new Map(existing.map((r) => [r.id, r]));
    for (const [index, id] of matches) {
      const { syncId, depotKind } = transactions[index];
      if (syncId && known.get(id)?.sync_id !== syncId) {
        await db.execute("update transactions set sync_id = $1 where id = $2", [syncId, id]);
      }
      if (depotKind && !known.get(id)?.depot_kind) await db.execute("update transactions set depot_kind = $1 where id = $2", [depotKind, id]);
    }

    const newlyInsertedIds: number[] = [];
    for (const index of unmatched) {
      newlyInsertedIds.push(await insertTransaction(db, assetId, transactions[index]));
    }

    const currentBalance = balance ? balance.cents + (await sumAfter(db, assetId, balance.date)) : null;
    const { balanceMismatchCents } = await finalizeAccountImport(db, {
      assetId,
      profileId: null,
      isFirstImport,
      currentBalanceInput: currentBalance,
      newlyInsertedIds,
    });
    if (balance && balanceMismatchCents) await alignBalance(db, assetId, balance);

    return {
      rowsNew: unmatched.length,
      rowsKnown: matches.size,
      balanceCorrectionCents: balanceMismatchCents ? -balanceMismatchCents : 0,
    };
  }, outer);
}

async function insertTransaction(db: Database, assetId: number, tx: SyncCashTransaction): Promise<number> {
  const result = await db.execute(
    `insert into transactions
      (asset_id, booking_date, value_date, counterparty, purpose, amount_cents, source, sync_id, fingerprint, extra_fields_json, exclude_from_stats, depot_kind)
     values ($1, $2, $3, $4, $5, $6, 'import', $7, $8, $9, $10, $11)`,
    [
      assetId,
      tx.bookingDate,
      tx.valueDate,
      tx.counterparty,
      tx.purpose,
      tx.amountCents,
      tx.syncId,
      normalizeFingerprint(tx.bookingDate, tx.amountCents, tx.counterparty),
      tx.counterpartyIban ? JSON.stringify({ recipient_iban: tx.counterpartyIban }) : null,
      // Käufe und Verkäufe sind keine Ausgaben und Einnahmen, das Geld wechselt nur die Form.
      tx.depotKind === "buy" || tx.depotKind === "sell" ? 1 : 0,
      tx.depotKind ?? null,
    ],
  );
  return result.lastInsertId as number;
}

/** Buchungen nach dem Stichtag sind im Kontostand der Bank noch nicht enthalten. */
async function sumAfter(db: Database, assetId: number, date: string): Promise<number> {
  const rows = await db.select<{ total: number | null }[]>(
    "select sum(amount_cents) as total from transactions where asset_id = $1 and is_deleted = 0 and booking_date > $2",
    [assetId, date],
  );
  return rows[0]?.total ?? 0;
}

/**
 * Der Kontostand der Bank gilt. Er wird als neuer Anker zum Stichtag gesetzt, frühere Werte bleiben
 * unverändert. Je Tag gibt es höchstens einen solchen Anker.
 */
async function alignBalance(db: Database, assetId: number, balance: SyncBalance): Promise<void> {
  const sameDay = await db.select<{ id: number }[]>(
    "select id from value_history where asset_id = $1 and source = 'anchor' and valued_at = $2 order by id desc limit 1",
    [assetId, balance.date],
  );
  if (sameDay[0]) {
    await db.execute("update value_history set value_cents = $1 where id = $2", [balance.cents, sameDay[0].id]);
  } else {
    await db.execute("insert into value_history (asset_id, valued_at, value_cents, source) values ($1, $2, $3, 'anchor')", [
      assetId,
      balance.date,
      balance.cents,
    ]);
  }
}

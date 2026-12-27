import type Database from "@tauri-apps/plugin-sql";
import { getDb, runInTransaction } from "@/db/client";
import type { DepotPosition, DepotPrice } from "@/db/types";
import { logOperation } from "@/db/repositories/operations";
import { getSetting } from "@/db/repositories/settings";
import type { PricePoint } from "@/lib/portfolio/performance";

export async function listDepotPositions(assetId: number): Promise<DepotPosition[]> {
  const db = await getDb();
  return db.select<DepotPosition[]>(
    `SELECT * FROM depot_positions WHERE asset_id = $1 ORDER BY name ASC`,
    [assetId]
  );
}

export async function createDepotPosition(
  assetId: number,
  isin: string,
  name: string,
  sharesAmount: string,
  purchasePriceCents: number,
  currency = "EUR"
): Promise<number> {
  const db = await getDb();
  const res = await db.execute(
    `INSERT INTO depot_positions (asset_id, isin, name, shares_amount, purchase_price_cents, currency)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [assetId, isin, name, sharesAmount, purchasePriceCents, currency]
  );
  return res.lastInsertId as number;
}

export async function updateDepotPosition(
  id: number,
  isin: string,
  name: string,
  sharesAmount: string,
  purchasePriceCents: number,
  currency = "EUR"
): Promise<void> {
  const db = await getDb();
  await db.execute(
    `UPDATE depot_positions 
     SET isin = $1, name = $2, shares_amount = $3, purchase_price_cents = $4, currency = $5, updated_at = datetime('now')
     WHERE id = $6`,
    [isin, name, sharesAmount, purchasePriceCents, currency, id]
  );
}

export async function deleteDepotPosition(id: number): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM depot_positions WHERE id = $1`, [id]);
}

export async function listPricesForIsin(isin: string): Promise<DepotPrice[]> {
  const db = await getDb();
  return db.select<DepotPrice[]>(
    `SELECT * FROM depot_prices WHERE isin = $1 ORDER BY date_str DESC`,
    [isin]
  );
}

export async function upsertDepotPrice(
  isin: string,
  dateStr: string,
  priceCents: number,
  currency = "EUR",
  source: "manual" | "auto" = "manual",
  outer?: Database,
): Promise<void> {
  await runInTransaction(async (db) => {
    // Vorherigen Preis für den Audit-Trail laden (falls vorhanden)
    const existing = await db.select<{ price_cents: number; currency: string; source: string }[]>(
      `SELECT price_cents, currency, source FROM depot_prices WHERE isin = $1 AND date_str = $2 LIMIT 1`,
      [isin, dateStr]
    );

    const res = await db.execute(
      `INSERT INTO depot_prices (isin, date_str, price_cents, currency, source)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT(isin, date_str) DO UPDATE SET price_cents = excluded.price_cents, currency = excluded.currency, source = excluded.source`,
      [isin, dateStr, priceCents, currency, source]
    );

    // Audit-Trail nur bei tatsächlicher Änderung (neuer Eintrag oder Kursänderung)
    const isNew = existing.length === 0;
    const changed = !isNew && existing[0].price_cents !== priceCents;
    if (isNew || changed) {
      const entityId = isNew ? (res.lastInsertId as number) : -1; // -1 = Update (keine neue ID)
      await logOperation(
        db,
        isNew ? "insert" : "update",
        "depot_prices",
        entityId,
        { isin, date_str: dateStr, price_cents: priceCents, currency, source },
        isNew ? null : { isin, date_str: dateStr, price_cents: existing[0].price_cents, currency: existing[0].currency, source: existing[0].source }
      );
    }
  }, outer);
}

/**
 * Alle Kurse je ISIN, aufsteigend nach Datum. Automatisch geladene Kurse in fremder Währung bleiben
 * außen vor: Thesarium rechnet keine Währungen um (ADR-002), ein Dollarkurs wäre als Eurobetrag falsch.
 */
export async function fetchPriceSeries(isins?: string[]): Promise<Map<string, PricePoint[]>> {
  const db = await getDb();
  const currency = await getSetting("currency");
  const filter = isins ? `and isin in (${isins.map((_, i) => `$${i + 2}`).join(", ")})` : "";
  if (isins && isins.length === 0) return new Map();
  const rows = await db.select<{ isin: string; date_str: string; price_cents: number }[]>(
    `select isin, date_str, price_cents from depot_prices
     where (currency = $1 or source = 'manual') ${filter} order by date_str asc`,
    [currency, ...(isins ?? [])],
  );
  const map = new Map<string, PricePoint[]>();
  for (const r of rows) {
    const list = map.get(r.isin) ?? [];
    list.push({ date: r.date_str, cents: r.price_cents });
    map.set(r.isin, list);
  }
  return map;
}

/** Speichert automatisch geladene Kurse. Von Hand eingetragene Kurse werden nicht überschrieben. */
export async function saveAutoPrices(
  isin: string,
  quotes: { date: string; priceCents: number }[],
  currency: string,
  outer?: Database,
): Promise<void> {
  const CHUNK = 200;
  await runInTransaction(async (db) => {
    for (let i = 0; i < quotes.length; i += CHUNK) {
      const chunk = quotes.slice(i, i + CHUNK);
      const values = chunk.map((_, k) => `($1, $${k * 2 + 3}, $${k * 2 + 4}, $2, 'auto')`).join(", ");
      await db.execute(
        `insert into depot_prices (isin, date_str, price_cents, currency, source) values ${values}
         on conflict (isin, date_str) do update set price_cents = excluded.price_cents, currency = excluded.currency
         where depot_prices.source = 'auto'`,
        [isin, currency, ...chunk.flatMap((q) => [q.date, q.priceCents])],
      );
    }
  }, outer);
}

import type Database from "@tauri-apps/plugin-sql";
import { getDb } from "@/db/client";
import { getSetting } from "@/db/repositories/settings";
import type { AssetClass, Security } from "@/db/types";
import { todayIso } from "@/lib/dates";
import type { Sector } from "@/lib/portfolio/sectors";
import type { StockSplit } from "@/lib/quotes/types";
import type { PricePoint } from "@/lib/portfolio/performance";

export async function listSecurities(): Promise<Map<string, Security>> {
  const db = await getDb();
  const rows = await db.select<Security[]>("select * from securities");
  return new Map(rows.map((r) => [r.isin, r]));
}

/** Übernimmt automatisch erkannte Angaben, ohne eine von Hand gewählte Anlageklasse zu ändern. */
export async function saveDetectedSecurity(
  input: { isin: string; name?: string | null; assetClass?: AssetClass; symbol?: string | null; symbolCurrency?: string | null; quotedAt?: string | null; historyFrom?: string | null; sector?: Sector | null },
  dbOrNull?: Database,
): Promise<void> {
  const db = dbOrNull ?? (await getDb());
  await db.execute(
    `insert into securities (isin, name, asset_class, symbol, symbol_currency, quoted_at, history_from, splits_from, sector, sector_at) values ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9)
     on conflict (isin) do update set
         name = coalesce(securities.name, excluded.name)
       , asset_class = case
           when securities.asset_class_source = 'manual' or excluded.asset_class = 'other' then securities.asset_class
           else excluded.asset_class
         end
       , symbol = coalesce(excluded.symbol, securities.symbol)
       , symbol_currency = coalesce(excluded.symbol_currency, securities.symbol_currency)
       , quoted_at = coalesce(excluded.quoted_at, securities.quoted_at)
       , history_from = min(coalesce(excluded.history_from, securities.history_from), coalesce(securities.history_from, excluded.history_from))
       , splits_from = min(coalesce(excluded.splits_from, securities.splits_from), coalesce(securities.splits_from, excluded.splits_from))
       , sector = coalesce(excluded.sector, securities.sector)
       , sector_at = coalesce(excluded.sector_at, securities.sector_at)
       , updated_at = datetime('now')`,
    [
      input.isin,
      input.name ?? null,
      input.assetClass ?? "other",
      input.symbol ?? null,
      input.symbolCurrency ?? null,
      input.quotedAt ?? null,
      input.historyFrom ?? null,
      input.sector ?? null,
      input.sector ? todayIso() : null,
    ],
  );
}

/** Aktien im Depot, deren Branche seit `before` nicht nachgeschlagen wurde. */
export async function listStocksWithoutSector(before: string): Promise<{ isin: string; symbol: string | null }[]> {
  const db = await getDb();
  return db.select(
    `select isin, symbol from securities
     where asset_class = 'stock' and isin not like 'XX%' and coalesce(sector_at, '') < $1 and isin in (select isin from depot_positions)`,
    [before],
  );
}

/** Auch „keine Branche bekannt“ ist ein Ergebnis, sonst fragt Thesarium bei jedem Abruf wieder. */
export async function saveSector(isin: string, sector: Sector | null): Promise<void> {
  const db = await getDb();
  await db.execute("update securities set sector = coalesce($2, sector), sector_at = $3 where isin = $1", [isin, sector, todayIso()]);
}

/** Wertpapiere, zu denen der Kursanbieter seit `since` nichts gefunden hat. */
export async function listNotFound(since: string): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.select<{ isin: string }[]>("select isin from securities where not_found_at >= $1", [since]);
  return new Set(rows.map((r) => r.isin));
}

export async function markNotFound(isin: string): Promise<void> {
  const db = await getDb();
  await db.execute("insert into securities (isin, not_found_at) values ($1, $2) on conflict (isin) do update set not_found_at = excluded.not_found_at", [isin, todayIso()]);
}

export async function clearNotFound(): Promise<void> {
  const db = await getDb();
  await db.execute("update securities set not_found_at = null where not_found_at is not null");
}

export type KnownSplit = StockSplit & { isin: string; dismissed: boolean };

export async function listStockSplits(): Promise<KnownSplit[]> {
  const db = await getDb();
  const rows = await db.select<{ isin: string; ex_date: string; ratio: number; is_dismissed: 0 | 1 }[]>("select isin, ex_date, ratio, is_dismissed from stock_splits order by ex_date asc");
  return rows.map((r) => ({ isin: r.isin, date: r.ex_date, ratio: r.ratio, dismissed: r.is_dismissed === 1 }));
}

export async function saveStockSplits(isin: string, splits: StockSplit[]): Promise<void> {
  if (splits.length === 0) return;
  const db = await getDb();
  await db.execute(
    `insert into stock_splits (isin, ex_date, ratio) values ${splits.map((_, k) => `($1, $${k * 2 + 2}, $${k * 2 + 3})`).join(", ")}
     on conflict (isin, ex_date) do update set ratio = excluded.ratio`,
    [isin, ...splits.flatMap((s) => [s.date, s.ratio])],
  );
}

export async function dismissStockSplit(isin: string, date: string): Promise<void> {
  const db = await getDb();
  await db.execute("update stock_splits set is_dismissed = 1 where isin = $1 and ex_date = $2", [isin, date]);
}

export async function setAssetClass(isin: string, assetClass: AssetClass): Promise<void> {
  const db = await getDb();
  await db.execute(
    `insert into securities (isin, asset_class, asset_class_source) values ($1, $2, 'manual')
     on conflict (isin) do update set asset_class = excluded.asset_class, asset_class_source = 'manual', updated_at = datetime('now')`,
    [isin, assetClass],
  );
}

/** Von Hand gewähltes Kurssymbol. Leer: Thesarium sucht beim nächsten Abruf wieder selbst. */
export async function setSymbol(isin: string, symbol: string, currency: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    `insert into securities (isin, symbol, symbol_currency) values ($1, $2, $3)
     on conflict (isin) do update set symbol = excluded.symbol, symbol_currency = excluded.symbol_currency, not_found_at = null, updated_at = datetime('now')`,
    [isin, symbol || null, symbol ? currency : null],
  );
}

/** Ausschüttungen je Stück in der Währung der App, aufsteigend nach Datum. */
export async function fetchSecurityDividends(isins: string[]): Promise<Map<string, PricePoint[]>> {
  const map = new Map<string, PricePoint[]>();
  if (isins.length === 0) return map;
  const db = await getDb();
  const rows = await db.select<{ isin: string; ex_date: string; amount_cents: number }[]>(
    `select isin, ex_date, amount_cents from security_dividends
     where currency = $1 and isin in (${isins.map((_, i) => `$${i + 2}`).join(", ")}) order by ex_date asc`,
    [await getSetting("currency"), ...isins],
  );
  for (const r of rows) map.set(r.isin, [...(map.get(r.isin) ?? []), { date: r.ex_date, cents: r.amount_cents }]);
  return map;
}

export async function saveSecurityDividends(isin: string, dividends: { date: string; priceCents: number }[], currency: string): Promise<void> {
  if (dividends.length === 0) return;
  const db = await getDb();
  await db.execute(
    `insert into security_dividends (isin, ex_date, amount_cents, currency) values ${dividends.map((_, k) => `($1, $${k * 2 + 3}, $${k * 2 + 4}, $2)`).join(", ")}
     on conflict (isin, ex_date) do update set amount_cents = excluded.amount_cents, currency = excluded.currency`,
    [isin, currency, ...dividends.flatMap((d) => [d.date, d.priceCents])],
  );
}

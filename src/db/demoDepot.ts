import type Database from "@tauri-apps/plugin-sql";
import { runInTransaction } from "@/db/client";
import { saveAutoPrices } from "@/db/repositories/depot";
import { insertDepotTransaction, rebuildLedgerPositions } from "@/db/repositories/depotTransactions";
import { saveDetectedSecurity } from "@/db/repositories/securities";
import type { AssetClass, DepotTransactionType } from "@/db/types";
import { addDays } from "@/lib/portfolio/performance";

/**
 * Beispieldepot mit drei Jahren Sparplan, Dividenden und einem Verkauf. Wertpapiere und Kurse sind
 * erfunden. Die ISINs beginnen mit XX (kein Land), dafür ruft Thesarium keine echten Kurse ab. Sonst
 * träfen erfundene auf echte Kurse und das Depot spränge an einem Tag um die Hälfte.
 */

const HISTORY_DAYS = 1095;

interface DemoSecurity {
  isin: string;
  name: string;
  assetClass: AssetClass;
  startCents: number;
  /** Mittlere Entwicklung und Schwankung je Handelstag */
  drift: number;
  volatility: number;
}

const WORLD: DemoSecurity = { isin: "XX0000000017", name: "Welt-ETF (Beispiel)", assetClass: "etf", startCents: 7800, drift: 0.0004, volatility: 0.015 };
const EMERGING: DemoSecurity = { isin: "XX0000000025", name: "Schwellenländer-ETF (Beispiel)", assetClass: "etf", startCents: 2950, drift: 0.0002, volatility: 0.018 };
const STOCK: DemoSecurity = { isin: "XX0000000033", name: "Musterversicherung AG", assetClass: "stock", startCents: 22_500, drift: 0.0004, volatility: 0.022 };
const SOLD: DemoSecurity = { isin: "XX0000000041", name: "Mustersoftware AG", assetClass: "stock", startCents: 13_200, drift: 0.0008, volatility: 0.026 };
const WATCHED: DemoSecurity = { isin: "XX0000000058", name: "Dividenden-ETF (Beispiel)", assetClass: "etf", startCents: 3100, drift: 0.0003, volatility: 0.013 };

/** Fester Startwert: die Beispieldaten sehen bei jedem Anlegen gleich aus. */
function createRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

function createPrices(security: DemoSecurity, start: string, seed: number): { date: string; priceCents: number }[] {
  const random = createRandom(seed);
  const prices = [];
  let price = security.startCents;
  for (let day = 0; day <= HISTORY_DAYS; day += 1) {
    const date = addDays(start, day);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    price *= 1 + security.drift + (random() + random() - 1) * security.volatility;
    prices.push({ date, priceCents: Math.round(price) });
  }
  return prices;
}

export async function seedDemoDepot(assetId: number, today: string, outer?: Database): Promise<void> {
  const start = addDays(today, -HISTORY_DAYS);
  await runInTransaction(async (db) => {
    const prices = new Map<string, { date: string; priceCents: number }[]>();
    for (const [i, security] of [WORLD, EMERGING, STOCK, SOLD, WATCHED].entries()) {
      const series = createPrices(security, start, 11 + i * 97);
      prices.set(security.isin, series);
      await saveAutoPrices(security.isin, series, "EUR", db);
      await saveDetectedSecurity(security, db);
    }
    const priceOn = (security: DemoSecurity, date: string) =>
      prices.get(security.isin)!.reduce((last, p) => (p.date <= date ? p.priceCents : last), security.startCents);

    const add = (security: DemoSecurity, date: string, type: DepotTransactionType, shares: number, amountCents: number, feeCents = 0, taxCents = 0) =>
      insertDepotTransaction(
        db,
        {
          asset_id: assetId,
          trade_date: date,
          type,
          isin: security.isin,
          name: security.name,
          shares,
          amount_cents: amountCents,
          fee_cents: feeCents,
          tax_cents: taxCents,
          currency: "EUR",
          external_id: null,
        },
        "manual",
      );
    const buy = (security: DemoSecurity, date: string, euros: number, feeCents = 0) =>
      add(security, date, "buy", Number(((euros * 100 - feeCents) / priceOn(security, date)).toFixed(4)), -euros * 100, feeCents);

    for (let month = 0; month < 36; month += 1) {
      const date = addDays(start, 5 + month * 30);
      await buy(WORLD, date, 300);
      await buy(EMERGING, date, 100);
    }
    await buy(STOCK, addDays(start, 40), 2000, 490);
    await buy(SOLD, addDays(start, 60), 1500, 490);

    const sellDate = addDays(start, 420);
    const soldShares = Number(((150_000 - 490) / priceOn(SOLD, addDays(start, 60))).toFixed(4));
    const gross = Math.round(soldShares * priceOn(SOLD, sellDate));
    const tax = Math.max(0, Math.round((gross - 150_000) * 0.26375));
    await add(SOLD, sellDate, "sell", soldShares, gross - 490 - tax, 490, tax);

    for (const [day, cents] of [[300, 11_200], [665, 12_600], [1030, 13_900]]) {
      const dividendTax = Math.round(cents * 0.26375);
      await add(STOCK, addDays(start, day), "dividend", 0, cents - dividendTax, 0, dividendTax);
    }
    for (let quarter = 1; quarter <= 11; quarter += 1) {
      await add(EMERGING, addDays(start, quarter * 91 + 20), "dividend", 0, 240 + quarter * 190);
    }
    await rebuildLedgerPositions(db, assetId);

    // Regionen und Branchen, die Thesarium bei echten Wertpapieren am Namen und an der ISIN erkennt.
    await db.execute("update securities set index_key = case isin when $1 then 'msci_world' else 'msci_em' end where isin in ($1, $2)", [WORLD.isin, EMERGING.isin]);
    await db.execute("update securities set sector = 'financials' where isin = $1", [STOCK.isin]);
    await db.execute("insert into security_exposure (isin, kind, key, weight_bp) values ($1, 'country', 'DE', 10000)", [STOCK.isin]);

    // Damit auch der Reiter „Planung“ etwas zeigt: Ziele, eine Merkliste und ein fälliger Sparplan.
    await db.execute("insert into portfolio_targets (kind, key, weight_bp) values ('class', 'etf', 8000), ('class', 'stock', 2000)");
    await db.execute("insert into watchlist (isin, name) values ($1, $2)", [WATCHED.isin, WATCHED.name]);
    await db.execute(
      `insert into savings_plans (asset_id, isin, name, amount_cents, fee_cents, interval_months, start_date)
       values ($1, $2, $3, 30000, 0, 1, $4)`,
      [assetId, WORLD.isin, WORLD.name, addDays(today, -4)],
    );
  }, outer);
}

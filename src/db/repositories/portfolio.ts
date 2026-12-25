import { getDb } from "@/db/client";
import { fetchPriceSeries } from "@/db/repositories/depot";
import { listDepotTransactions } from "@/db/repositories/depotTransactions";
import { fetchSecurityDividends, listSecurities } from "@/db/repositories/securities";
import { getSetting } from "@/db/repositories/settings";
import type { DepotPosition } from "@/db/types";
import { todayIso } from "@/lib/dates";
import { totalReturn } from "@/lib/portfolio/compare";
import { toLedger } from "@/lib/portfolio/ledger";
import { buildReport, type PortfolioPeriod, type PortfolioReport } from "@/lib/portfolio/report";

/** Lädt die angegebenen Depots und berechnet die Auswertung, auf Wunsch nur für ein Wertpapier. */
export async function loadPortfolioReport(assetIds: number[], period: PortfolioPeriod, isin?: string): Promise<PortfolioReport> {
  const db = await getDb();
  const wanted = new Set(assetIds);
  const included = (row: { asset_id: number; isin: string | null }) => wanted.has(row.asset_id) && (!isin || row.isin === isin);
  const [positions, transactions, prices, securities, benchmarkIsin] = await Promise.all([
    db.select<DepotPosition[]>("select * from depot_positions order by id asc"),
    listDepotTransactions(),
    fetchPriceSeries(),
    listSecurities(),
    getSetting("portfolio_benchmark"),
  ]);
  // Ein frei gewählter Vergleichswert kann ausschütten. Das Depot zählt Dividenden mit, also er auch.
  const dividends = (await fetchSecurityDividends([benchmarkIsin])).get(benchmarkIsin);
  const benchmark = prices.get(benchmarkIsin);
  return buildReport({
    positions: positions.filter(included),
    transactions: toLedger(transactions.filter(included)),
    prices,
    benchmark: benchmark && dividends ? totalReturn(benchmark, dividends).map((g) => ({ date: g.date, cents: g.factor * benchmark[0].cents })) : benchmark,
    securities,
    benchmarkIsin,
    period,
    today: todayIso(),
  });
}

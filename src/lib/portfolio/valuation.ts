import { normalizeSplits, shareDelta, SHARE_EPSILON, sortLedger, type LedgerTx } from "./ledger";
import { priceCursor, withImpliedPrices, type PositionNow, type PricePoint } from "./performance";

/**
 * Depotwert an mehreren Stichtagen (aufsteigend sortiert).
 *
 * Gespeichert ist nur der heutige Bestand. Für frühere Tage wird er über die Depotbuchungen
 * zurückgerechnet. Ohne Buchungen gilt der heutige Bestand auch für die Vergangenheit.
 */
export function depotValuesAt(
  positions: PositionNow[],
  transactions: LedgerTx[],
  prices: Map<string, PricePoint[]>,
  dates: string[],
): number[] {
  const totals = dates.map(() => 0);
  const ledger = normalizeSplits(sortLedger(transactions)).filter((t) => t.isin);
  const isins = new Set([...positions.map((p) => p.isin), ...ledger.map((t) => t.isin!)]);

  for (const isin of isins) {
    const held = positions.filter((p) => p.isin === isin);
    const txs = ledger.filter((t) => t.isin === isin);
    const now = held.reduce((sum, p) => sum + p.shares, 0);
    const priceAt = priceCursor(withImpliedPrices(prices.get(isin) ?? [], txs), held[0]?.purchasePriceCents ?? null);
    dates.forEach((date, i) => {
      const later = txs.filter((t) => t.date > date).reduce((sum, t) => sum + shareDelta(t), 0);
      const shares = now - later;
      if (shares > SHARE_EPSILON) totals[i] += Math.round(shares * (priceAt(date) ?? 0));
    });
  }
  return totals;
}

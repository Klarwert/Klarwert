import type { DepotTransaction } from "@/db/types";
import { buildHoldings, shareDelta, SHARE_EPSILON, toLedger } from "./ledger";

/** Hilfsrechnungen für Buchungen, die vom bisherigen Bestand abhängen. */

const upTo = (rows: DepotTransaction[], isin: string, date: string) => toLedger(rows).filter((t) => t.isin === isin && t.date <= date);

export const sharesOn = (rows: DepotTransaction[], isin: string, date: string): number =>
  upTo(rows, isin, date).reduce((sum, t) => sum + shareDelta(t), 0);

/** Aus einer Aktie werden `ratio` Aktien: gespeichert wird nur der Zugang (oder Abgang beim Reverse-Split). */
export const splitDelta = (rows: DepotTransaction[], isin: string, date: string, ratio: number): number => sharesOn(rows, isin, date) * (ratio - 1);

/** Einstand der ältesten `shares` Stücke. Beim Übertrag wandert er mit ins andere Depot. */
export function transferCost(rows: DepotTransaction[], isin: string, date: string, shares: number): number {
  const ledger = upTo(rows, isin, date);
  const cost = (txs: typeof ledger) => buildHoldings(txs).reduce((sum, h) => sum + h.costCents, 0);
  const [first] = ledger;
  if (!first || sharesOn(rows, isin, date) + SHARE_EPSILON < shares) return 0;
  return cost(ledger) - cost([...ledger, { ...first, date, type: "transfer_out", shares, amountCents: 0, feeCents: 0, taxCents: 0 }]);
}

/** Die WKN steckt nur in deutschen ISINs: DE000 + WKN + Prüfziffer. */
export const wknOf = (isin: string): string | null => /^DE000([A-Z0-9]{6})\d$/.exec(isin)?.[1] ?? null;

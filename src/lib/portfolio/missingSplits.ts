import type { LedgerTx } from "./ledger";
import { shareDelta, SHARE_EPSILON } from "./ledger";
import { addDays, type PricePoint } from "./performance";

/**
 * Findet Aktiensplits, die in den Buchungen fehlen. Viele Banken melden sie nicht oder nennen sie anders.
 * Dann stimmen Stückzahl und Rendite nicht, denn die Kurse sind immer um Splits bereinigt.
 *
 * Gemeldet wird nur, was sich belegen lässt: Der bezahlte Preis von damals muss zum Kurs vor dem Split passen.
 * Hat die Bank ihre alten Buchungen schon umgerechnet, passt er zum bereinigten Kurs, und nichts fehlt. Bei mehreren
 * Splits kann das auch nur für die älteren gelten.
 */

export interface MissingSplit {
  isin: string;
  name: string;
  assetId: number;
  /** Erster Handelstag nach dem Split */
  date: string;
  ratio: number;
  /** Bestand davor und danach */
  before: number;
  after: number;
}

/** So lange nach dem Split buchen Banken die neuen Stücke manchmal erst ein. */
const BOOKING_DAYS = 45;
const DAYS_BEFORE = 7;

/** Zusammenlegung oder Teilung, die sich vom Kursrauschen klar unterscheidet. */
const isClear = (ratio: number) => ratio >= 1.4 || ratio <= 0.7;

type SplitRow = Pick<LedgerTx, "date" | "type" | "shares">;

/**
 * Steckt der Split schon in diesen Buchungen desselben Wertpapiers? Manche Banken buchen nur die neuen Stücke ein,
 * andere alle alten aus und die neuen ein.
 */
export function coversSplit(rows: SplitRow[], split: { date: string; added: number }): boolean {
  const near = rows.filter((row) => row.shares > SHARE_EPSILON && row.date >= addDays(split.date, -DAYS_BEFORE) && row.date <= addDays(split.date, BOOKING_DAYS));
  const moved = near.filter((row) => row.type === "transfer_in" || row.type === "transfer_out").map(shareDelta);
  const fits = (shares: number) => Math.abs(shares - split.added) < Math.abs(split.added) * 0.02;
  return near.some((row) => row.type === "split") || moved.some(fits) || fits(moved.reduce((sum, shares) => sum + shares, 0));
}

/**
 * Welche der Splits nach einem Kauf stecken noch nicht in seiner Stückzahl? Banken rechnen der Reihe nach um, es fehlen
 * also immer die letzten. Ab welchem, verrät der bezahlte Preis: Er ist so viel höher als der bereinigte Kurs, wie
 * die fehlenden Splits zusammen ausmachen.
 */
function notConverted<T extends { ratio: number }>(splits: T[], paidToPrice: number): T[] {
  const options = Array.from({ length: splits.length + 1 }, (_, from) => {
    const open = splits.slice(from);
    const factor = open.reduce((product, split) => product * split.ratio, 1);
    return { open, distance: Math.abs(Math.log(paidToPrice / factor)) };
  });
  return options.reduce((best, option) => (option.distance <= best.distance ? option : best)).open;
}

export function findMissingSplits(txs: LedgerTx[], splits: { isin: string; date: string; ratio: number; dismissed: boolean }[], prices: Map<string, PricePoint[]>): MissingSplit[] {
  const found: MissingSplit[] = [];
  const priceOn = (isin: string, date: string) => {
    const [point] = (prices.get(isin) ?? []).filter((p) => p.date <= date).slice(-1);
    return point && point.date >= addDays(date, -DAYS_BEFORE) ? point.cents : null;
  };
  const inOrder = [...splits].sort((a, b) => a.date.localeCompare(b.date));
  for (const split of inOrder) {
    if (split.dismissed || !isClear(split.ratio)) continue;
    const own = txs.filter((tx) => tx.isin === split.isin);
    for (const assetId of new Set(own.map((tx) => tx.assetId))) {
      const rows = own.filter((tx) => tx.assetId === assetId);
      // Fehlt schon ein früherer Split, zählen seine Stücke hier mit. So stimmt es, egal welchen man zuerst einträgt.
      const earlier = found.filter((f) => f.isin === split.isin && f.assetId === assetId).reduce((sum, f) => sum + f.after - f.before, 0);
      const before = rows.filter((tx) => tx.date < split.date).reduce((sum, tx) => sum + shareDelta(tx), earlier);
      if (before <= SHARE_EPSILON) continue;
      const added = before * (split.ratio - 1);
      if (coversSplit(rows, { date: split.date, added })) continue;
      const [trade] = rows.filter((tx) => (tx.type === "buy" || tx.type === "sell") && tx.date < split.date && tx.shares > SHARE_EPSILON).slice(-1);
      const price = trade ? priceOn(split.isin, trade.date) : null;
      if (!trade || !price || !trade.amountCents) continue;
      const paid = Math.abs(trade.amountCents) / trade.shares;
      const later = inOrder.filter((s) => s.isin === split.isin && s.date > trade.date);
      if (!notConverted(later, paid / price).includes(split)) continue;
      found.push({ isin: split.isin, name: trade.name, assetId, date: split.date, ratio: split.ratio, before, after: before + added });
    }
  }
  return found;
}

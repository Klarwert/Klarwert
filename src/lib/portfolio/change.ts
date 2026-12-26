import type { LedgerTx } from "./ledger";
import { computePerformance, type PositionNow, type PricePoint } from "./performance";

/** Woraus sich der Verlauf eines Depots berechnet */
export interface PortfolioHistory {
  transactions: LedgerTx[];
  positions: PositionNow[];
  prices: Map<string, PricePoint[]>;
}

export interface SecurityChange {
  isin: string;
  name: string;
  /** Kursgewinn oder -verlust vor Gebühren, ohne Dividenden */
  priceCents: number;
}

export interface PortfolioChange {
  valueChangeCents: number;
  priceCents: number;
  /** Käufe, Verkäufe und Überträge */
  flowCents: number;
  /** Größte Bewegung zuerst */
  securities: SecurityChange[];
  bookings: LedgerTx[];
}

/** Erklärt, warum sich der Depotwert vom Vorabend von `from` bis `to` geändert hat. */
export function explainChange({ transactions, positions, prices }: PortfolioHistory, from: string, to: string, nameOf: (isin: string) => string | undefined): PortfolioChange {
  const isins = new Set([...positions.map((p) => p.isin), ...transactions.flatMap((t) => t.isin ?? [])]);
  let valueChangeCents = 0;
  const securities = [...isins].map((isin): SecurityChange => {
    const own = transactions.filter((t) => t.isin === isin);
    const result = computePerformance({ transactions: own, positions: positions.filter((p) => p.isin === isin), prices, from, to });
    const fees = own.reduce((sum, t) => (t.date < from || t.date > to ? sum : sum + (t.type === "fee" ? Math.abs(t.amountCents) : t.type === "buy" || t.type === "sell" ? t.feeCents : 0)), 0);
    valueChangeCents += result.endValueCents - result.startValueCents;
    return { isin, name: nameOf(isin) ?? own[own.length - 1]?.name ?? isin, priceCents: result.gainCents - result.dividendsCents + fees };
  });
  const priceCents = securities.reduce((sum, s) => sum + s.priceCents, 0);
  return {
    valueChangeCents,
    priceCents,
    flowCents: valueChangeCents - priceCents,
    securities: securities.filter((s) => s.priceCents !== 0).sort((a, b) => Math.abs(b.priceCents) - Math.abs(a.priceCents)),
    bookings: transactions.filter((t) => t.isin && t.date >= from && t.date <= to && t.type !== "tax" && t.type !== "interest"),
  };
}

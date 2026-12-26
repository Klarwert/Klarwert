import type { AssetClass, DepotPosition, Security } from "@/db/types";
import { buildHoldings, buildTrades, normalizeSplits, parseShares, shareDelta, SHARE_EPSILON, sortLedger, type LedgerTx, type Trade } from "./ledger";
import { BENCHMARKS } from "./benchmarks";
import type { PortfolioHistory } from "./change";
import {
  addDays,
  computePerformance,
  daysBetween,
  dividendsByPeriod,
  type PerformanceResult,
  type PricePoint,
} from "./performance";

/** Fasst alles zusammen, was die Depot-Seite zeigt. Reine Berechnung ohne Datenbank. */

export type PortfolioPeriod = "1m" | "ytd" | "1y" | "3y" | "5y" | "max";
export const PORTFOLIO_PERIODS: PortfolioPeriod[] = ["1m", "ytd", "1y", "3y", "5y", "max"];

export interface ReportInput {
  positions: DepotPosition[];
  transactions: LedgerTx[];
  prices: Map<string, PricePoint[]>;
  /** Verlauf des Vergleichswerts, Ausschüttungen eingerechnet */
  benchmark?: PricePoint[];
  securities: Map<string, Security>;
  benchmarkIsin: string;
  period: PortfolioPeriod;
  today: string;
}

export interface ReportPosition {
  isin: string;
  name: string;
  assetClass: AssetClass;
  shares: number;
  costCents: number;
  valueCents: number;
  /** Kennung beim Kursanbieter */
  symbol: string | null;
  /** null = kein Kurs bekannt, der Wert entspricht dann dem Einstand */
  priceCents: number | null;
  priceDate: string | null;
  /** Börsenzeit des Kurses, sofern der Anbieter sie nennt und kein neuerer Kurs von Hand da ist */
  quotedAt: string | null;
  /** Veränderung gegenüber dem vorherigen Kurs, null ohne zwei Kurse */
  dayChange: number | null;
  gainCents: number;
  gainRatio: number | null;
  dividendsCents: number;
  /** Anteil am Depotwert, 0 bis 1 */
  weight: number;
  assetIds: number[];
}

export interface ReturnBreakdown {
  priceGainCents: number;
  /** Davon durch Verkäufe bereits realisiert */
  realizedCents: number;
  dividendsCents: number;
  feesCents: number;
  taxesCents: number;
  /** Ergebnis nach Gebühren und Steuern */
  netCents: number;
}

/** Eine Buchung mit dem Betrag, den sie zu einer Zeile der Aufstellung beiträgt */
export interface BreakdownItem {
  tx: LedgerTx;
  cents: number;
}

export type BreakdownKey = "dividends" | "fees" | "taxes";

const BREAKDOWN_CENTS: Record<BreakdownKey, (tx: LedgerTx) => number> = {
  dividends: (tx) => (tx.type === "dividend" ? tx.amountCents + tx.taxCents : 0),
  fees: (tx) => (tx.type === "fee" ? Math.abs(tx.amountCents) : tx.feeCents),
  // Steuern auf Zinsen gehören zum Verrechnungskonto, nicht zu den Wertpapieren.
  taxes: (tx) => (tx.type === "tax" ? (tx.isin ? -tx.amountCents : 0) : tx.type === "interest" ? 0 : tx.taxCents),
};

/** Aus welchen Buchungen sich Dividenden, Gebühren oder Steuern zusammensetzen, neueste zuerst. */
export function breakdownItems(transactions: LedgerTx[], key: BreakdownKey, from: string, to: string): BreakdownItem[] {
  return transactions
    .filter((tx) => tx.date >= from && tx.date <= to)
    .map((tx) => ({ tx, cents: BREAKDOWN_CENTS[key](tx) }))
    .filter((item) => item.cents !== 0)
    .reverse();
}

export interface PortfolioReport {
  from: string;
  to: string;
  days: number;
  performance: PerformanceResult;
  /** Grundlage der Berechnung, um einzelne Tage zu erklären */
  history: PortfolioHistory;
  breakdown: ReturnBreakdown;
  positions: ReportPosition[];
  classes: { assetClass: AssetClass; cents: number }[];
  dividendsByYear: { period: string; cents: number }[];
  dividendsByMonth: { period: string; cents: number }[];
  /** Höchste zuerst, `lastYearCents` nur aus den letzten zwölf Monaten */
  dividendsBySecurity: { isin: string; name: string; cents: number; lastYearCents: number }[];
  /** Dividenden der letzten zwölf Monate je Stück, hochgerechnet auf den heutigen Bestand */
  expectedDividendsCents: number;
  trades: Trade[];
  benchmarkIsin: string;
  benchmarkName: string;
  hasTransactions: boolean;
  /** Neuester Kurs im Depot */
  priceDate: string | null;
}

function periodStart(period: PortfolioPeriod, today: string, first: string): string {
  const start = {
    "1m": addDays(today, -30),
    ytd: `${today.slice(0, 4)}-01-01`,
    "1y": addDays(today, -365),
    "3y": addDays(today, -1095),
    "5y": addDays(today, -1826),
    max: first,
  }[period];
  return start < first ? first : start;
}

/** Beginn der Auswertung: erste Buchung, ohne Buchungen der erste bekannte Kurs. */
function firstDay(input: ReportInput): string {
  const trades = input.transactions.filter((t) => t.isin).map((t) => t.date);
  const dates =
    trades.length > 0 ? trades : input.positions.flatMap((p) => input.prices.get(p.isin)?.[0]?.date ?? []);
  return dates.reduce((min, d) => (d < min ? d : min), input.today);
}

const realizedUntil = (txs: LedgerTx[], date: string) =>
  buildHoldings(txs.filter((t) => t.date <= date)).reduce((sum, h) => sum + h.realizedGainCents, 0);

function buildBreakdown(txs: LedgerTx[], performance: PerformanceResult, from: string, to: string): ReturnBreakdown {
  const sum = (key: BreakdownKey) => breakdownItems(txs, key, from, to).reduce((total, item) => total + item.cents, 0);
  const fees = sum("fees");
  const taxes = sum("taxes");
  return {
    priceGainCents: performance.gainCents - performance.dividendsCents + fees,
    realizedCents: Math.round(realizedUntil(txs, to) - realizedUntil(txs, addDays(from, -1))),
    dividendsCents: performance.dividendsCents,
    feesCents: fees,
    taxesCents: taxes,
    netCents: performance.gainCents - taxes,
  };
}

function buildPositions(input: ReportInput): ReportPosition[] {
  // Nach einem Übertrag nennt das neue Depot oft keinen Kaufpreis. In den Buchungen des alten steht er noch.
  const holdings = new Map(buildHoldings(input.transactions).map((h) => [`${h.assetId}:${h.isin}`, h]));
  const purchasePrice = (p: DepotPosition) => {
    const holding = holdings.get(`${p.asset_id}:${p.isin}`);
    return p.purchase_price_cents === 0 && holding && !holding.incomplete && holding.shares > SHARE_EPSILON ? holding.costCents / holding.shares : p.purchase_price_cents;
  };
  const byIsin = new Map<string, ReportPosition>();
  for (const p of input.positions) {
    const shares = parseShares(p.shares_amount);
    if (shares <= SHARE_EPSILON) continue;
    const series = input.prices.get(p.isin) ?? [];
    const last = series[series.length - 1] ?? null;
    const previous = series[series.length - 2] ?? null;
    const quotedAt = input.securities.get(p.isin)?.quoted_at;
    const entry: ReportPosition = byIsin.get(p.isin) ?? {
      isin: p.isin,
      name: input.securities.get(p.isin)?.name ?? p.name,
      assetClass: input.securities.get(p.isin)?.asset_class ?? "other",
      shares: 0,
      costCents: 0,
      valueCents: 0,
      symbol: input.securities.get(p.isin)?.symbol ?? null,
      priceCents: last ? last.cents : null,
      priceDate: last ? last.date : null,
      quotedAt: quotedAt?.slice(0, 10) === last?.date ? (quotedAt ?? null) : null,
      dayChange: last && previous && previous.cents > 0 ? last.cents / previous.cents - 1 : null,
      gainCents: 0,
      gainRatio: null,
      dividendsCents: 0,
      weight: 0,
      assetIds: [],
    };
    entry.shares += shares;
    entry.costCents += shares * purchasePrice(p);
    entry.valueCents += shares * (last ? last.cents : purchasePrice(p));
    entry.assetIds.push(p.asset_id);
    byIsin.set(p.isin, entry);
  }
  for (const tx of input.transactions) {
    const entry = tx.type === "dividend" && tx.isin ? byIsin.get(tx.isin) : undefined;
    if (entry) entry.dividendsCents += tx.amountCents + tx.taxCents;
  }

  const list = [...byIsin.values()];
  for (const p of list) {
    p.costCents = Math.round(p.costCents);
    p.valueCents = Math.round(p.valueCents);
  }
  const total = list.reduce((sum, p) => sum + p.valueCents, 0);
  for (const p of list) {
    p.gainCents = p.valueCents - p.costCents;
    p.gainRatio = p.costCents > 0 ? p.gainCents / p.costCents : null;
    p.weight = total > 0 ? p.valueCents / total : 0;
  }
  return list.sort((a, b) => b.valueCents - a.valueCents);
}

function expectedDividends(input: ReportInput, transactions: LedgerTx[]): number {
  const since = addDays(input.today, -365);
  const ledger = normalizeSplits(transactions);
  const now = new Map<string, number>();
  for (const p of input.positions) now.set(p.isin, (now.get(p.isin) ?? 0) + parseShares(p.shares_amount));
  return ledger.reduce((sum, tx) => {
    const shares = tx.isin ? now.get(tx.isin) ?? 0 : 0;
    if (tx.type !== "dividend" || tx.date <= since || shares <= SHARE_EPSILON) return sum;
    const later = ledger.reduce((n, t) => (t.isin === tx.isin && t.date >= tx.date ? n + shareDelta(t) : n), 0);
    const then = shares - later;
    return then > SHARE_EPSILON ? sum + ((tx.amountCents + tx.taxCents) / then) * shares : sum;
  }, 0);
}

function dividendsBySecurity(input: ReportInput, transactions: LedgerTx[]): PortfolioReport["dividendsBySecurity"] {
  const since = addDays(input.today, -365);
  const sums = new Map<string, PortfolioReport["dividendsBySecurity"][number]>();
  for (const tx of transactions) {
    if (tx.type !== "dividend" || !tx.isin) continue;
    const entry = sums.get(tx.isin) ?? { isin: tx.isin, name: input.securities.get(tx.isin)?.name ?? tx.name, cents: 0, lastYearCents: 0 };
    const cents = tx.amountCents + tx.taxCents;
    entry.cents += cents;
    if (tx.date > since) entry.lastYearCents += cents;
    sums.set(tx.isin, entry);
  }
  return [...sums.values()].sort((a, b) => b.cents - a.cents);
}

export function buildReport(input: ReportInput): PortfolioReport {
  const to = input.today;
  const transactions = sortLedger(input.transactions).filter((t) => t.date <= to);
  const from = periodStart(input.period, to, firstDay(input));
  const history: PortfolioHistory = {
    transactions,
    positions: input.positions.map((p) => ({
      assetId: p.asset_id,
      isin: p.isin,
      shares: parseShares(p.shares_amount),
      purchasePriceCents: p.purchase_price_cents,
    })),
    prices: input.prices,
  };
  const performance = computePerformance({ ...history, from, to, benchmark: input.benchmark });

  const positions = buildPositions(input);
  const classes = new Map<AssetClass, number>();
  for (const p of positions) classes.set(p.assetClass, (classes.get(p.assetClass) ?? 0) + p.valueCents);

  return {
    from,
    to,
    days: daysBetween(from, to),
    performance,
    history,
    breakdown: buildBreakdown(transactions, performance, from, to),
    positions,
    classes: [...classes].map(([assetClass, cents]) => ({ assetClass, cents })).sort((a, b) => b.cents - a.cents),
    dividendsByYear: dividendsByPeriod(transactions, "year"),
    dividendsByMonth: dividendsByPeriod(transactions, "month"),
    dividendsBySecurity: dividendsBySecurity(input, transactions),
    expectedDividendsCents: Math.round(expectedDividends(input, transactions)),
    trades: buildTrades(transactions).filter((trade) => trade.sellDate >= from),
    benchmarkIsin: input.benchmarkIsin,
    benchmarkName: BENCHMARKS.find((b) => b.isin === input.benchmarkIsin)?.name ?? input.securities.get(input.benchmarkIsin)?.name ?? input.benchmarkIsin,
    hasTransactions: transactions.some((t) => t.type === "buy" || t.type === "sell"),
    priceDate: positions.reduce<string | null>((max, p) => (p.priceDate && (!max || p.priceDate > max) ? p.priceDate : max), null),
  };
}

/** Rechnet eine Gesamtrendite auf ein Jahr um. Unter einem Jahr wäre das eine Hochrechnung: null. */
export function annualized(total: number, days: number): number | null {
  return days > 365 && total > -1 ? (1 + total) ** (365 / days) - 1 : null;
}

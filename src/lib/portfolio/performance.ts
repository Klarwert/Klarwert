import { normalizeSplits, shareDelta, SHARE_EPSILON, sortLedger, type LedgerTx } from "./ledger";

/**
 * Renditeberechnung für Wertpapiere.
 *
 * - TTWROR (zeitgewichtet): Tagesrenditen werden verkettet, Ein- und Auszahlungen verfälschen das
 *   Ergebnis nicht. Tagesrendite = (Endwert + Abflüsse) / (Anfangswert + Zuflüsse) - 1, dieselbe
 *   Konvention wie in Portfolio Performance (Zufluss am Tagesanfang, Abfluss am Tagesende).
 * - IZF (geldgewichtet): interner Zinsfuß p. a. auf Basis ACT/365.
 * - Betrachtet werden die Wertpapiere, nicht das Verrechnungskonto: ein Kauf ist ein Zufluss, ein
 *   Verkauf oder eine Dividende ein Abfluss. Gebühren zählen mit, Steuern nicht. Damit bleibt die
 *   Rendite mit einem Index vergleichbar.
 */

export interface PricePoint {
  date: string;
  cents: number;
}

export interface PositionNow {
  assetId: number;
  isin: string;
  shares: number;
  /** Einstandskurs je Stück, Ersatz, solange kein Kurs bekannt ist */
  purchasePriceCents: number;
}

export interface PerformanceInput {
  transactions: LedgerTx[];
  positions: PositionNow[];
  /** ISIN -> Kurse, aufsteigend nach Datum */
  prices: Map<string, PricePoint[]>;
  from: string;
  to: string;
  benchmark?: PricePoint[];
}

export interface PerformancePoint {
  date: string;
  valueCents: number;
  /** Zugeflossenes Kapital seit Beginn (Anfangswert + Käufe - Verkäufe), ohne Dividenden */
  investedCents: number;
  /** Gewinn seit Beginn, einschließlich Dividenden und nach Gebühren */
  gainCents: number;
  ttwror: number;
  /** Kursentwicklung des Vergleichswerts seit Beginn, null ohne Kurs */
  benchmark: number | null;
}

export interface PerformanceResult {
  points: PerformancePoint[];
  startValueCents: number;
  endValueCents: number;
  /** Gewinn im Zeitraum: Endwert - Anfangswert - Zuflüsse + Abflüsse */
  gainCents: number;
  dividendsCents: number;
  ttwror: number;
  /** Interner Zinsfuß p. a., null bei weniger als einem Jahr oder ohne Lösung */
  irr: number | null;
  benchmarkReturn: number | null;
  /** Endwert, wenn jeder Zu- und Abfluss stattdessen in den Vergleichswert gegangen wäre */
  benchmarkEndValueCents: number | null;
  /** ISINs, für die Käufe fehlen: ihr Bestand gilt als von Anfang an vorhanden */
  incompleteIsins: string[];
}

const DAY_MS = 86_400_000;

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Läuft einmal vorwärts durch eine Kursreihe und liefert je Tag den letzten bekannten Kurs. */
export function priceCursor(points: PricePoint[], fallback: number | null) {
  let index = -1;
  return (date: string): number | null => {
    while (index + 1 < points.length && points[index + 1].date <= date) index += 1;
    if (index >= 0) return points[index].cents;
    return points[0]?.cents ?? fallback;
  };
}

/** Kurse aus eigenen Käufen und Verkäufen füllen die Zeit vor dem ersten Marktkurs. */
export function withImpliedPrices(market: PricePoint[], txs: LedgerTx[]): PricePoint[] {
  const firstMarketDate = market[0]?.date ?? "9999-12-31";
  const implied = new Map<string, number>();
  for (const tx of txs) {
    if ((tx.type !== "buy" && tx.type !== "sell") || tx.shares <= SHARE_EPSILON) continue;
    if (tx.date >= firstMarketDate) continue;
    const gross = tx.type === "buy" ? Math.abs(tx.amountCents) - tx.feeCents : tx.amountCents + tx.feeCents + tx.taxCents;
    if (gross > 0) implied.set(tx.date, gross / tx.shares);
  }
  return [...[...implied].map(([date, cents]) => ({ date, cents })).sort((a, b) => (a.date < b.date ? -1 : 1)), ...market];
}

export interface CashFlow {
  date: string;
  /** Aus Anlegersicht: Einzahlung negativ, Rückfluss positiv */
  cents: number;
}

/** Interner Zinsfuß p. a. (ACT/365) per Bisektion. null, wenn es keine eindeutige Lösung gibt. */
export function xirr(flows: CashFlow[]): number | null {
  if (!flows.some((f) => f.cents < 0) || !flows.some((f) => f.cents > 0)) return null;
  const start = flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0].date);
  const terms = flows.map((f) => ({ years: daysBetween(start, f.date) / 365, cents: f.cents }));
  const npv = (rate: number) => terms.reduce((sum, t) => sum + t.cents / (1 + rate) ** t.years, 0);

  let low = -0.9999;
  let high = 1;
  while (npv(high) > 0 && high < 1e6) high *= 10;
  const signLow = Math.sign(npv(low));
  if (signLow === Math.sign(npv(high))) return null;
  for (let i = 0; i < 200; i += 1) {
    const mid = (low + high) / 2;
    if (Math.sign(npv(mid)) === signLow) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/** Ein Übertrag zwischen zwei betrachteten Depots ist weder Zu- noch Abfluss. */
function withoutInternalTransfers(txs: LedgerTx[]): LedgerTx[] {
  const incoming = txs.filter((t) => t.type === "transfer_in");
  if (incoming.length === 0) return txs;
  const internal = new Set<LedgerTx>();
  for (const out of txs) {
    if (out.type !== "transfer_out") continue;
    const match = incoming.find(
      (t) => !internal.has(t) && t.isin === out.isin && t.date === out.date && t.assetId !== out.assetId && Math.abs(t.shares - out.shares) < SHARE_EPSILON,
    );
    if (match) internal.add(match).add(out);
  }
  return internal.size > 0 ? txs.filter((t) => !internal.has(t)) : txs;
}

export function computePerformance(input: PerformanceInput): PerformanceResult {
  const { from, to } = input;
  const ledger = withoutInternalTransfers(normalizeSplits(sortLedger(input.transactions)).filter((t) => t.date <= to));

  // Heutigen Bestand über die Buchungen zurückrollen. So stimmt der Verlauf auch dann, wenn ältere
  // Käufe fehlen: der Rest gilt als schon vorher vorhanden.
  const isins = new Set<string>();
  const sharesNow = new Map<string, number>();
  const fallbackPrice = new Map<string, number>();
  for (const p of input.positions) {
    isins.add(p.isin);
    sharesNow.set(p.isin, (sharesNow.get(p.isin) ?? 0) + p.shares);
    if (!fallbackPrice.has(p.isin)) fallbackPrice.set(p.isin, p.purchasePriceCents);
  }
  const txByIsin = new Map<string, LedgerTx[]>();
  for (const tx of ledger) {
    if (!tx.isin) continue;
    isins.add(tx.isin);
    const list = txByIsin.get(tx.isin) ?? [];
    list.push(tx);
    txByIsin.set(tx.isin, list);
  }

  const incompleteIsins: string[] = [];
  const shares = new Map<string, number>();
  const cursors = new Map<string, (date: string) => number | null>();
  const dayBefore = addDays(from, -1);
  for (const isin of isins) {
    const txs = txByIsin.get(isin) ?? [];
    const now = sharesNow.get(isin) ?? 0;
    const total = txs.reduce((sum, t) => sum + shareDelta(t), 0);
    const opening = now - total;
    if (opening > SHARE_EPSILON) incompleteIsins.push(isin);
    const beforePeriod = txs.filter((t) => t.date <= dayBefore).reduce((sum, t) => sum + shareDelta(t), 0);
    shares.set(isin, Math.max(0, opening) + beforePeriod);
    cursors.set(isin, priceCursor(withImpliedPrices(input.prices.get(isin) ?? [], txs), fallbackPrice.get(isin) ?? null));
  }

  const valueAt = (date: string): { total: number; price: Map<string, number> } => {
    let total = 0;
    const price = new Map<string, number>();
    for (const isin of isins) {
      const cents = cursors.get(isin)!(date) ?? 0;
      price.set(isin, cents);
      const count = shares.get(isin) ?? 0;
      // Je Wertpapier gerundet, damit die Summe zur Positionsliste passt.
      if (count > SHARE_EPSILON) total += Math.round(count * cents);
    }
    return { total, price };
  };

  const benchmarkCursor = input.benchmark && input.benchmark.length > 0 ? priceCursor(input.benchmark, null) : null;
  const benchmarkStart = benchmarkCursor?.(dayBefore) ?? null;

  const startValue = valueAt(dayBefore).total;
  let previousValue = startValue;
  let factor = 1;
  let invested = startValue;
  let dividends = 0;
  let totalIn = 0;
  let totalOut = 0;
  let benchmarkUnits = benchmarkStart ? startValue / benchmarkStart : 0;
  const flows: CashFlow[] = startValue > 0 ? [{ date: dayBefore, cents: -startValue }] : [];
  const points: PerformancePoint[] = [];

  let txIndex = ledger.findIndex((t) => t.date >= from);
  if (txIndex === -1) txIndex = ledger.length;

  const days = daysBetween(from, to);
  for (let i = 0; i <= days; i += 1) {
    const date = addDays(from, i);
    const today: LedgerTx[] = [];
    while (txIndex < ledger.length && ledger[txIndex].date === date) {
      const tx = ledger[txIndex];
      today.push(tx);
      if (tx.isin) shares.set(tx.isin, (shares.get(tx.isin) ?? 0) + shareDelta(tx));
      txIndex += 1;
    }

    const { total: value, price } = valueAt(date);
    let inflow = 0;
    let outflow = 0;
    for (const tx of today) {
      const marketValue = tx.shares * (tx.isin ? price.get(tx.isin) ?? 0 : 0);
      switch (tx.type) {
        case "buy":
          inflow += Math.abs(tx.amountCents);
          invested += Math.abs(tx.amountCents);
          break;
        case "transfer_in":
          inflow += marketValue;
          invested += marketValue;
          break;
        case "sell":
          outflow += tx.amountCents + tx.taxCents;
          invested -= tx.amountCents + tx.taxCents;
          break;
        case "transfer_out":
          outflow += marketValue;
          invested -= marketValue;
          break;
        case "dividend":
          outflow += tx.amountCents + tx.taxCents;
          dividends += tx.amountCents + tx.taxCents;
          break;
        case "fee":
          inflow += Math.abs(tx.amountCents);
          break;
        default:
          break; // Zinsen und Steuern gehören zum Verrechnungskonto
      }
    }

    const base = previousValue + inflow;
    if (base > 0) factor *= (value + outflow) / base;
    totalIn += inflow;
    totalOut += outflow;
    if (inflow !== 0 || outflow !== 0) flows.push({ date, cents: outflow - inflow });

    const benchmarkPrice = benchmarkCursor?.(date) ?? null;
    if (benchmarkPrice) benchmarkUnits = Math.max(0, benchmarkUnits + (inflow - outflow) / benchmarkPrice);

    points.push({
      date,
      valueCents: Math.round(value),
      investedCents: Math.round(invested),
      gainCents: Math.round(value - startValue - totalIn + totalOut),
      ttwror: factor - 1,
      benchmark: benchmarkPrice && benchmarkStart ? benchmarkPrice / benchmarkStart - 1 : null,
    });
    previousValue = value;
  }

  const endValue = previousValue;
  const lastBenchmark = benchmarkCursor?.(to) ?? null;
  const firstFlowDate = flows[0]?.date ?? to;
  const irr = daysBetween(firstFlowDate, to) >= 365 ? xirr([...flows, { date: to, cents: endValue }]) : null;

  return {
    points,
    startValueCents: Math.round(startValue),
    endValueCents: Math.round(endValue),
    gainCents: Math.round(endValue - startValue - totalIn + totalOut),
    dividendsCents: Math.round(dividends),
    ttwror: factor - 1,
    irr,
    benchmarkReturn: points[points.length - 1]?.benchmark ?? null,
    benchmarkEndValueCents: lastBenchmark && benchmarkStart ? Math.round(benchmarkUnits * lastBenchmark) : null,
    incompleteIsins,
  };
}

/** Dividenden je Kalenderjahr oder -monat, brutto (vor Steuern). */
export function dividendsByPeriod(txs: LedgerTx[], granularity: "year" | "month"): { period: string; cents: number }[] {
  const sums = new Map<string, number>();
  for (const tx of txs) {
    if (tx.type !== "dividend") continue;
    const period = tx.date.slice(0, granularity === "year" ? 4 : 7);
    sums.set(period, (sums.get(period) ?? 0) + tx.amountCents + tx.taxCents);
  }
  return [...sums].map(([period, cents]) => ({ period, cents })).sort((a, b) => (a.period < b.period ? -1 : 1));
}

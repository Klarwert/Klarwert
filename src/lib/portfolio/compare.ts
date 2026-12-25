import { riskFigures } from "./analysis";
import { daysBetween, priceCursor, type PricePoint } from "./performance";
import { annualized } from "./report";

/** Vergleicht beliebige Wertpapiere über denselben Zeitraum. Reine Berechnung ohne Datenbank. */

/** Wert eines angelegten Euros, Ausschüttungen sofort wieder angelegt */
export interface GrowthPoint {
  date: string;
  factor: number;
}

export interface CompareInput {
  key: string;
  growth: GrowthPoint[];
}

export interface CompareRow {
  key: string;
  /** Rendite seit Beginn je Tag aus `dates` */
  values: number[];
  total: number;
  perYear: number | null;
  volatility: number | null;
  sharpe: number | null;
  /** Größter Rückgang, negativ oder null ohne Rückgang */
  drawdown: number | null;
  byYear: Map<number, number>;
  /** Heutiger Wert der Anlage aus `invest` */
  endValueCents: number;
}

export interface Comparison {
  from: string;
  to: string;
  dates: string[];
  rows: CompareRow[];
  /** Das jüngste Wertpapier, wenn es den Beginn nach hinten verschiebt */
  limitedBy: string | null;
  investedCents: number;
}

/** Kursverlauf samt Ausschüttungen. Am Tag des Abschlags kauft die Ausschüttung neue Anteile. */
export function totalReturn(prices: PricePoint[], dividends: PricePoint[]): GrowthPoint[] {
  const first = prices[0]?.cents;
  if (!first) return [];
  let shares = 1;
  let next = dividends.findIndex((d) => d.date > prices[0].date);
  return prices.map((p) => {
    while (next !== -1 && next < dividends.length && dividends[next].date <= p.date) {
      if (p.cents > 0) shares *= 1 + dividends[next].cents / p.cents;
      next += 1;
    }
    return { date: p.date, factor: (shares * p.cents) / first };
  });
}

/**
 * Alle Reihen beginnen am selben Tag bei null, sonst wäre der Vergleich unfair. Gibt es ein Wertpapier
 * erst später, beginnt der ganze Vergleich mit ihm.
 */
export function compareGrowth(inputs: CompareInput[], from: string, to: string, invest: { onceCents: number; monthlyCents: number }): Comparison | null {
  const usable = inputs.filter((i) => i.growth.some((g) => g.date <= to) && i.growth[i.growth.length - 1].date > from);
  if (usable.length === 0) return null;
  const starts = usable.map((i) => ({ key: i.key, date: i.growth[0].date }));
  const latest = starts.reduce((a, b) => (b.date > a.date ? b : a));
  const start = latest.date > from ? latest.date : from;
  const dates = [...new Set(usable.flatMap((i) => i.growth.map((g) => g.date)))].filter((d) => d >= start && d <= to).sort();
  if (dates.length < 2) return null;

  let investedCents = 0;
  const rows = usable.map(({ key, growth }): CompareRow => {
    // Fester Faktor statt Cent: der Zeiger erwartet ganze Kurspunkte, rechnet aber mit jeder Zahl.
    const at = priceCursor(growth.map((g) => ({ date: g.date, cents: g.factor })), null);
    const factors = dates.map((date) => at(date) ?? 0);
    const base = factors[0];
    const values = factors.map((f) => f / base - 1);
    const total = values[values.length - 1];
    const risk = riskFigures(dates.map((date, i) => ({ date, ttwror: values[i] })));

    const byYear = new Map<number, number>();
    let yearStart = base;
    dates.forEach((date, i) => {
      const year = Number(date.slice(0, 4));
      if (i > 0 && year !== Number(dates[i - 1].slice(0, 4))) yearStart = factors[i - 1];
      byYear.set(year, factors[i] / yearStart - 1);
    });

    let units = invest.onceCents / base;
    investedCents = invest.onceCents;
    dates.forEach((date, i) => {
      if (invest.monthlyCents > 0 && (i === 0 || date.slice(0, 7) !== dates[i - 1].slice(0, 7))) {
        units += invest.monthlyCents / factors[i];
        investedCents += invest.monthlyCents;
      }
    });
    return {
      key,
      values,
      total,
      perYear: annualized(total, daysBetween(dates[0], dates[dates.length - 1])),
      volatility: risk.volatility,
      sharpe: risk.sharpe,
      drawdown: risk.maxDrawdown?.ratio ?? null,
      byYear,
      endValueCents: Math.round(units * factors[factors.length - 1]),
    };
  });
  // Ein paar Tage Unterschied sind Feiertage, kein jüngeres Wertpapier.
  const limitedBy = usable.length > 1 && daysBetween(from, latest.date) > 10 ? latest.key : null;
  return { from: dates[0], to: dates[dates.length - 1], dates, rows, limitedBy, investedCents };
}

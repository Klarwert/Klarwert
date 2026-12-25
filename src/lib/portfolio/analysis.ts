import type { PerformancePoint } from "./performance";

/** Kennzahlen aus dem Tagesverlauf: Schwankung, größter Rückgang und Rendite je Monat und Jahr. */

const TRADING_DAYS = 252;
/** Darunter sind Schwankung und Sharpe-Ratio Zufall. */
const MIN_TRADING_DAYS = 60;
/** Angenommener Zins ohne Risiko, ungefähr der Einlagenzins der EZB. */
export const RISK_FREE_RATE = 0.02;

export interface Drawdown {
  /** Größter Rückgang vom Höchststand, negativ */
  ratio: number;
  peakDate: string;
  lowDate: string;
  /** Tag, an dem der alte Höchststand wieder erreicht war, null = noch nicht */
  recoveredDate: string | null;
}

export interface RiskFigures {
  /** Schwankung pro Jahr, null bei zu kurzer Historie */
  volatility: number | null;
  sharpe: number | null;
  maxDrawdown: Drawdown | null;
}

const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

/** Alle Kennzahlen brauchen nur die Rendite seit Beginn je Tag. */
type ReturnPoint = Pick<PerformancePoint, "date" | "ttwror">;

export function riskFigures(points: ReturnPoint[]): RiskFigures {
  const returns: number[] = [];
  let previous = 1;
  for (const p of points) {
    const factor = 1 + p.ttwror;
    // Am Wochenende stehen die Kurse still, diese Tage würden die Schwankung kleinrechnen.
    if (!isWeekend(p.date) && previous > 0 && factor > 0) returns.push(Math.log(factor / previous));
    previous = factor;
  }

  let volatility: number | null = null;
  let sharpe: number | null = null;
  if (returns.length >= MIN_TRADING_DAYS) {
    const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length;
    const variance = returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1);
    volatility = Math.sqrt(variance * TRADING_DAYS);
    const perYear = previous ** (TRADING_DAYS / returns.length) - 1;
    if (returns.length >= TRADING_DAYS && volatility > 0) sharpe = (perYear - RISK_FREE_RATE) / volatility;
  }
  return { volatility, sharpe, maxDrawdown: findMaxDrawdown(points) };
}

function findMaxDrawdown(points: ReturnPoint[]): Drawdown | null {
  let peak = 1;
  let peakDate = points[0]?.date ?? "";
  let worst: (Drawdown & { peak: number }) | null = null;
  for (const p of points) {
    const factor = 1 + p.ttwror;
    if (factor >= peak) {
      if (worst && worst.recoveredDate === null && factor >= worst.peak) worst.recoveredDate = p.date;
      peak = factor;
      peakDate = p.date;
    } else if (factor / peak - 1 < (worst?.ratio ?? 0)) {
      worst = { ratio: factor / peak - 1, peak, peakDate, lowDate: p.date, recoveredDate: null };
    }
  }
  return worst && { ratio: worst.ratio, peakDate: worst.peakDate, lowDate: worst.lowDate, recoveredDate: worst.recoveredDate };
}

export interface YearRow {
  year: number;
  /** Rendite je Monat, null außerhalb des Zeitraums */
  months: (number | null)[];
  ttwror: number;
  gainCents: number;
  /** Netto eingezahltes Geld: Käufe minus Verkäufe */
  investedCents: number;
  endValueCents: number;
}

/** Eine Zeile je Kalenderjahr, neuestes zuerst. */
export function yearRows(points: PerformancePoint[], startValueCents: number): YearRow[] {
  const rows = new Map<number, YearRow>();
  let monthStart = 1;
  let yearStart = 1;
  let yearStartGain = 0;
  let yearStartInvested = startValueCents;
  points.forEach((p, i) => {
    const [year, month] = [Number(p.date.slice(0, 4)), Number(p.date.slice(5, 7)) - 1];
    const factor = 1 + p.ttwror;
    const row = rows.get(year) ?? { year, months: Array<number | null>(12).fill(null), ttwror: 0, gainCents: 0, investedCents: 0, endValueCents: 0 };
    rows.set(year, row);
    row.months[month] = monthStart > 0 ? factor / monthStart - 1 : null;
    row.ttwror = yearStart > 0 ? factor / yearStart - 1 : 0;
    row.gainCents = p.gainCents - yearStartGain;
    row.investedCents = p.investedCents - yearStartInvested;
    row.endValueCents = p.valueCents;
    const next = points[i + 1]?.date;
    if (next && next.slice(0, 7) !== p.date.slice(0, 7)) monthStart = factor;
    if (next && next.slice(0, 4) !== p.date.slice(0, 4)) {
      yearStart = factor;
      yearStartGain = p.gainCents;
      yearStartInvested = p.investedCents;
    }
  });
  return [...rows.values()].reverse();
}

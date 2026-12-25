import { addMonths, endOfMonth, startOfMonth } from "date-fns";
import { toIsoDate } from "@/lib/dates";

/** So viele volle Monate zählen für einen Durchschnitt. Der laufende Monat ist noch nicht vergleichbar. */
export const AVERAGE_MONTHS = 3;

export function lastFullMonths(today: string, count = AVERAGE_MONTHS): { from: string; to: string } {
  const date = new Date(`${today}T00:00:00`);
  return { from: toIsoDate(startOfMonth(addMonths(date, -count))), to: toIsoDate(endOfMonth(addMonths(date, -1))) };
}

/** Rundet auf eine Zahl auf, die man auch selbst wählen würde: 37 € werden 40 €, 512 € werden 550 €. */
export function suggestedLimitCents(averageCents: number): number {
  const euro = averageCents / 100;
  const step = euro < 50 ? 5 : euro < 200 ? 10 : euro < 1000 ? 50 : 100;
  return Math.ceil(euro / step - 1e-9) * step * 100;
}

/** Monat, in dem ein Sparziel beim bisherigen Tempo erreicht ist. null: kein Tempo oder erst in sehr ferner Zukunft. */
export function goalMonth(input: { today: string; savedCents: number; targetCents: number; perMonthCents: number }): string | null {
  const missing = input.targetCents - input.savedCents;
  if (missing <= 0 || input.perMonthCents <= 0) return null;
  const months = Math.ceil(missing / input.perMonthCents);
  return months > 600 ? null : toIsoDate(startOfMonth(addMonths(new Date(`${input.today}T00:00:00`), months)));
}

import type { SavingsPlan } from "@/db/types";
import { addDays, type PricePoint } from "./performance";

/** Ausführungen eines Sparplans. Der Tag des Starts bleibt, in kurzen Monaten gilt der letzte Tag. */
export function executionDates(plan: Pick<SavingsPlan, "start_date" | "interval_months">, until: string): string[] {
  const [year, month, day] = plan.start_date.split("-").map(Number);
  const dates: string[] = [];
  for (let i = 0; ; i += 1) {
    const first = new Date(Date.UTC(year, month - 1 + i * plan.interval_months, 1));
    const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const date = `${first.toISOString().slice(0, 8)}${String(Math.min(day, lastDay)).padStart(2, "0")}`;
    if (date > until) return dates;
    dates.push(date);
  }
}

export const nextExecution = (plan: Pick<SavingsPlan, "start_date" | "interval_months">, today: string): string =>
  executionDates(plan, addDays(today, 370)).find((d) => d >= today)!;

export interface DueExecution {
  /** Geplanter Tag */
  scheduled: string;
  /** Tatsächlicher Handelstag */
  date: string;
  shares: number;
  amountCents: number;
  feeCents: number;
}

/** So lange nach dem geplanten Tag darf der nächste Handelstag liegen. */
const MAX_DELAY_DAYS = 7;

/**
 * Noch nicht eingetragene Ausführungen der Reihe nach. Fehlt für eine der Kurs, warten sie und alle
 * späteren, damit keine Lücke entsteht.
 */
export function dueExecutions(plan: SavingsPlan, prices: PricePoint[], today: string): { due: DueExecution[]; waiting: number } {
  const open = executionDates(plan, today).filter((d) => !plan.booked_until || d > plan.booked_until);
  const due: DueExecution[] = [];
  for (const scheduled of open) {
    // Am Wochenende oder Feiertag wird zum nächsten Handelstag ausgeführt.
    const price = prices.find((p) => p.date >= scheduled && p.date <= addDays(scheduled, MAX_DELAY_DAYS));
    if (!price) break;
    const shares = (plan.amount_cents - plan.fee_cents) / price.cents;
    due.push({ scheduled, date: price.date, shares: Math.round(shares * 1e6) / 1e6, amountCents: -plan.amount_cents, feeCents: plan.fee_cents });
  }
  return { due, waiting: open.length - due.length };
}

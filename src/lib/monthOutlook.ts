import { addMonths, addYears } from "date-fns";
import type { ContractInterval } from "@/db/types";
import { toIsoDate } from "@/lib/dates";

/** "Wie viel kann ich diesen Monat noch ausgeben?", nachvollziehbar aus vier Beträgen berechnet. */

export interface MonthOutlookInput {
  today: string;
  incomeCents: number;
  /** Durchschnittliche Einnahmen der letzten drei vollen Monate */
  averageIncomeCents: number;
  /** Ausgaben und Sparbeträge, die in diesem Monat schon abgegangen sind (positiv) */
  spentCents: number;
  contracts: { name: string; amountCents: number; interval: ContractInterval; lastPaymentDate: string | null }[];
}

export interface MonthOutlook {
  incomeCents: number;
  /** Teil der Einnahmen, der erst noch erwartet wird */
  expectedIncomeCents: number;
  spentCents: number;
  upcomingCents: number;
  upcoming: { name: string; date: string; cents: number }[];
  availableCents: number;
}

/** Nächste Fälligkeit nach der letzten Zahlung. null, wenn der Rhythmus unbekannt ist. */
export function nextDueDate(lastPayment: string | null, interval: ContractInterval): string | null {
  if (!lastPayment) return null;
  const last = new Date(`${lastPayment}T00:00:00`);
  switch (interval) {
    case "monthly":
      return toIsoDate(addMonths(last, 1));
    case "quarterly":
      return toIsoDate(addMonths(last, 3));
    case "yearly":
      return toIsoDate(addYears(last, 1));
    default:
      return null;
  }
}

export function computeMonthOutlook(input: MonthOutlookInput): MonthOutlook {
  const month = input.today.slice(0, 7);
  const upcoming = input.contracts
    .filter((c) => c.amountCents < 0)
    .map((c) => ({ name: c.name, date: nextDueDate(c.lastPaymentDate, c.interval), cents: -c.amountCents }))
    // Auch schon fällige, aber noch nicht gebuchte Zahlungen dieses Monats stehen noch aus.
    .filter((c): c is { name: string; date: string; cents: number } => c.date !== null && c.date.startsWith(month))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const upcomingCents = upcoming.reduce((sum, c) => sum + c.cents, 0);
  const incomeCents = Math.max(input.incomeCents, input.averageIncomeCents);
  return {
    incomeCents,
    expectedIncomeCents: incomeCents - input.incomeCents,
    spentCents: input.spentCents,
    upcomingCents,
    upcoming,
    availableCents: incomeCents - input.spentCents - upcomingCents,
  };
}

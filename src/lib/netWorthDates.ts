import { addDays, daysBetween } from "@/lib/portfolio/performance";

export const NET_WORTH_PERIODS = ["1m", "6m", "1y", "5y", "max"] as const;
export type NetWorthPeriod = (typeof NET_WORTH_PERIODS)[number];

const MONTHS: Record<Exclude<NetWorthPeriod, "max">, number> = { "1m": 1, "6m": 6, "1y": 12, "5y": 60 };
/** Mehr Punkte sieht man in der Kurve nicht mehr, sie kosten nur Rechenzeit. */
const MAX_POINTS = 62;

/** Derselbe Tag vor so vielen Monaten. Gibt es ihn dort nicht (31. Februar), der letzte Tag des Monats. */
export function monthsBefore(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - months, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

export function periodStart(period: Exclude<NetWorthPeriod, "max">, today: string): string {
  return monthsBefore(today, MONTHS[period]);
}

/**
 * Stichtage für den Vermögensverlauf, der letzte ist heute. Vor der ersten bekannten Angabe wüsste Thesarium
 * nichts und die Kurve begänne bei null, deshalb fängt sie frühestens dort an.
 */
export function netWorthDates(period: NetWorthPeriod, today: string, first: string | null): string[] {
  const wanted = period === "max" ? first ?? monthsBefore(today, 12) : periodStart(period, today);
  const known = first !== null && first < today ? first : wanted;
  const start = known > wanted ? known : wanted;
  const days = Math.max(1, daysBetween(start, today));
  // Ganze Wochen, sobald Tage zu fein sind: So liegt jeder Punkt auf demselben Wochentag.
  const step = days <= MAX_POINTS ? 1 : Math.ceil(days / MAX_POINTS / 7) * 7;
  const dates = [today];
  for (let date = addDays(today, -step); date > start; date = addDays(date, -step)) dates.push(date);
  dates.push(start);
  return dates.reverse();
}

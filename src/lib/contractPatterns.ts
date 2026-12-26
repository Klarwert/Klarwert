import type { ContractInterval } from "@/db/types";

/** Woran sich ein Vertrag in den Buchungen erkennen lässt. Reine Logik ohne Datenbank. */

/** Übereinstimmung der Wörter zweier Texte, 0 bis 1 */
export function tokenOverlap(a: string, b: string): number {
  const tokensA = new Set(a.toLowerCase().split(/\W+/).filter(Boolean));
  const tokensB = new Set(b.toLowerCase().split(/\W+/).filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) if (tokensB.has(t)) intersection += 1;
  return intersection / Math.max(tokensA.size, tokensB.size);
}

export function amountsConsistent(amounts: number[]): boolean {
  const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
  return amounts.every((a) => Math.abs(a - avg) <= Math.abs(avg) * 0.05);
}

const RHYTHMS: [ContractInterval, number, number][] = [
  ["monthly", 25, 36],
  ["quarterly", 80, 100],
  ["yearly", 350, 380],
];
/** Eine ausgefallene oder doppelte Zahlung macht aus einer Miete keine Zufallsreihe. */
const MIN_REGULAR = 0.6;

/** Der Rhythmus zählt, nicht der Durchschnitt: Käufe nach 3 und nach 57 Tagen sind kein Monatsvertrag. */
export function intervalOf(dates: string[]): ContractInterval {
  const sorted = [...new Set(dates)].sort();
  const gaps = sorted.slice(1).map((date, i) => (Date.parse(date) - Date.parse(sorted[i])) / 86_400_000);
  if (gaps.length === 0) return "irregular";
  const fits = RHYTHMS.find(([, min, max]) => gaps.filter((gap) => gap >= min && gap <= max).length / gaps.length >= MIN_REGULAR);
  return fits?.[0] ?? "irregular";
}

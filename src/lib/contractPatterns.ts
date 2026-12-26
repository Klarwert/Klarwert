import type { ContractInterval } from "@/db/types";
import { realCounterparty, type PayeeText } from "@/lib/merchant-match";
import { payeeName } from "@/lib/payeeName";
import { normalizeCounterparty, normalizeString } from "@/lib/stringNormalization";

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

/** Derselbe Absender, auch wenn die Bank ihn mal groß, mal mit „GmbH“ schreibt. */
export const senderKey = (counterparty: string): string => normalizeCounterparty(payeeName(counterparty)) || normalizeString(counterparty);

/** Bei PayPal und Co. zählt der Laden dahinter, soweit er bekannt ist. */
export const senderOf = (tx: PayeeText): string => senderKey(realCounterparty(tx));

/** Klingt der Zweck wie beim letzten Mal? Nummern und Daten ändern sich immer und zählen nicht. */
export function similarPurpose(a: string | null, b: string | null): boolean {
  const [first, second] = [a, b].map((text) => normalizeString(text ?? "").replace(/\S*\d\S*/g, " ").trim());
  return (!first && !second) || tokenOverlap(first, second) >= 0.5;
}

/** Mit dieser Toleranz (Spalte `amount_tolerance_percent`) schwankt der Betrag wie bei Gehalt oder Strom. Dann zählt der Absender. */
export const VARYING_TOLERANCE = 100;
export const FIXED_TOLERANCE = 5;

interface ExpectedAmount {
  current_amount_cents: number;
  amount_tolerance_percent: number;
}

export const isVarying = (contract: Pick<ExpectedAmount, "amount_tolerance_percent">): boolean => contract.amount_tolerance_percent >= VARYING_TOLERANCE;

/** Schwankende Beträge dürfen nach oben beliebig abweichen (Weihnachtsgeld). Viel weniger ist etwas anderes (Reisekosten vom Arbeitgeber). */
export function amountFits(cents: number, contract: ExpectedAmount): boolean {
  const usual = contract.current_amount_cents;
  if (Math.sign(cents) !== Math.sign(usual)) return false;
  if (isVarying(contract)) return Math.abs(cents) >= Math.abs(usual) / 2;
  return Math.abs(cents - usual) <= (Math.abs(usual) * Math.max(FIXED_TOLERANCE, contract.amount_tolerance_percent)) / 100;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export interface PatternBooking {
  booking_date: string;
  amount_cents: number;
}

const newestFirst = <T extends PatternBooking>(bookings: T[]): T[] => [...bookings].sort((a, b) => b.booking_date.localeCompare(a.booking_date));

const RECENT = 6;

const DAY_MS = 86_400_000;
/** Liegen Zahlungen dichter beieinander als dieser Teil des Rhythmus, gehört eine davon nicht dazu. */
const TOO_CLOSE = 0.5;
/** Passiert das öfter als bei jeder fünften, sind es zwei Verträge mit derselben Firma: Kfz und Hausrat, Strom und Gas. */
const MAX_CROWDED = 0.2;

/** Der übliche Betrag der letzten Zeit. Ein einzelnes Weihnachtsgeld verschiebt ihn nicht. */
export const usualAmount = (bookings: PatternBooking[]): number => median(newestFirst(bookings).slice(0, RECENT).map((b) => b.amount_cents));

/**
 * Buchungen eines Absenders in einer Richtung: Kommt das Geld in festem Rhythmus, auch wenn der Betrag schwankt?
 * Kleine Beträge dazwischen zählen nicht mit.
 */
export function regularSeries<T extends PatternBooking>(bookings: T[]): { series: T[]; interval: ContractInterval } | null {
  const largest = new Map<string, number>();
  for (const { booking_date, amount_cents } of bookings) {
    const month = booking_date.slice(0, 7);
    largest.set(month, Math.max(largest.get(month) ?? 0, Math.abs(amount_cents)));
  }
  if (largest.size < 2) return null;
  const usual = median([...largest.values()]);
  const large = newestFirst(bookings.filter((b) => Math.abs(b.amount_cents) >= usual / 2)).reverse();
  const interval = intervalOf(large.map((b) => b.booking_date));
  if (interval === "irregular") return null;

  const minDays = (RHYTHMS.find(([name]) => name === interval)?.[1] ?? 0) * TOO_CLOSE;
  const distance = (b: T) => Math.abs(Math.abs(b.amount_cents) - usual);
  const extra = new Set<T>();
  let previous: T | undefined;
  for (const booking of large) {
    if (previous && (Date.parse(booking.booking_date) - Date.parse(previous.booking_date)) / DAY_MS < minDays) {
      // Abschlag und Nachzahlung im selben Monat: Der übliche Betrag bleibt.
      const odd = distance(booking) < distance(previous) ? previous : booking;
      extra.add(odd);
      if (odd === booking) continue;
    }
    previous = booking;
  }
  if (extra.size > large.length * MAX_CROWDED) return null;
  return { series: bookings.filter((b) => large.includes(b) && !extra.has(b)), interval };
}

/** Ein neuer Preis, der dann bleibt, ist kein Schwanken. Einnahmen dürfen sich immer ändern. */
export function amountVaries(bookings: PatternBooking[]): boolean {
  const amounts = newestFirst(bookings).map((b) => b.amount_cents);
  if (amountsConsistent(amounts)) return false;
  const changes = amounts.slice(1).filter((cents, i) => !amountsConsistent([cents, amounts[i]])).length;
  return amounts[0] > 0 || amounts.length / (changes + 1) < 3;
}

/** Welche Buchungen desselben Absenders gehören zu dieser einen? Alle, wenn sie einen Rhythmus ergeben, sonst nur gleich hohe. */
export function bookingsLike<T extends PatternBooking>(seed: T, sameSender: T[]): T[] {
  const regular = regularSeries(sameSender);
  if (regular?.series.includes(seed)) return regular.series;
  return sameSender.filter((b) => amountFits(b.amount_cents, { current_amount_cents: seed.amount_cents, amount_tolerance_percent: FIXED_TOLERANCE }));
}

/** Was im Vertrag steht: bei schwankenden Beträgen der übliche, sonst der letzte. */
export function contractAmount(bookings: PatternBooking[]): { cents: number; varies: boolean } {
  const varies = amountVaries(bookings);
  return { varies, cents: varies ? usualAmount(bookings) : newestFirst(bookings)[0].amount_cents };
}

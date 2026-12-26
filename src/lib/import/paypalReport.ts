import { parseDateWithFormat } from "@/lib/dates";
import { isParsableDate } from "@/lib/import/detect";
import { findNotBooked, normalizeHeader } from "@/lib/import/heuristics";
import type { ParsedFile } from "@/lib/import/parseFile";
import { parseAmountWithFormat } from "@/lib/money";
import type { PaymentDetail } from "@/lib/paymentDetails";

/** Liest den Aktivitätsbericht von PayPal. Dort steht, wer hinter einer Zahlung steckt. */

const COLUMNS = {
  date: ["datum", "date"],
  time: ["uhrzeit", "time"],
  name: ["name"],
  type: ["typ", "type", "beschreibung", "description"],
  currency: ["waehrung", "currency"],
  gross: ["brutto", "gross"],
  code: ["transaktionscode", "transaction id"],
  item: ["artikelbezeichnung", "item title"],
  reference: ["zugehoeriger transaktionscode", "reference txn id"],
} as const;

type Column = keyof typeof COLUMNS;

function findColumns(headers: string[]): Partial<Record<Column, number>> {
  const names = headers.map(normalizeHeader);
  const entries = Object.entries(COLUMNS).flatMap(([column, candidates]) => {
    const index = candidates.map((candidate) => names.indexOf(candidate)).find((i) => i !== -1);
    return index === undefined ? [] : [[column, index] as const];
  });
  return Object.fromEntries(entries);
}

export function isPaypalReport(headers: string[]): boolean {
  const columns = findColumns(headers);
  return (["date", "name", "gross", "code", "currency"] as const).every((column) => columns[column] !== undefined);
}

/** Zeilen, in denen PayPal nur Geld hin- und herschiebt oder vormerkt */
const INTERNAL = /autorisierung|authori[sz]ation|einbehalt|\bhold\b|umrechnung|conversion|abbuchung|withdrawal/i;
const REFUND = /r(ü|ue)ckzahl|erstatt|r(ü|ue)ckbuchung|refund|reversal/i;
const CONVERSION = /umrechnung|conversion/i;

/** Einkäufe und Erstattungen in der Währung des Kontos. Bei fremder Währung zählt der umgerechnete Betrag. */
export function readPaypalReport({ headers, rows, detected }: ParsedFile, currency: string): PaymentDetail[] {
  const columns = findColumns(headers);
  const isNotBooked = findNotBooked(headers);
  const value = (row: string[], column: Column) => (row[columns[column] ?? -1] ?? "").trim();
  const cents = (row: string[]) => parseAmountWithFormat(value(row, "gross"), detected.decimalFormat);
  const booked = rows.filter((row) => !isNotBooked(row) && isParsableDate(value(row, "date")) && value(row, "gross") !== "");

  const converted = (payment: string[]): number | null => {
    const sign = Math.sign(cents(payment));
    const row = booked.find(
      (r) =>
        CONVERSION.test(value(r, "type")) &&
        value(r, "currency") === currency &&
        Math.sign(cents(r)) === sign &&
        (value(r, "reference") !== "" ? value(r, "reference") === value(payment, "code") : value(r, "date") === value(payment, "date") && value(r, "time") === value(payment, "time")),
    );
    return row ? cents(row) : null;
  };

  return booked.flatMap((row) => {
    const [name, code, type] = [value(row, "name"), value(row, "code"), value(row, "type")];
    if (!name || !code || INTERNAL.test(type)) return [];
    // Geld von Freunden oder vom eigenen Konto ist kein Einkauf.
    if (cents(row) === 0 || (cents(row) > 0 && !REFUND.test(type))) return [];
    const amountCents = value(row, "currency") === currency ? cents(row) : converted(row);
    if (amountCents === null) return [];
    return [{ code, paidOn: parseDateWithFormat(value(row, "date"), detected.dateFormat), amountCents, name, item: value(row, "item") || null }];
  });
}

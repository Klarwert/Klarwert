import { format } from "date-fns";
import i18n from "@/i18n";

/**
 * Kalendertag eines Zeitpunkts in der Zeitzone des Nutzers. Nicht `toISOString()` verwenden: das
 * rechnet in UTC, östlich von Greenwich würde aus der lokalen Mitternacht der Vortag.
 */
export function toIsoDate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** Zeitpunkt aus der Datenbank. SQLites `datetime('now')` liefert UTC ohne es dazuzuschreiben. */
export function parseTimestamp(timestamp: string): Date {
  return new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(timestamp) || timestamp.length === 10 ? timestamp : `${timestamp.replace(" ", "T")}Z`);
}

/** Kalendertag eines gespeicherten Zeitpunkts, wie der Nutzer ihn erlebt hat. */
export function timestampToIsoDate(timestamp: string): string {
  return toIsoDate(parseTimestamp(timestamp));
}

/** Uhrzeit in der gewählten Sprache: „18:05“ auf Deutsch, „6:05 PM“ auf Englisch. */
export function formatTime(date: Date): string {
  return format(date, i18n.language === "en" ? "h:mm a" : "HH:mm");
}

/** Uhrzeit eines gespeicherten Zeitpunkts in der gewählten Sprache */
export function timestampToTime(timestamp: string): string {
  return formatTime(parseTimestamp(timestamp));
}

/** ISO-Datum (yyyy-MM-dd) für "heute", zur Validierung "Datum ≤ heute" u. Ä. */
export function todayIso(): string {
  return toIsoDate(new Date());
}

export function isIsoDateOnOrBeforeToday(iso: string): boolean {
  return iso <= todayIso();
}

const DE_DATE = /^(\d{2})\.(\d{2})\.(\d{2,4})$/;

/** Parst ein deutsches Datum (dd.MM.yyyy oder dd.MM.yy) in ISO (yyyy-MM-dd). */
export function parseGermanDateToIso(input: string): string {
  const match = DE_DATE.exec(input.trim());
  if (!match) {
    throw new Error(`Ungültiges Datum: "${input}"`);
  }
  const [, day, month, yearRaw] = match;
  const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
  return `${year}-${month}-${day}`;
}

/** Parst ein ISO-Datum (yyyy-MM-dd) unverändert (Passthrough mit Validierung). */
export function parseIsoDate(input: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    throw new Error(`Ungültiges ISO-Datum: "${input}"`);
  }
  return input.trim();
}

const LOCAL_DATE = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/;

/**
 * Datum aus einer Importdatei, eine Uhrzeit dahinter wird ignoriert. `format` entscheidet nur, ob
 * bei Schrägstrichen der Monat vorn steht. Ein Datum, das es nicht gibt, ist ein Fehler.
 */
export function parseDateWithFormat(input: string, format: string): string {
  const text = input.trim();
  let iso = /^\d{4}-\d{2}-\d{2}(?!\d)/.exec(text)?.[0];
  const local = LOCAL_DATE.exec(text);
  if (!iso && local) {
    const [first, second] = [local[1].padStart(2, "0"), local[2].padStart(2, "0")];
    const [day, month] = format === "MM/dd/yyyy" ? [second, first] : [first, second];
    iso = `${local[3].length === 2 ? `20${local[3]}` : local[3]}-${month}-${day}`;
  }
  const date = new Date(`${iso}T00:00:00Z`);
  if (!iso || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(iso)) throw new Error(`Ungültiges Datum: "${input}"`);
  return iso;
}

/** Tag vor dem übergebenen ISO-Datum (für Anker-Datum: Vortag der ältesten Buchung). */
export function isoDayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export type DisplayDateFormat = "dd.MM.yyyy" | "dd.MM.yy" | "dd/MM/yyyy" | "MM/dd/yyyy" | "yyyy-MM-dd";

/**
 * Formats an ISO date (yyyy-MM-dd) for display using an explicit format token, independent of the
 * UI language - the date-format setting and the language setting are orthogonal (a German-speaking
 * user might still prefer yyyy-MM-dd, an English-speaking one dd.MM.yyyy).
 */
export function formatDate(iso: string, format: DisplayDateFormat = "dd.MM.yyyy"): string {
  if (!iso || iso.length < 10) return iso;
  const [year, month, day] = iso.slice(0, 10).split("-");
  switch (format) {
    case "yyyy-MM-dd":
      return `${year}-${month}-${day}`;
    case "dd.MM.yy":
      return `${day}.${month}.${year.slice(2)}`;
    case "dd/MM/yyyy":
      return `${day}/${month}/${year}`;
    case "MM/dd/yyyy":
      return `${month}/${day}/${year}`;
    case "dd.MM.yyyy":
    default:
      return `${day}.${month}.${year}`;
  }
}
/**
 * Locale-abhängiger Wochenstart: Montag (DE, ISO-Standard) oder Sonntag (US).
 * Gibt 0 für Sonntag, 1 für Montag zurück (entspricht Date.getDay()-Wochentag).
 */
export function getWeekStartDay(): 0 | 1 {
  return i18n.language === "en" ? 0 : 1;
}

/**
 * Locale-abhängige Namens-/Kategorien-Sortierung über `localeCompare`.
 * Verhindert falsch einsortierte Umlaute (ä/ö/ü) im DE-Kontext.
 */
export function localeSortCompare(a: string, b: string): number {
  const locale = i18n.language === "en" ? "en-US" : "de-DE";
  return a.localeCompare(b, locale, { sensitivity: "base" });
}

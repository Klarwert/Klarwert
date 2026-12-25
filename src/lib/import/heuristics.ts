import { isNumericAmount, isParsableDate } from "@/lib/import/detect";
import type { ColumnRole } from "@/lib/import/bankProfiles";

/**
 * Übliche Spaltennamen in Kontoauszügen, bessere zuerst. So klappt der Import auch bei Banken, für
 * die es keine eigene Vorlage gibt. Umlaute stehen aufgelöst da (siehe `normalize`).
 */
const COLUMN_NAMES: [ColumnRole, string[]][] = [
  ["date", ["buchungstag", "buchungsdatum", "booking date", "buchung", "datum des abschlusses", "completed date", "datum", "date", "transaktionsdatum", "belegdatum"]],
  ["value_date", ["wertstellung", "wertstellungsdatum", "wertstellung (valuta)", "valutadatum", "valuta", "value date", "interest date", "wert"]],
  ["amount", ["betrag", "betrag (€)", "betrag (eur)", "betrag in eur", "amount (eur)", "amount", "umsatz in eur", "umsatz", "netto", "net", "payment amount"]],
  ["counterparty_outgoing", ["zahlungsempfaenger*in"]],
  ["counterparty_incoming", ["zahlungspflichtige*r"]],
  ["counterparty", ["beguenstigter/zahlungspflichtiger", "beguenstigter / auftraggeber", "beguenstigter/auftraggeber", "auftraggeber/empfaenger", "empfaenger/auftraggeber", "auftraggeber / empfaenger", "empfaenger / auftraggeber", "auftraggeber oder empfaenger", "sender / empfaenger", "name zahlungsbeteiligter", "zahlungsempfaenger", "partner name", "payee", "counterparty name", "name", "counterparty", "empfaenger"]],
  ["purpose", ["verwendungszweck", "zweck", "payment reference", "reference", "betreff", "artikelbezeichnung", "buchungstext", "beschreibung", "description"]],
  ["external_id", ["transaktions-id", "transaktionscode", "transaction id", "transaction_id", "transferwise id"]],
  ["transaction_type", ["umsatzart", "umsatztyp", "transaktionstyp", "transaktionsart", "buchungstext", "vorgang", "typ", "type", "art"]],
  ["recipient_iban", ["iban", "kontonummer/iban", "iban / kontonummer", "iban zahlungsbeteiligter", "partner iban", "iban beguenstigter/auftraggeber", "counterparty iban"]],
  ["recipient_bic", ["bic", "bic (swift-code)", "bic (swift-code) zahlungsbeteiligter"]],
  ["bank_category", ["kategorie", "category", "analyse-hauptkategorie"]],
  ["bank_subcategory", ["unterkategorie", "analyse-unterkategorie"]],
  ["bank_account_label", ["kontoname", "account name", "name referenzkonto"]],
];

/** Hier steht der Händler in der Beschreibung, eine eigene Spalte für ihn fehlt. */
const DESCRIPTION_NAMES = ["beschreibung", "description"];

export const normalizeHeader = (header: string): string =>
  header
    .replace(/^\uFEFF/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");

type Roles = Partial<Record<ColumnRole, number>>;

/** Sagt schon die Kopfzeile, was wo steht? Datum, Betrag und ein Text zur Buchung müssen dabei sein. */
export const isAccountHeader = (headers: string[]): boolean => isComplete(rolesByName(headers));

const isComplete = (roles: Roles) =>
  roles.date !== undefined &&
  roles.amount !== undefined &&
  (roles.purpose !== undefined || roles.counterparty !== undefined || roles.counterparty_outgoing !== undefined);

function rolesByName(headers: string[], fits: (role: ColumnRole, column: number) => boolean = () => true): Roles {
  const names = headers.map(normalizeHeader);
  const roles: Roles = {};
  const used = new Set<number>();
  const take = (role: ColumnRole, candidates: string[]) => {
    for (const candidate of candidates) {
      const column = names.findIndex((name, i) => name === candidate && !used.has(i) && fits(role, i));
      if (column === -1) continue;
      roles[role] = column;
      used.add(column);
      return;
    }
  };
  // Commerzbank: „Sender“ und „Empfänger“ sind zwei Spalten, eine davon ist man selbst.
  if (names.includes("sender") && names.includes("empfaenger")) {
    take("counterparty_incoming", ["sender"]);
    take("counterparty_outgoing", ["empfaenger"]);
  }
  for (const [role, candidates] of COLUMN_NAMES) {
    if (role === "counterparty" && roles.counterparty_outgoing !== undefined) continue;
    if (role === "purpose" && roles.counterparty === undefined && roles.counterparty_outgoing === undefined) {
      take("counterparty", DESCRIPTION_NAMES);
    }
    if (roles[role] === undefined) take(role, candidates);
  }
  return roles;
}

const share = (rows: string[][], column: number, test: (value: string) => boolean) => {
  const values = rows.map((r) => (r[column] ?? "").trim()).filter((v) => v !== "");
  return values.length === 0 ? 0 : values.filter(test).length / values.length;
};

/** Ordnet Spalten nach ihrem Namen zu, was fehlt nach dem Inhalt. `certain` = der Name war eindeutig. */
export function guessColumnRoles(headers: string[], rows: string[][]): { roles: Roles; certain: boolean } {
  const roles = rolesByName(headers, (role, column) => {
    if (role === "date") return share(rows, column, isParsableDate) > 0;
    if (role === "amount") return share(rows, column, isNumericAmount) > 0;
    // „Wert“ ist bei der einen Bank ein Datum, bei der anderen ein Betrag.
    if (role === "value_date") return share(rows, column, isParsableDate) > 0.5;
    return true;
  });
  const certain = isComplete(roles);
  if (certain) return { roles, certain };

  const used = new Set(Object.values(roles));
  const bestColumn = (score: (column: number) => number, minimum: number): number | undefined => {
    let best: number | undefined;
    let bestScore = minimum;
    for (let column = 0; column < headers.length; column += 1) {
      const value = used.has(column) ? 0 : score(column);
      if (value > bestScore) {
        best = column;
        bestScore = value;
      }
    }
    if (best !== undefined) used.add(best);
    return best;
  };
  const averageLength = (column: number) => rows.reduce((sum, r) => sum + (r[column] ?? "").length, 0) / Math.max(rows.length, 1);

  roles.date ??= bestColumn((c) => share(rows, c, isParsableDate), 0.5);
  roles.amount ??= bestColumn((c) => share(rows, c, isNumericAmount), 0.5);
  roles.purpose ??= bestColumn(averageLength, 0);
  if (roles.counterparty_outgoing === undefined) roles.counterparty ??= bestColumn(averageLength, 0);
  for (const role of Object.keys(roles) as ColumnRole[]) if (roles[role] === undefined) delete roles[role];
  return { roles, certain };
}

/** Vorgemerkte und zurückgenommene Umsätze: Die endgültige Buchung steht später in der Datei. */
const NOT_BOOKED = /vorgemerkt|pending|ausstehend|r(ü|ue)ckg(ä|ae)ngig|reverted|declined|abgelehnt|storniert/i;

export function findNotBooked(headers: string[]): (row: string[]) => boolean {
  const columns = headers.map(normalizeHeader).flatMap((name, i) => (["status", "info", "state", "zustand"].includes(name) ? [i] : []));
  return (row) => columns.some((column) => NOT_BOOKED.test(row[column] ?? ""));
}

/**
 * Kreditkarten führen Ausgaben oft ohne Minus. Sicher ist es bei American Express, sonst spricht es
 * dafür, wenn auf einer Kreditkarte die meisten Beträge positiv sind.
 */
export function hasInvertedAmounts(headers: string[], amounts: string[], isCreditCard: boolean): boolean {
  if (headers.map(normalizeHeader).includes("erscheint auf ihrer abrechnung als")) return true;
  const values = amounts.filter((v) => v.trim() !== "");
  return isCreditCard && values.length > 0 && values.filter((v) => !v.includes("-")).length / values.length > 0.6;
}

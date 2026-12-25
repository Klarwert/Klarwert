import type { DepotTransactionType } from "@/db/types";
import { cleanText, toCents } from "@/lib/sync/providers/shared";
import type { SyncDepotTransaction } from "@/lib/sync/types";

/**
 * Liest Umsatzdateien von Brokern, Kryptobörsen und Depot-Programmen, ohne jeden Anbieter einzeln zu
 * kennen: Die Spalten werden an ihren üblichen Namen erkannt, die Kopfzeile darf weiter unten stehen.
 *
 * Ob ein Betrag Gebühren schon enthält, ist überall anders. Deshalb wird er mit Stück mal Kurs
 * verglichen, statt sich auf eine Annahme zu verlassen. Was nicht sicher erkannt wird, landet in
 * `skipped` und wird angezeigt.
 */

type Field = "date" | "type" | "isin" | "name" | "shares" | "price" | "amount" | "gross" | "fee" | "tax" | "currency" | "id" | "status" | "note";

/** Bekannte Spaltennamen je Angabe, bessere zuerst. */
const COLUMN_NAMES: Record<Field, string[]> = {
  date: ["ausführung datum", "date", "datum", "tradedate", "trade date", "handelstag", "handelsdatum", "schlusstag", "buchtag", "buchungstag", "buchungsdatum", "datetime", "timestamp", "utc_time"],
  type: ["type", "typ", "art", "buy/sell", "richtung", "transaction type", "transaktionstyp", "transaktionsart", "umsatzart", "vorgang", "geschäftsart", "buchungsinformationen", "action"],
  isin: ["isin", "identifier", "symbol", "ticker-symbol", "asset"],
  name: ["wertpapiername", "holdingname", "produkt", "product", "bezeichnung", "wertpapier", "wertpapierbezeichnung", "name", "security", "fondsname", "description", "beschreibung"],
  shares: ["anzahl ausgeführt", "stück", "shares", "anzahl", "menge", "quantity", "nominal", "stück/nominal", "stücke", "anteile", "amount asset", "quantity transacted", "units"],
  price: ["ausführung kurs", "kurs", "price", "preis", "ausführungskurs", "tradeprice", "rücknahmepreis", "anteilspreis", "asset market price", "price at transaction", "quote price"],
  amount: ["gesamt eur", "gesamtbetrag", "endbetrag", "betrag", "amount", "amount (eur)", "betrag (eur)", "betrag in eur", "wert", "amount fiat", "total (inclusive of fees and/or spread)", "total"],
  gross: ["wert eur", "kurswert", "bruttobetrag", "trademoney", "subtotal"],
  fee: ["gebühren", "gebühr", "fee", "fees", "transaktionsgebühren und/oder fremdkosten eur", "transaktionsgebühren", "ibcommission", "provision", "fee amount", "fees and/or spread", "mindermengenzuschlag", "kosten"],
  tax: ["steuern", "steuer", "tax", "taxes", "tax fiat"],
  currency: ["buchungswährung", "währung", "currency", "fiat", "currencyprimary", "price currency", "kurswertwährung", "kurswährung"],
  id: ["transaction_id", "transaction id", "reference", "referenz", "id", "txid", "order-id", "transaktions-id"],
  status: ["status"],
  note: ["notiz", "note", "notes", "kommentar"],
};

/** Dateien, in denen eine Spalte anders heißt, als sie gemeint ist. */
const SPECIAL_LAYOUTS: { columns: string[]; fields: Partial<Record<Field, string>> }[] = [
  { columns: ["received / paid amount", "quote price"], fields: { isin: "currency", shares: "amount", price: "quote price", amount: "received / paid amount", currency: "received / paid currency" } },
];

/** Reihenfolge zählt: „Verkauf“ enthält „Kauf“, „Steuererstattung“ enthält „Steuer“. */
const TYPE_WORDS: [RegExp, DepotTransactionType | "ignore"][] = [
  [/split/, "split"],
  [/auslieferung|transfer[ _]?out|delivery out|umbuchung \(ausgang\)|depotabgang/, "transfer_out"],
  [/einlieferung|transfer[ _]?in|delivery in|umbuchung \(eingang\)|depotzugang/, "transfer_in"],
  [/verk[aä]uf|\bsell\b|\bsold\b|rücknahme|\bsld\b/, "sell"],
  [/k[aä]uf|\bbuy\b|bought|savings.?plan|sparplan|purchase|zeichnung|wiederanlage|\bbot\b/, "buy"],
  [/dividend|ausschüttung|distribution|\bertr[aä]g|fondsertr|coupon|kupon/, "dividend"],
  [/staking|reward|airdrop|\bbonus\b/, "transfer_in"],
  [/zins|interest/, "interest"],
  [/steuer|\btax/, "tax"],
  [/gebühr|entgelt|\bfees?\b|provision/, "fee"],
  [/einlage|entnahme|einzahlung|auszahlung|deposit|withdrawal|überweisung|übertrag|umbuchung|transfer|cash/, "ignore"],
];

const NOT_EXECUTED = /cancel|storn|gestrichen|reject|abgelehnt|expired|abgelaufen|pending|offen|open|fail/;

export interface DepotCsvResult {
  transactions: SyncDepotTransaction[];
  /** Nicht übernommene Zeilen mit Grund */
  skipped: { reason: "type" | "security" | "currency" | "incomplete"; label: string; count: number }[];
  firstDate: string | null;
  lastDate: string | null;
}

const normalize = (header: string) => header.replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim().toLowerCase();

function mapColumns(row: string[]): Map<Field, number> {
  const headers = row.map(normalize);
  const columns = new Map<Field, number>();
  const special = SPECIAL_LAYOUTS.find((l) => l.columns.every((c) => headers.includes(c)));
  for (const [field, names] of Object.entries(COLUMN_NAMES) as [Field, string[]][]) {
    const name = special?.fields[field] ?? names.find((n) => headers.includes(n));
    if (name) columns.set(field, headers.indexOf(name));
  }
  return columns;
}

const MAX_HEADER_ROW = 30;

/** Kopfzeile = erste Zeile, die Datum, Wertpapier und Stückzahl benennt. */
function findHeader(grid: string[][]): { index: number; columns: Map<Field, number> } | null {
  for (let index = 0; index < Math.min(grid.length, MAX_HEADER_ROW); index += 1) {
    const columns = mapColumns(grid[index]);
    if (columns.has("date") && columns.has("isin") && columns.has("shares") && (columns.has("price") || columns.has("amount") || columns.has("gross"))) {
      return { index, columns };
    }
  }
  return null;
}

export const isDepotFile = (grid: string[][]): boolean => findHeader(grid) !== null;

type DecimalStyle = "," | ".";

/** Hinter dem Dezimalzeichen stehen selten genau drei Ziffern, hinter dem Tausenderzeichen immer. */
function detectDecimalStyle(cells: string[]): DecimalStyle {
  let votes = 0;
  for (const cell of cells) {
    const match = /([.,])(\d+)\D*$/.exec(cell);
    if (match && (match[2].length !== 3 || /^\D*0[.,]/.test(cell))) votes += match[1] === "," ? 1 : -1;
  }
  return votes >= 0 ? "," : ".";
}

function readNumber(text: string, style: DecimalStyle): number {
  if (/^-?\d+(\.\d+)?e-?\d+$/i.test(text)) return Number(text);
  const digits = text.replace(/[^\d,.-]/g, "");
  const comma = digits.lastIndexOf(",");
  const dot = digits.lastIndexOf(".");
  // Stehen beide Zeichen im Text, ist das hintere das Dezimalzeichen, egal was sonst üblich ist.
  const decimal = comma !== -1 && dot !== -1 ? (comma > dot ? "," : ".") : style;
  const clean = decimal === "," ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  const value = Number(clean);
  return clean !== "" && Number.isFinite(value) ? value : 0;
}

/** Tag vor Monat, außer ein Wert über 12 beweist das Gegenteil. */
function usesMonthFirst(values: string[]): boolean {
  return values.some((v) => {
    const match = /^(\d{1,2})\/(\d{1,2})\/\d{2,4}/.exec(v);
    return match !== null && Number(match[2]) > 12;
  });
}

function readDate(text: string, monthFirst: boolean): string | null {
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(text);
  const local = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/.exec(text);
  let parts: [string, string, string] | null = null;
  if (iso) parts = [iso[1], iso[2], iso[3]];
  else if (local) {
    const [day, month] = monthFirst && text.includes("/") ? [local[2], local[1]] : [local[1], local[2]];
    parts = [local[3].length === 2 ? `20${local[3]}` : local[3], month.padStart(2, "0"), day.padStart(2, "0")];
  }
  if (!parts) return null;
  const date = parts.join("-");
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
}

function readType(text: string, shares: number): DepotTransactionType | "ignore" | null {
  const word = text.toLowerCase();
  const known = TYPE_WORDS.find(([pattern]) => pattern.test(word))?.[1];
  if (known) return known;
  if (word === "k" || word === "b") return "buy";
  if (word === "v" || word === "s") return "sell";
  // Ohne Angabe der Art sagt das Vorzeichen der Stückzahl, ob gekauft oder verkauft wurde.
  return word === "" && shares !== 0 ? (shares > 0 ? "buy" : "sell") : null;
}

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
const SYMBOL = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;

/** Weicht der Betrag höchstens so weit ab, gilt er als gleich. Kurse sind oft gerundet. */
const isClose = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.0005);

/** Geldfluss in Euro einschließlich Gebühren und Steuern, immer positiv. */
function cashFlow(type: DepotTransactionType, gross: number, amount: number, fee: number, tax: number): number {
  const isPurchase = type === "buy" || type === "transfer_in";
  const net = isPurchase ? gross + fee + tax : gross - fee - tax;
  if (amount === 0) return net;
  if (gross > 0 && isClose(amount, gross)) return net;
  return amount;
}

export function parseDepotCsv(grid: string[][], currency = "EUR"): DepotCsvResult | null {
  const header = findHeader(grid);
  if (!header) return null;
  const { columns } = header;
  const rows = grid.slice(header.index + 1).filter((r) => r.some((c) => c.trim() !== ""));
  const cell = (row: string[], field: Field) => (row[columns.get(field) ?? -1] ?? "").trim();
  const numeric = (["shares", "price", "amount", "gross", "fee", "tax"] as Field[]).filter((f) => columns.has(f));
  const style = detectDecimalStyle(rows.flatMap((r) => numeric.map((f) => cell(r, f))));
  const monthFirst = usesMonthFirst(rows.map((r) => cell(r, "date")));

  // Eine Order kann mehrere Zeilen haben. Mehrfache Kennungen taugen nicht zum Erkennen von Dubletten.
  const idCount = new Map<string, number>();
  for (const row of rows) idCount.set(cell(row, "id"), (idCount.get(cell(row, "id")) ?? 0) + 1);

  const transactions: SyncDepotTransaction[] = [];
  const skipped = new Map<string, DepotCsvResult["skipped"][number]>();
  const skip = (reason: DepotCsvResult["skipped"][number]["reason"], label: string) => {
    const key = `${reason}|${label}`;
    const entry = skipped.get(key) ?? { reason, label, count: 0 };
    entry.count += 1;
    skipped.set(key, entry);
  };

  for (const row of rows) {
    if (NOT_EXECUTED.test(cell(row, "status").toLowerCase())) continue;
    const date = readDate(cell(row, "date"), monthFirst);
    const signedShares = readNumber(cell(row, "shares"), style);
    const typeText = cell(row, "type");
    const id = cell(row, "isin").toUpperCase();
    const isIsin = ISIN.test(id);
    let type = readType(typeText, signedShares);
    // Geldbewegungen gehören zum Konto. „Security transfer“ mit Stückzahl ist dagegen ein Depotübertrag.
    if (type === "ignore" && isIsin && signedShares !== 0) type = signedShares > 0 ? "transfer_in" : "transfer_out";
    if (type === "ignore" || (type === "interest" && !isIsin)) continue;
    if (!date) {
      // Summenzeilen und Fußnoten haben kein Datum.
      if (typeText && signedShares !== 0) skip("incomplete", typeText);
      continue;
    }
    if (!type || type === "split") {
      skip("type", typeText || "?");
      continue;
    }

    const isSymbol = !isIsin && SYMBOL.test(id) && !/^(EUR|USD|CHF|GBP)$/.test(id);
    const needsSecurity = type !== "interest" && type !== "fee" && type !== "tax";
    const name = cleanText(cell(row, "name")) ?? id;
    if (needsSecurity && !isIsin && !isSymbol) {
      // Einzahlungen bei Kryptobörsen haben als „Wertpapier“ den Euro.
      if (id === "" || id === "-") skip("security", name || typeText);
      continue;
    }

    const rowCurrency = cell(row, "currency").toUpperCase();
    if (/^[A-Z]{3}$/.test(rowCurrency) && rowCurrency !== currency) {
      skip("currency", rowCurrency);
      continue;
    }

    const shares = Math.abs(signedShares);
    const moves = type === "buy" || type === "sell" || type === "transfer_in" || type === "transfer_out";
    if (moves && shares === 0) {
      skip("incomplete", name);
      continue;
    }
    const fee = Math.abs(readNumber(cell(row, "fee"), style));
    const tax = Math.abs(readNumber(cell(row, "tax"), style));
    const price = Math.abs(readNumber(cell(row, "price"), style));
    const rawAmount = readNumber(cell(row, "amount"), style);
    const gross = Math.abs(readNumber(cell(row, "gross"), style)) || shares * price;
    const flow = cashFlow(type, gross, Math.abs(rawAmount), fee, tax);
    if (flow === 0 && type !== "transfer_in" && type !== "transfer_out") {
      skip("incomplete", name);
      continue;
    }
    const outgoing = type === "buy" || type === "transfer_in" || ((type === "fee" || type === "tax") && !/erstattung|refund/i.test(typeText));
    const externalId = cell(row, "id");

    transactions.push({
      externalId: externalId && idCount.get(externalId) === 1 ? externalId : null,
      date,
      type,
      isin: isIsin || isSymbol ? id : null,
      name,
      shares: moves ? shares : 0,
      amountCents: toCents(outgoing ? -flow : flow),
      feeCents: type === "fee" ? 0 : toCents(fee),
      taxCents: type === "tax" ? 0 : toCents(tax),
      currency,
      ...(isSymbol ? { assetClass: "crypto" as const } : {}),
    });
  }

  transactions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    transactions,
    skipped: [...skipped.values()].sort((a, b) => b.count - a.count),
    firstDate: transactions[0]?.date ?? null,
    lastDate: transactions[transactions.length - 1]?.date ?? null,
  };
}

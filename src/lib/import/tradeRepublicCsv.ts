import Papa from "papaparse";
import type { AssetClass, DepotKind } from "@/db/types";
import { cleanText, dropClearingIbans, firstValidDate, toCents } from "@/lib/sync/providers/shared";
import { splitTransferText } from "@/lib/payeeName";
import type { SyncCashTransaction, SyncDepotTransaction } from "@/lib/sync/types";

/**
 * Offizieller Transaktionsexport von Trade Republic (App: Profil > Kontoauszüge > Transaktionsexport).
 *
 * Eine Datei enthält Verrechnungskonto und Depot zugleich. Geldfluss einer Zeile ist
 * `amount + fee + tax`, Gebühren und Steuern sind bereits negativ. Spalten werden nach Namen
 * gelesen, weil es ältere Fassungen mit anderer Reihenfolge und Semikolon gibt.
 */

export interface TradeRepublicExport {
  cash: SyncCashTransaction[];
  depot: SyncDepotTransaction[];
  /** Summe aller Geldflüsse: der Kontostand, sofern der gesamte Zeitraum exportiert wurde */
  cashTotalCents: number;
  firstDate: string | null;
  lastDate: string | null;
  /** Vorgänge, die Thesarium nicht sicher zuordnen kann, mit Anzahl */
  unknown: { label: string; count: number }[];
}

const REQUIRED = ["date", "category", "type", "amount", "transaction_id", "currency"];

export function isTradeRepublicExport(headers: string[]): boolean {
  const names = new Set(headers.map(normalizeHeader));
  return REQUIRED.every((h) => names.has(h));
}

const normalizeHeader = (h: string) => h.replace(/^\uFEFF/, "").trim().toLowerCase();

const ASSET_CLASSES: Record<string, AssetClass> = {
  STOCK: "stock",
  FUND: "etf",
  CRYPTO: "crypto",
  BOND: "bond",
  PRIVATE_FUND: "fund",
};

const DISTRIBUTIONS = new Set(["DIVIDEND", "DISTRIBUTION", "DIVIDEND_EQUIVALENT_PAYMENT", "LIQUIDATION_DIVIDEND"]);
const TAXES = new Set(["EARNINGS", "TAX_OPTIMIZATION", "PRE_DETERMINED_TAX_BASE", "SEC_ACCOUNT", "TAX"]);
/** Rückzahlungen: das Geld steht in der einen Zeile, der Abgang der Stücke in einer anderen. */
const PAYOUTS = new Set(["FINAL_MATURITY", "TILG", "EARLY_REDEMPTION", "LIQUIDATION_PROCEEDS", "REDEMPTION"]);
const PAYOUT_MAX_DAYS = 10;

interface Row {
  id: string;
  date: string;
  category: string;
  type: string;
  symbol: string | null;
  name: string;
  assetClass: AssetClass | undefined;
  shares: number;
  price: number;
  cashCents: number;
  feeCents: number;
  taxCents: number;
  currency: string;
  counterparty: string;
  iban: string | null;
  description: string | null;
}

const number = (value: string | undefined) => {
  const parsed = Number((value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

function readRow(raw: Record<string, string>): Row | null {
  const date = firstValidDate(raw.date, raw.datetime);
  if (!date || !raw.type) return null;
  const fee = number(raw.fee);
  const tax = number(raw.tax);
  const description = cleanText(raw.description);
  const name = cleanText(raw.name);
  const transfer = splitTransferText(description);
  return {
    id: raw.transaction_id,
    date,
    category: (raw.category ?? "").toUpperCase(),
    type: raw.type.toUpperCase(),
    symbol: cleanText(raw.symbol),
    name: name ?? cleanText(raw.symbol) ?? "",
    assetClass: ASSET_CLASSES[(raw.asset_class ?? "").toUpperCase()],
    shares: number(raw.shares),
    price: number(raw.price),
    cashCents: toCents(number(raw.amount) + fee + tax),
    feeCents: toCents(-fee),
    taxCents: toCents(-tax),
    currency: raw.currency || "EUR",
    counterparty: cleanText(raw.counterparty_name) ?? transfer?.name ?? name ?? description ?? raw.type,
    iban: cleanText(raw.counterparty_iban) ?? transfer?.iban ?? null,
    description,
  };
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Kartenzahlungen, Überweisungen und Gehalt gehören nicht zum Depot, auch wenn sie in derselben Datei stehen. */
function depotKindOf(row: Row): DepotKind | undefined {
  if (row.category === "TRADING" || row.type.startsWith("PRIVATE_MARKET_") || PAYOUTS.has(row.type)) return row.cashCents < 0 ? "buy" : "sell";
  if (DISTRIBUTIONS.has(row.type)) return "dividend";
  if (row.type === "INTEREST_PAYMENT") return row.symbol ? "dividend" : "interest";
  if (TAXES.has(row.type)) return "tax";
  return undefined;
}

export function parseTradeRepublicCsv(text: string): TradeRepublicExport {
  const { data } = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: true,
    transformHeader: normalizeHeader,
  });
  const rows = data.map(readRow).filter((r): r is Row => r !== null);
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const depot: SyncDepotTransaction[] = [];
  const unknown = new Map<string, number>();
  const done = new Set<Row>();
  const markUnknown = (row: Row) => {
    const label = `${row.category} / ${row.type}`;
    unknown.set(label, (unknown.get(label) ?? 0) + 1);
  };
  const add = (row: Row, type: SyncDepotTransaction["type"], amountCents: number, shares = Math.abs(row.shares)) => {
    done.add(row);
    depot.push({
      externalId: row.id || null,
      date: row.date,
      type,
      isin: row.symbol,
      name: row.name,
      shares,
      amountCents,
      feeCents: row.feeCents,
      taxCents: row.taxCents,
      currency: row.currency,
      assetClass: row.assetClass,
    });
  };

  // Stornierte Käufe heben sich mit dem ursprünglichen Kauf auf.
  for (const cancelled of rows.filter((r) => r.type === "BUY_CANCELLED")) {
    done.add(cancelled);
    const original = rows.find(
      (r) => r.type === "BUY" && !done.has(r) && r.symbol === cancelled.symbol && Math.abs(Math.abs(r.shares) - Math.abs(cancelled.shares)) < 1e-9,
    );
    if (original) done.add(original);
    else markUnknown(cancelled);
  }

  // Rückzahlungen mit dem passenden Abgang der Stücke zu einem Verkauf verbinden.
  for (const payout of rows.filter((r) => r.category === "CASH" && PAYOUTS.has(r.type) && r.symbol)) {
    const removal = rows.find(
      (r) => r.category !== "CASH" && r.shares < 0 && !done.has(r) && r.symbol === payout.symbol && r.type !== "SELL" && days(r.date, payout.date) <= PAYOUT_MAX_DAYS,
    );
    if (!removal) {
      markUnknown(payout);
      continue;
    }
    done.add(removal);
    add(payout, "sell", payout.cashCents, Math.abs(removal.shares));
  }

  for (const row of rows) {
    if (done.has(row)) continue;
    const isTrade = row.category === "TRADING" || row.type.startsWith("PRIVATE_MARKET_");
    if (isTrade && row.symbol && row.shares !== 0) {
      if (row.type.endsWith("BUY")) add(row, "buy", row.cashCents);
      else if (row.type.endsWith("SELL")) add(row, "sell", row.cashCents);
      else markUnknown(row);
    } else if (row.category === "CORPORATE_ACTION" && row.type === "SPLIT" && row.symbol) {
      add(row, "split", 0, row.shares);
    } else if ((row.category === "CORPORATE_ACTION" || row.category === "DELIVERY") && row.symbol && row.shares !== 0) {
      const value = toCents(Math.abs(row.shares) * row.price);
      add(row, row.shares > 0 ? "transfer_in" : "transfer_out", row.shares > 0 ? -value : value);
    } else if (row.category === "CASH") {
      if (row.symbol && (DISTRIBUTIONS.has(row.type) || row.type === "INTEREST_PAYMENT")) add(row, "dividend", row.cashCents, 0);
      else if (row.symbol && TAXES.has(row.type)) add(row, "tax", row.cashCents, 0);
    } else if (row.cashCents !== 0 || row.shares !== 0) {
      markUnknown(row);
    }
  }

  const cash = rows
    .filter((r) => r.cashCents !== 0)
    .map(
      (r): SyncCashTransaction => ({
        syncId: r.id || null,
        bookingDate: r.date,
        valueDate: null,
        amountCents: r.cashCents,
        counterparty: r.type === "INTEREST_PAYMENT" && !r.symbol ? "Trade Republic Zinsen" : r.counterparty,
        counterpartyIban: r.iban,
        purpose: r.description,
        depotKind: depotKindOf(r),
      }),
    );

  return {
    cash: dropClearingIbans(cash),
    depot: depot.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    cashTotalCents: cash.reduce((sum, r) => sum + r.amountCents, 0),
    firstDate: rows[0]?.date ?? null,
    lastDate: rows[rows.length - 1]?.date ?? null,
    unknown: [...unknown].map(([label, count]) => ({ label, count })),
  };
}

import { toUnitPriceCents } from "@/lib/money";
import { bankErrorDetail } from "@/lib/personalData";
import { z } from "zod";
import type { AssetClass, DepotKind } from "@/db/types";
import { todayIso } from "@/lib/dates";
import { scalableCli, type CliOutput, type ScalableCommand } from "../native";
import {
  SyncError,
  type SyncAccount,
  type SyncAccountData,
  type SyncCashTransaction,
  type SyncDepotPosition,
  type SyncDepotTransaction,
} from "../types";
import { Amount, cleanText, firstValidDate, parseShape, toCents } from "./shared";

/**
 * Scalable Capital: offizielles Kommandozeilenprogramm `sc` mit JSON-Ausgabe.
 * https://github.com/ScalableCapital/scalable-cli
 *
 * Der native Teil (src-tauri/src/scalable.rs) kennt nur fünf Lesebefehle. Die Anmeldung bleibt beim
 * Nutzer im Terminal (`sc login --local-read-only`), Thesarium sieht keine Zugangsdaten.
 */

const MAX_PAGES = 200;

export const SCALABLE_INSTALL_COMMANDS = [
  "brew tap ScalableCapital/tap",
  "brew trust --formula ScalableCapital/tap/scalable-cli",
  "brew install scalable-cli",
];
/** Fertige Installationspakete, für den Mac ohne Homebrew */
export const SCALABLE_DOWNLOAD_URL = "https://github.com/ScalableCapital/scalable-cli/releases/latest";
export const SCALABLE_WEB_URL = "https://de.scalable.capital/login";
/** Unter Windows gehört der Name `sc` schon der Dienststeuerung. */
export const scalableLoginCommand = (system: "mac" | "windows" | "linux") =>
  `${system === "windows" ? "scalable-cli.exe" : "sc"} login --local-read-only`;

const ErrorSchema = z.object({ error: z.object({ code: z.string(), message: z.string().nullish() }) });

export function parseCliOutput(output: CliOutput): Record<string, unknown> {
  let json: unknown;
  try {
    json = JSON.parse(output.stdout);
  } catch {
    // Unter Linux heißt auch eine Tabellenkalkulation `sc`: keine JSON-Antwort heißt nicht installiert.
    throw new SyncError(output.exit_code === 20 ? "session_expired" : "not_installed", `Exit ${output.exit_code}`);
  }
  const failure = ErrorSchema.safeParse(json);
  if (failure.success) {
    const { code, message } = failure.data.error;
    const detail = bankErrorDetail(`Exit ${output.exit_code}`, code);
    if (output.exit_code === 20) throw new SyncError("session_expired", detail);
    if (/rate|too_many|429/i.test(`${code} ${message ?? ""}`)) throw new SyncError("rate_limited", detail);
    if (output.exit_code === 30) throw new SyncError("bank_unavailable", detail);
    throw new SyncError("unexpected", detail);
  }
  return parseShape(z.object({ data: z.record(z.string(), z.unknown()) }), json, "Scalable").data;
}

const ResultSchema = z.object({ portfolio_id: z.string().nullish(), result: z.record(z.string(), z.unknown()) });

async function broker(command: ScalableCommand, cursors?: { cursor?: string | null; cryptoCursor?: string | null }) {
  const data = parseShape(ResultSchema, parseCliOutput(await scalableCli(command, cursors)), command);
  const nested = data.result.portfolio_id;
  return { portfolioId: data.portfolio_id ?? (typeof nested === "string" ? nested : "standard"), result: data.result };
}

export interface ScalableStatus {
  /** Ist das Programm so angemeldet, dass es selbst keine Orders mehr annimmt? */
  localReadOnly: boolean;
}

export async function checkScalable(): Promise<ScalableStatus> {
  const data = parseCliOutput(await scalableCli("whoami"));
  const session = z.object({ session: z.object({ local_read_only: z.boolean().nullish() }).nullish() }).safeParse(data);
  return { localReadOnly: session.success && session.data.session?.local_read_only === true };
}

export async function listScalableAccounts(): Promise<SyncAccount[]> {
  const { portfolioId } = await broker("cash");
  return [
    { externalId: `${portfolioId}:depot`, name: "Scalable Depot", iban: null, kind: "depot", currency: "EUR" },
    { externalId: `${portfolioId}:cash`, name: "Scalable Verrechnungskonto", iban: null, kind: "cash", currency: "EUR" },
  ];
}

export async function fetchScalable(wanted: { externalId: string; kind: "cash" | "depot" }[]): Promise<SyncAccountData[]> {
  const { portfolioId, result: cash } = await broker("cash");
  const { cashTransactions, depotTransactions } = await fetchTransactions();
  const result: SyncAccountData[] = [];
  for (const { externalId, kind } of wanted) {
    if (externalId !== `${portfolioId}:${kind}`) {
      throw new SyncError("no_accounts", "In der Scalable-App ist gerade ein anderes Portfolio ausgewählt");
    }
    if (kind === "cash") {
      const { cash_balance } = parseShape(z.object({ cash_balance: Amount.nullish() }), cash, "Guthaben");
      result.push({
        externalId,
        balance: cash_balance === null || cash_balance === undefined ? null : { cents: toCents(cash_balance), date: todayIso() },
        transactions: cashTransactions,
        positions: null,
        depotTransactions: [],
      });
    } else {
      const { result: holdings } = await broker("holdings");
      result.push({ externalId, balance: null, transactions: [], positions: mapHoldings(holdings), depotTransactions });
    }
  }
  return result;
}

async function fetchTransactions() {
  const items: unknown[] = [];
  const cryptoItems: unknown[] = [];
  let cursor: string | null = null;
  let cryptoCursor: string | null = null;
  let securitiesDone = false;
  let cryptoDone = false;
  for (let page = 0; page < MAX_PAGES && !(securitiesDone && cryptoDone); page += 1) {
    const { result } = await broker("transactions", { cursor, cryptoCursor });
    const data: z.infer<typeof PageSchema> = parseShape(PageSchema, result, "Buchungen");
    if (!securitiesDone) items.push(...data.items);
    if (!cryptoDone) cryptoItems.push(...(data.crypto?.items ?? []));
    cursor = data.cursor ?? cursor;
    cryptoCursor = data.crypto?.cursor ?? cryptoCursor;
    securitiesDone ||= !data.cursor;
    cryptoDone ||= !data.crypto?.cursor;
  }
  if (!securitiesDone || !cryptoDone) throw new SyncError("unexpected", "Scalable liefert endlos weitere Seiten");
  return mapScalableTransactions(items, cryptoItems);
}

// --- Antwortformate ----------------------------------------------------------------

const PageSchema = z.object({
  cursor: z.string().nullish(),
  items: z.array(z.unknown()).default([]),
  crypto: z.object({ cursor: z.string().nullish(), items: z.array(z.unknown()).default([]) }).nullish(),
});

const TransactionSchema = z.object({
  id: z.string(),
  currency: z.string().nullish(),
  status: z.string().nullish(),
  is_cancellation: z.boolean().nullish(),
  last_event_datetime: z.string().nullish(),
  description: z.string().nullish(),
  isin: z.string().nullish(),
  related_isin: z.string().nullish(),
  ticker: z.string().nullish(),
  side: z.string().nullish(),
  quantity: Amount.nullish(),
  coin_quantity: Amount.nullish(),
  amount: Amount.nullish(),
  cash_transaction_type: z.string().nullish(),
  non_trade_security_transaction_type: z.string().nullish(),
});

const HoldingSchema = z.object({
  isin: z.string(),
  name: z.string().nullish(),
  security_type: z.string().nullish(),
  quantity: Amount.nullish(),
  fifo_price: Amount.nullish(),
  valuation: Amount.nullish(),
  valuation_currency: z.string().nullish(),
  quote_timestamp_utc: z.string().nullish(),
});

const CryptoSchema = z.object({
  ticker: z.string(),
  name: z.string().nullish(),
  position: z.object({ filled: Amount.nullish() }).nullish(),
});

// --- Übersetzung -------------------------------------------------------------------

function assetClassOf(type: string | null | undefined): AssetClass {
  const t = (type ?? "").toUpperCase();
  if (t.includes("ETF")) return "etf";
  if (t.includes("ETC") || t.includes("COMMODIT")) return "commodity";
  if (t.includes("STOCK") || t.includes("EQUITY") || t.includes("SHARE")) return "stock";
  if (t.includes("BOND")) return "bond";
  if (t.includes("FUND")) return "fund";
  if (t.includes("CRYPTO")) return "crypto";
  return "other";
}

export function mapHoldings(result: Record<string, unknown>): SyncDepotPosition[] {
  const data = parseShape(
    z.object({ items: z.array(HoldingSchema), crypto_items: z.array(CryptoSchema).nullish() }),
    result,
    "Bestand",
  );
  const positions: SyncDepotPosition[] = [];
  for (const h of data.items) {
    const shares = h.quantity ?? 0;
    if (shares <= 0) continue;
    const inEur = (h.valuation_currency ?? "EUR") === "EUR";
    positions.push({
      isin: h.isin,
      name: cleanText(h.name) ?? h.isin,
      shares,
      purchasePriceCents: h.fifo_price == null ? null : toUnitPriceCents(h.fifo_price),
      priceCents: h.valuation == null || !inEur ? null : toUnitPriceCents(h.valuation / shares),
      priceDate: firstValidDate(h.quote_timestamp_utc),
      currency: "EUR",
      assetClass: assetClassOf(h.security_type),
    });
  }
  for (const c of data.crypto_items ?? []) {
    const shares = c.position?.filled ?? 0;
    if (shares <= 0) continue;
    positions.push({
      isin: c.ticker,
      name: cleanText(c.name) ?? c.ticker,
      shares,
      purchasePriceCents: null,
      priceCents: null,
      priceDate: null,
      currency: "EUR",
      assetClass: "crypto",
    });
  }
  return positions;
}

/** Nicht ausgeführte Aufträge und Stornos sind keine Buchungen. */
const NOT_BOOKED = /CANCEL|REJECT|PENDING|OPEN|EXPIRED|CREATED|FAILED|REQUESTED/i;
const OUTGOING_CASH = new Set(["WITHDRAWAL", "FEE", "TAX", "CASH_TRANSFER_OUT"]);

const CASH_LABELS: Record<string, string> = {
  DEPOSIT: "Einzahlung",
  WITHDRAWAL: "Auszahlung",
  DISTRIBUTION: "Ausschüttung",
  FEE: "Gebühr",
  INTEREST: "Zinsen",
  TAX: "Steuer",
  TAX_RETURN: "Steuererstattung",
};

const CASH_KINDS: Record<string, DepotKind> = {
  DEPOSIT: "deposit",
  WITHDRAWAL: "withdrawal",
  DISTRIBUTION: "dividend",
  FEE: "fee",
  INTEREST: "interest",
  TAX: "tax",
  TAX_RETURN: "tax",
};

export function mapScalableTransactions(items: unknown[], cryptoItems: unknown[]) {
  const cashTransactions: SyncCashTransaction[] = [];
  const depotTransactions: SyncDepotTransaction[] = [];

  const add = (raw: unknown, isCrypto: boolean) => {
    const tx = parseShape(TransactionSchema, raw, "Buchung");
    const date = firstValidDate(tx.last_event_datetime);
    if (!date || tx.is_cancellation || NOT_BOOKED.test(tx.status ?? "")) return;
    const name = cleanText(tx.description) ?? tx.isin ?? tx.ticker ?? "Scalable Capital";
    const amount = tx.amount == null ? 0 : toCents(tx.amount);
    const isin = tx.isin ?? tx.ticker ?? null;
    const shares = Math.abs(tx.quantity ?? tx.coin_quantity ?? 0);
    const cash = (amountCents: number, counterparty: string, depotKind: DepotKind | undefined) => {
      if (amountCents === 0) return;
      cashTransactions.push({
        syncId: tx.id,
        bookingDate: date,
        valueDate: null,
        amountCents,
        counterparty,
        counterpartyIban: null,
        purpose: cleanText(tx.description),
        depotKind,
      });
    };
    const depot = (type: SyncDepotTransaction["type"], amountCents: number, count: number, security: string | null) =>
      depotTransactions.push({
        externalId: tx.id,
        date,
        type,
        isin: security,
        name,
        shares: count,
        amountCents,
        feeCents: 0,
        taxCents: 0,
        currency: tx.currency ?? "EUR",
        assetClass: isCrypto ? "crypto" : undefined,
      });

    if (tx.cash_transaction_type) {
      const kind = tx.cash_transaction_type.toUpperCase();
      const signed = amount < 0 || !OUTGOING_CASH.has(kind) ? amount : -amount;
      cash(signed, CASH_LABELS[kind] ? `Scalable ${CASH_LABELS[kind]}` : name, CASH_KINDS[kind]);
      if (kind === "DISTRIBUTION" && tx.related_isin) depot("dividend", signed, 0, tx.related_isin);
    } else if (tx.side === "BUY" || tx.side === "SELL") {
      if (!isin || shares === 0) return;
      const signed = tx.side === "BUY" ? -Math.abs(amount) : Math.abs(amount);
      depot(tx.side === "BUY" ? "buy" : "sell", signed, shares, isin);
      cash(signed, name, tx.side === "BUY" ? "buy" : "sell");
    } else if (tx.non_trade_security_transaction_type) {
      if (!isin || shares === 0) return;
      const outgoing = /OUT/.test(tx.non_trade_security_transaction_type.toUpperCase()) || (tx.quantity ?? 0) < 0;
      depot(outgoing ? "transfer_out" : "transfer_in", outgoing ? Math.abs(amount) : -Math.abs(amount), shares, isin);
    }
  };

  for (const item of items) add(item, false);
  for (const item of cryptoItems) add(item, true);
  return { cashTransactions, depotTransactions };
}

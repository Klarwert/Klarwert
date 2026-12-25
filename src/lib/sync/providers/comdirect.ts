import { toUnitPriceCents } from "@/lib/money";
import { z } from "zod";
import { todayIso } from "@/lib/dates";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { addDays } from "@/lib/portfolio/performance";
import { httpRequest, parseJson, type HttpRequest, type HttpResponse } from "../native";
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
 * comdirect: offizielle Schnittstelle der Bank für eigene Konten.
 *
 * Vorsicht bei der Anmeldung: fünf TAN-Anforderungen ohne richtige TAN sperren das Online-Banking.
 * Deshalb startet eine Anmeldung nur auf Klick, wird nie von selbst wiederholt, und nach
 * `MAX_OPEN_TANS` unbestätigten Anforderungen ist Schluss (Zähler überlebt einen Neustart).
 */

const BASE = "https://api.comdirect.de";
const PAGE_SIZE = 500;
const MAX_ENTRIES = 100_000;
const OVERLAP_DAYS = 30;
const DEPOT_HISTORY_DAYS = 3650;
export const MAX_OPEN_TANS = 3;
const PUSH_POLL_MS = 3000;
const PUSH_TIMEOUT_MS = 60_000;

export interface ComdirectCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
}

export interface TanChallenge {
  type: "push" | "photo" | "sms" | "app";
  /** photoTAN: Bild als Base64-PNG, mobileTAN: Rufnummer */
  challenge: string | null;
}

/** Liefert die eingegebene TAN, null bei Abbruch. Bei Push nur Anzeige, das Ergebnis zählt nicht. */
export type TanHandler = (challenge: TanChallenge, signal: AbortSignal) => Promise<string | null>;

const TokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().nullish(), expires_in: z.number().nullish() });

const TanInfoSchema = z.object({
  id: z.string(),
  typ: z.string(),
  challenge: z.string().nullish(),
  link: z.object({ href: z.string() }).nullish(),
});

function toError(response: HttpResponse): SyncError {
  const detail = `HTTP ${response.status} ${response.body.slice(0, 300)}`.trim();
  if (response.status === 429) return new SyncError("rate_limited", detail);
  if (response.status >= 500) return new SyncError("bank_unavailable", detail);
  if (response.status === 401) return new SyncError("session_expired", detail);
  return new SyncError("unexpected", detail);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function resetOpenTans(): Promise<void> {
  await setSetting("comdirect_open_tans", "0");
}

export class ComdirectClient {
  private token = "";
  private readonly sessionId = crypto.randomUUID().replace(/-/g, "");
  private requestCounter = Math.floor(Math.random() * 1_000_000);

  private constructor(private readonly credentials: ComdirectCredentials) {}

  /** Meldet an, bestätigt per TAN und liefert einen Zugang für die folgenden Abrufe. */
  static async login(credentials: ComdirectCredentials, pin: string, onTan: TanHandler): Promise<ComdirectClient> {
    if (Number(await getSetting("comdirect_open_tans")) >= MAX_OPEN_TANS) throw new SyncError("tan_locked");
    const client = new ComdirectClient(credentials);

    await client.requestToken({ grant_type: "password", username: credentials.username, password: pin });
    const sessions = parseShape(
      z.array(z.object({ identifier: z.string() })).min(1),
      parseJson(await client.api("GET", "/api/session/clients/user/v1/sessions")),
      "Sitzung",
    );
    await client.confirmSession(sessions[0].identifier, onTan);
    await client.requestToken({ grant_type: "cd_secondary", token: client.token });
    return client;
  }

  private async requestToken(fields: Record<string, string>): Promise<void> {
    const response = await httpRequest({
      method: "POST",
      url: `${BASE}/oauth/token`,
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: this.credentials.clientId,
        client_secret: this.credentials.clientSecret,
        ...fields,
      }).toString(),
    });
    if (response.status === 400 || response.status === 401) throw new SyncError("invalid_credentials", `HTTP ${response.status}`);
    if (response.status !== 200) throw toError(response);
    this.token = parseShape(TokenSchema, parseJson(response), "Anmeldung").access_token;
  }

  private async api(method: HttpRequest["method"], path: string, body?: unknown, headers: Record<string, string> = {}): Promise<HttpResponse> {
    this.requestCounter += 1;
    const response = await httpRequest({
      method,
      url: `${BASE}${path}`,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json",
        "x-http-request-info": JSON.stringify({
          clientRequestId: { sessionId: this.sessionId, requestId: String(this.requestCounter).padStart(9, "0").slice(-9) },
        }),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status < 200 || response.status >= 300) throw toError(response);
    return response;
  }

  private async confirmSession(identifier: string, onTan: TanHandler): Promise<void> {
    const path = `/api/session/clients/user/v1/sessions/${identifier}`;
    const body = { identifier, sessionTanActive: true, activated2FA: true };

    // Zählen, bevor die TAN angefordert wird: auch ein Absturz danach muss mitzählen.
    const open = Number(await getSetting("comdirect_open_tans"));
    await setSetting("comdirect_open_tans", String(open + 1));

    const response = await this.api("POST", `${path}/validate`, body);
    const header = response.headers["x-once-authentication-info"];
    if (!header) throw new SyncError("unexpected", "comdirect hat keine TAN-Abfrage geliefert");
    const info = parseShape(TanInfoSchema, JSON.parse(header), "TAN-Abfrage");

    const headers: Record<string, string> = { "x-once-authentication-info": JSON.stringify({ id: info.id }) };
    if (info.typ === "P_TAN_PUSH") {
      await this.waitForPush(info.link?.href, onTan);
    } else {
      const type = info.typ === "M_TAN" ? "sms" : info.typ === "P_TAN" ? "photo" : "app";
      const tan = await onTan({ type, challenge: info.challenge ?? null }, new AbortController().signal);
      if (!tan) throw new SyncError("login_cancelled");
      headers["x-once-authentication"] = tan.trim();
    }

    try {
      await this.api("PATCH", path, body, headers);
    } catch (e) {
      throw e instanceof SyncError && e.code === "unexpected" ? new SyncError("login_failed", e.technicalDetail) : e;
    }
    await resetOpenTans();
  }

  /** Fragt nur den Stand der Freigabe ab. Die Sitzung selbst wird erst nach der Freigabe aktiviert. */
  private async waitForPush(href: string | undefined, onTan: TanHandler): Promise<void> {
    if (!href?.startsWith("/")) throw new SyncError("unexpected", "Adresse für die Push-Freigabe fehlt");
    const dialog = new AbortController();
    let cancelled = false;
    void onTan({ type: "push", challenge: null }, dialog.signal).then((answer) => {
      if (answer === null && !dialog.signal.aborted) cancelled = true;
    });
    try {
      const deadline = Date.now() + PUSH_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await wait(PUSH_POLL_MS);
        if (cancelled) throw new SyncError("login_cancelled");
        const { status } = parseShape(z.object({ status: z.string() }), parseJson(await this.api("GET", href)), "Push-Freigabe");
        if (status === "AUTHENTICATED") return;
        if (status !== "PENDING") throw new SyncError("login_cancelled", status);
      }
      throw new SyncError("tan_timeout");
    } finally {
      dialog.abort();
    }
  }

  private async getAll<T extends z.ZodType>(path: string, query: Record<string, string>, schema: T): Promise<z.infer<T>[]> {
    const values: z.infer<T>[] = [];
    const page = z.object({ paging: z.object({ matches: z.number().nullish() }).nullish(), values: z.array(schema) });
    for (let first = 0; first < MAX_ENTRIES; first += PAGE_SIZE) {
      const params = new URLSearchParams({ ...query, "paging-first": String(first), "paging-count": String(PAGE_SIZE) });
      const data = parseShape(page, parseJson(await this.api("GET", `${path}?${params.toString()}`)), path.split("/").pop() ?? path);
      values.push(...data.values);
      if (data.values.length < PAGE_SIZE || values.length >= (data.paging?.matches ?? Number.POSITIVE_INFINITY)) return values;
    }
    throw new SyncError("unexpected", "comdirect liefert endlos weitere Seiten");
  }

  private async get<T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T>[]> {
    const data = parseJson(await this.api("GET", path));
    return parseShape(z.object({ values: z.array(schema) }), data, path.split("?")[0]).values;
  }

  private balances() {
    return this.get("/api/banking/clients/user/v2/accounts/balances", BalanceSchema);
  }

  async listAccounts(): Promise<SyncAccount[]> {
    const cash = (await this.balances()).map(
      (b): SyncAccount => ({
        externalId: b.accountId,
        name: cleanText(b.account?.accountType?.text) ?? "Konto",
        iban: b.account?.iban ?? null,
        kind: "cash",
        currency: b.account?.currency ?? "EUR",
      }),
    );
    const depots = (await this.get("/api/brokerage/clients/user/v3/depots", DepotSchema)).map(
      (d): SyncAccount => ({ externalId: d.depotId, name: `Depot ${d.depotDisplayId ?? ""}`.trim(), iban: null, kind: "depot", currency: "EUR" }),
    );
    return [...cash, ...depots];
  }

  async fetchAccounts(wanted: { externalId: string; kind: "cash" | "depot"; since: string | null }[]): Promise<SyncAccountData[]> {
    const today = todayIso();
    const balances = wanted.some((w) => w.kind === "cash") ? await this.balances() : [];
    const result: SyncAccountData[] = [];
    for (const { externalId, kind, since } of wanted) {
      if (kind === "cash") {
        const balance = balances.find((b) => b.accountId === externalId);
        if (!balance) throw new SyncError("no_accounts", "Das Konto wird von comdirect nicht mehr geliefert");
        const rows = await this.getAll(
          `/api/banking/v1/accounts/${externalId}/transactions`,
          { transactionState: "BOOKED" },
          TransactionSchema,
        );
        const from = since ? addDays(since, -OVERLAP_DAYS) : null;
        result.push({
          externalId,
          balance: balance.balance ? { cents: toCents(balance.balance.value), date: today } : null,
          transactions: rows
            .map(mapComdirectTransaction)
            .filter((t): t is SyncCashTransaction => t !== null && (!from || t.bookingDate >= from)),
          positions: null,
          depotTransactions: [],
        });
      } else {
        const positions = await this.get(`/api/brokerage/v3/depots/${externalId}/positions?with-attr=instrument`, PositionSchema);
        const from = since ? addDays(since, -OVERLAP_DAYS) : addDays(today, -DEPOT_HISTORY_DAYS);
        const rows = await this.get(`/api/brokerage/v3/depots/${externalId}/transactions?min-bookingDate=${from}`, DepotTransactionSchema);
        result.push({
          externalId,
          balance: null,
          transactions: [],
          positions: positions.map(mapPosition).filter((p): p is SyncDepotPosition => p !== null),
          depotTransactions: rows.map(mapDepotTransaction).filter((t): t is SyncDepotTransaction => t !== null),
        });
      }
    }
    return result;
  }

  /** Meldet den Zugang bei comdirect ab. Schlägt das fehl, läuft er nach zehn Minuten von selbst ab. */
  async logout(): Promise<void> {
    await httpRequest({ method: "DELETE", url: `${BASE}/oauth/revoke`, headers: { Authorization: `Bearer ${this.token}` } }).catch(() => undefined);
  }
}

// --- Antwortformate ----------------------------------------------------------------

const Money = z.object({ value: Amount, unit: z.string().nullish() }).nullish();
const PersonSchema = z.object({ holderName: z.string().nullish(), iban: z.string().nullish() }).nullish();
const InstrumentSchema = z.object({ isin: z.string().nullish(), wkn: z.string().nullish(), name: z.string().nullish() }).nullish();

const BalanceSchema = z.object({
  accountId: z.string(),
  account: z
    .object({ iban: z.string().nullish(), currency: z.string().nullish(), accountType: z.object({ text: z.string().nullish() }).nullish() })
    .nullish(),
  balance: Money,
});

const DepotSchema = z.object({ depotId: z.string(), depotDisplayId: z.string().nullish() });

const TransactionSchema = z.object({
  reference: z.string().nullish(),
  bookingStatus: z.string().nullish(),
  bookingDate: z.string().nullish(),
  valutaDate: z.string().nullish(),
  amount: Money,
  remitter: PersonSchema,
  creditor: PersonSchema,
  debtor: PersonSchema,
  deptor: PersonSchema,
  transactionType: z.object({ key: z.string().nullish(), text: z.string().nullish() }).nullish(),
  remittanceInfo: z.string().nullish(),
});

const PositionSchema = z.object({
  wkn: z.string().nullish(),
  quantity: Money,
  purchasePrice: Money,
  currentPrice: z.object({ price: Money, priceDateTime: z.string().nullish() }).nullish(),
  currentValue: Money,
  instrument: InstrumentSchema,
});

const DepotTransactionSchema = z.object({
  transactionId: z.string().nullish(),
  bookingStatus: z.string().nullish(),
  bookingDate: z.string().nullish(),
  businessDate: z.string().nullish(),
  quantity: Money,
  instrument: InstrumentSchema,
  executionPrice: Money,
  transactionValue: Money,
  transactionDirection: z.string().nullish(),
  transactionType: z.string().nullish(),
});

// --- Übersetzung -------------------------------------------------------------------

/**
 * Der Verwendungszweck kommt in Blöcken zu 37 Zeichen: zwei Ziffern Zeilennummer und 35 Zeichen Text,
 * kurze Zeilen sind mit Leerzeichen aufgefüllt. Volle Zeilen laufen mitten im Wort weiter.
 */
export function decodeRemittanceInfo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!/^01/.test(raw)) return cleanText(raw);
  const lines: string[] = [];
  for (let i = 0; i < raw.length; i += 37) {
    const block = raw.slice(i, i + 37);
    if (!/^\d{2}/.test(block)) return cleanText(raw);
    lines.push(block.slice(2));
  }
  return cleanText(lines.join(""));
}

export function mapComdirectTransaction(tx: z.infer<typeof TransactionSchema>): SyncCashTransaction | null {
  const bookingDate = firstValidDate(tx.bookingDate, tx.valutaDate);
  if (!tx.amount || !bookingDate || (tx.bookingStatus && tx.bookingStatus !== "BOOKED")) return null;
  const amountCents = toCents(tx.amount.value);
  const other = amountCents < 0 ? (tx.creditor ?? tx.remitter) : (tx.remitter ?? tx.debtor ?? tx.deptor);
  const purpose = decodeRemittanceInfo(tx.remittanceInfo);
  const type = cleanText(tx.transactionType?.text);
  const isSecurities = /wertpapier|securit/i.test(`${tx.transactionType?.key ?? ""} ${type ?? ""}`);
  const isIncome = /ertr|dividend|aussch|zins/i.test(purpose ?? "");
  return {
    syncId: tx.reference || null,
    bookingDate,
    valueDate: firstValidDate(tx.valutaDate),
    amountCents,
    counterparty: cleanText(other?.holderName) ?? purpose?.slice(0, 80) ?? type ?? "Unbekannt",
    counterpartyIban: other?.iban ?? null,
    purpose,
    excludeFromStats: isSecurities && !isIncome,
  };
}

function mapPosition(p: z.infer<typeof PositionSchema>): SyncDepotPosition | null {
  const isin = p.instrument?.isin ?? p.instrument?.wkn ?? p.wkn;
  const shares = p.quantity?.value ?? 0;
  if (!isin || shares <= 0) return null;
  // Der Gesamtwert ist immer in Euro, der Einzelkurs je nach Börsenplatz nicht.
  const valueInEur = p.currentValue && (p.currentValue.unit ?? "EUR") === "EUR" ? p.currentValue.value : null;
  const purchase = p.purchasePrice && (p.purchasePrice.unit ?? "EUR") === "EUR" ? p.purchasePrice.value : null;
  return {
    isin,
    name: cleanText(p.instrument?.name) ?? isin,
    shares,
    purchasePriceCents: purchase === null ? null : toUnitPriceCents(purchase),
    priceCents: valueInEur === null ? null : toUnitPriceCents(valueInEur / shares),
    priceDate: firstValidDate(p.currentPrice?.priceDateTime),
    currency: "EUR",
  };
}

function mapDepotTransaction(tx: z.infer<typeof DepotTransactionSchema>): SyncDepotTransaction | null {
  const date = firstValidDate(tx.businessDate, tx.bookingDate);
  const isin = tx.instrument?.isin ?? tx.instrument?.wkn;
  const shares = Math.abs(tx.quantity?.value ?? 0);
  if (!date || !isin || shares === 0 || (tx.bookingStatus && tx.bookingStatus !== "BOOKED")) return null;

  const incoming = tx.transactionDirection === "IN";
  const type =
    tx.transactionType === "BUY" ? "buy" : tx.transactionType === "SELL" ? "sell" : incoming ? "transfer_in" : "transfer_out";
  const value = Math.abs(toCents(tx.transactionValue?.value ?? 0));
  const price = tx.executionPrice && (tx.executionPrice.unit ?? "EUR") === "EUR" ? tx.executionPrice.value : null;
  const gross = price === null ? null : Math.round(price * shares * 100);
  return {
    externalId: tx.transactionId || null,
    date,
    type,
    isin,
    name: cleanText(tx.instrument?.name) ?? isin,
    shares,
    amountCents: type === "sell" || type === "transfer_out" ? value : -value,
    // Die Bank nennt keine Gebühren, sie stecken im Gesamtwert. Beim Verkauf auch Steuern, daher nur beim Kauf ableitbar.
    feeCents: type === "buy" && gross !== null ? Math.max(0, value - gross) : 0,
    taxCents: 0,
    currency: "EUR",
  };
}

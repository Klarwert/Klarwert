import { z } from "zod";
import { todayIso } from "@/lib/dates";
import { bankErrorDetail } from "@/lib/personalData";
import { addDays } from "@/lib/portfolio/performance";
import { httpRequest, parseJson, type HttpRequest, type HttpResponse } from "../native";
import type { EnableBankingAccess } from "../vault";
import { SyncError, type SyncAccount, type SyncAccountData, type SyncBalance, type SyncCashTransaction } from "../types";
import { Amount, cleanText, dropClearingIbans, firstValidDate, parseShape, toCents } from "./shared";

/**
 * Enable Banking: lizenzierter Kontoinformationsdienst (PSD2), für den Zugriff auf eigene Konten
 * kostenlos. Jeder Nutzer legt dort seinen eigenen Zugang an und behält den Schlüssel selbst.
 * https://enablebanking.com/docs/api/reference/
 */

const BASE = "https://api.enablebanking.com";
export const ENABLE_BANKING_REDIRECT_URL = "https://localhost/thesarium/callback";
/** Dorthin verweist das Formular bei Enable Banking, in „Production“ sind diese Felder Pflicht. */
export const ENABLE_BANKING_PRIVACY_URL = "https://thesarium.github.io/datenschutz/";
export const ENABLE_BANKING_TERMS_URL = "https://github.com/Thesarium/Thesarium/blob/main/LICENSE";
export const ENABLE_BANKING_SIGNUP_URL = "https://enablebanking.com/cp/applications";
/** Hier sieht und beendet jeder seine Freigaben, auch ohne Thesarium. */
export const ENABLE_BANKING_CONSENTS_URL = "https://enablebanking.com/data-sharing-consents";

/** C24 liefert Kartenzahlungen teils Wochen später mit altem Datum nach. */
const OVERLAP_DAYS = 60;
const FIRST_SYNC_DAYS = 730;
/** Ohne frische Anmeldung geben viele Banken nur 90 Tage heraus. */
const FALLBACK_DAYS = 88;
const MAX_PAGES = 200;

const DAY = 86_400;
const longestConsent = (bank: EnableBankingBank) => bank.maximum_consent_validity ?? 90 * DAY;

/** Wie viele Tage eine Freigabe gelten kann, die längste Dauer zuerst */
export function consentDays(bank: EnableBankingBank): number[] {
  const longest = Math.max(1, Math.floor(longestConsent(bank) / DAY));
  return [longest, ...[90, 30].filter((days) => days < longest)];
}

/** Beim Anlegen im Browser heißt die Schlüsseldatei wie die Anwendungs-ID. */
export function appIdFromFileName(fileName: string): string | null {
  return /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(fileName)?.[1].toLowerCase() ?? null;
}

// --- Aufrufe -------------------------------------------------------------------

function toError(response: HttpResponse): SyncError {
  let error = "";
  try {
    const body = JSON.parse(response.body) as { error?: string };
    error = body.error ?? "";
  } catch {
    // Kein JSON: der Statuscode muss reichen.
  }
  const detail = bankErrorDetail(`HTTP ${response.status}`, error);
  if (["EXPIRED_SESSION", "REVOKED_SESSION", "CLOSED_SESSION"].includes(error)) return new SyncError("session_expired", detail);
  if (response.status === 429) return new SyncError("rate_limited", detail);
  if (response.status === 401 || response.status === 403) return new SyncError("invalid_key", detail);
  if (error === "ASPSP_ERROR" || response.status >= 500) return new SyncError("bank_unavailable", detail);
  return new SyncError("unexpected", detail);
}

export class EnableBankingClient {
  /** `access` prüft einen neuen Zugang, bevor er gespeichert ist. Sonst gilt der hinterlegte. */
  constructor(private readonly access?: EnableBankingAccess) {}

  private async call<T extends z.ZodType>(method: HttpRequest["method"], path: string, schema: T, body?: unknown): Promise<z.infer<T>> {
    const response = await httpRequest({
      method,
      url: `${BASE}${path}`,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      auth: { kind: "enableBanking", access: this.access },
    });
    if (response.status < 200 || response.status >= 300) throw toError(response);
    return parseShape(schema, parseJson(response), `${method} ${path.split("?")[0]}`);
  }

  async getApplication() {
    return this.call("GET", "/application", ApplicationSchema);
  }

  async listBanks(country = "DE"): Promise<EnableBankingBank[]> {
    const { aspsps } = await this.call("GET", `/aspsps?country=${country}&psu_type=personal`, z.object({ aspsps: z.array(BankSchema) }));
    return aspsps;
  }

  /**
   * Startet die Anmeldung bei der Bank. Zur `authorizationId` findet Enable Banking den Vorgang in seinen Protokollen.
   * `days` verkürzt die Freigabe, ohne Angabe gilt sie so lange, wie die Bank erlaubt.
   */
  async startLogin(bank: EnableBankingBank, redirectUrl: string, days = Infinity): Promise<{ url: string; state: string; authorizationId: string | null }> {
    const state = crypto.randomUUID();
    // Eine Stunde Abstand zum Höchstwert: die genaue Obergrenze lehnen manche Banken ab.
    const seconds = Math.max(3600, Math.min(days * DAY, longestConsent(bank)) - 3600);
    const { url, authorization_id } = await this.call("POST", "/auth", LoginSchema, {
      access: { valid_until: new Date(Date.now() + seconds * 1000).toISOString(), balances: true, transactions: true },
      aspsp: { name: bank.name, country: bank.country },
      state,
      redirect_url: redirectUrl,
      psu_type: "personal",
      language: "de",
    });
    return { url, state, authorizationId: authorization_id ?? null };
  }

  async finishLogin(redirectedUrl: string, state: string): Promise<{ sessionId: string; validUntil: string | null; accounts: SyncAccount[] }> {
    const code = readLoginCode(redirectedUrl, state);
    const session = await this.call("POST", "/sessions", SessionSchema, { code });
    if (session.accounts.length === 0) {
      // Eigene Zugänge liefern nur Konten, die dort einzeln verknüpft sind. Sonst bleibt die Liste leer.
      // https://enablebanking.com/docs/faq/ „Why does my restricted application receive an empty list …“
      await this.endSession(session.session_id).catch(() => undefined);
      throw new SyncError("accounts_not_linked");
    }
    return {
      sessionId: session.session_id,
      validUntil: session.access?.valid_until ?? null,
      accounts: session.accounts.map(toSyncAccount),
    };
  }

  async endSession(sessionId: string): Promise<void> {
    await this.call("DELETE", `/sessions/${encodeURIComponent(sessionId)}`, z.unknown());
  }

  /** `since` = letzter erfolgreicher Abruf je Konto (yyyy-MM-dd), null beim ersten Mal. */
  async fetchAccounts(sessionId: string, wanted: { externalId: string; since: string | null }[]): Promise<SyncAccountData[]> {
    const session = await this.call("GET", `/sessions/${encodeURIComponent(sessionId)}`, SessionStatusSchema);
    if (session.status && session.status !== "AUTHORIZED") throw new SyncError("session_expired", bankErrorDetail("Status", session.status));
    // Die uid wechselt mit jeder Anmeldung, der identification_hash bleibt.
    const uids = new Map(session.accounts_data.map((a) => [a.identification_hash, a.uid]));

    const result: SyncAccountData[] = [];
    for (const { externalId, since } of wanted) {
      const uid = uids.get(externalId);
      if (!uid) throw new SyncError("no_accounts", "Das Konto gehört nicht mehr zu dieser Freigabe");
      const transactions = await this.fetchTransactions(uid, since);
      result.push({ externalId, balance: await this.fetchBalance(uid), transactions, positions: null, depotTransactions: [] });
    }
    return result;
  }

  private async fetchBalance(uid: string): Promise<SyncBalance | null> {
    const { balances } = await this.call("GET", `/accounts/${uid}/balances`, z.object({ balances: z.array(BalanceSchema) }));
    return pickBalance(balances, todayIso());
  }

  private async fetchTransactions(uid: string, since: string | null): Promise<SyncCashTransaction[]> {
    try {
      return since
        ? await this.fetchPages(uid, { date_from: addDays(since, -OVERLAP_DAYS) })
        : await this.fetchPages(uid, { date_from: addDays(todayIso(), -FIRST_SYNC_DAYS), strategy: "longest" });
    } catch (e) {
      if (e instanceof SyncError && e.technicalDetail?.includes("WRONG_TRANSACTIONS_PERIOD")) {
        return this.fetchPages(uid, { date_from: addDays(todayIso(), -FALLBACK_DAYS) });
      }
      throw e;
    }
  }

  private async fetchPages(uid: string, query: Record<string, string>): Promise<SyncCashTransaction[]> {
    const rows: SyncCashTransaction[] = [];
    let continuationKey: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams(query);
      if (continuationKey) params.set("continuation_key", continuationKey);
      const data: z.infer<typeof TransactionPageSchema> = await this.call(
        "GET",
        `/accounts/${uid}/transactions?${params.toString()}`,
        TransactionPageSchema,
      );
      for (const tx of data.transactions) {
        // Mehrwährungskonten: Thesarium rechnet nicht um, ein Dollarbetrag wäre als Euro falsch.
        if (tx.transaction_amount.currency !== "EUR") continue;
        const mapped = mapTransaction(tx);
        if (mapped) rows.push(mapped);
      }
      // Auch leere Seiten können eine Fortsetzung haben.
      continuationKey = data.continuation_key ?? null;
      if (!continuationKey) return dropClearingIbans(rows);
    }
    throw new SyncError("unexpected", "Die Bank liefert endlos weitere Seiten");
  }
}

// --- Antwortformate --------------------------------------------------------------

const ApplicationSchema = z.object({
  name: z.string().nullish(),
  active: z.boolean(),
  environment: z.string().nullish(),
  redirect_urls: z.array(z.string()).default([]),
});

const BankSchema = z.object({
  name: z.string(),
  country: z.string(),
  maximum_consent_validity: z.number().nullish(),
  auth_methods: z.array(z.object({ psu_type: z.string(), approach: z.string() })).nullish(),
});
export type EnableBankingBank = z.infer<typeof BankSchema>;

const LoginSchema = z.object({ url: z.string(), authorization_id: z.string().nullish() });

/**
 * Bei vielen Banken (DKB, C24, Volksbanken) fragt Enable Banking selbst nach den Zugangsdaten und wartet, bis der
 * Kunde in seiner Banking-App zustimmt. Bei den anderen geht es auf die Seite der Bank weiter („REDIRECT“).
 */
export const confirmsInApp = (bank: EnableBankingBank): boolean =>
  (bank.auth_methods ?? []).some((method) => method.psu_type === "personal" && method.approach !== "REDIRECT");

const AccountSchema = z.object({
  uid: z.string().nullish(),
  identification_hash: z.string(),
  account_id: z.object({ iban: z.string().nullish() }).nullish(),
  name: z.string().nullish(),
  details: z.string().nullish(),
  product: z.string().nullish(),
  currency: z.string().nullish(),
});

const SessionSchema = z.object({
  session_id: z.string(),
  accounts: z.array(AccountSchema).default([]),
  access: z.object({ valid_until: z.string().nullish() }).nullish(),
});

const SessionStatusSchema = z.object({
  status: z.string().nullish(),
  accounts_data: z.array(z.object({ uid: z.string(), identification_hash: z.string() })).default([]),
});

const Party = z.object({ name: z.string().nullish() }).nullish();
const PartyAccount = z.object({ iban: z.string().nullish() }).nullish();

const TransactionSchema = z.object({
  entry_reference: z.string().nullish(),
  transaction_amount: z.object({ amount: Amount, currency: z.string() }),
  credit_debit_indicator: z.enum(["CRDT", "DBIT"]),
  status: z.string(),
  booking_date: z.string().nullish(),
  value_date: z.string().nullish(),
  transaction_date: z.string().nullish(),
  creditor: Party,
  creditor_account: PartyAccount,
  debtor: Party,
  debtor_account: PartyAccount,
  remittance_information: z.array(z.string().nullable()).nullish(),
  bank_transaction_code: z.object({ description: z.string().nullish() }).nullish(),
});

const TransactionPageSchema = z.object({
  transactions: z.array(TransactionSchema).default([]),
  continuation_key: z.string().nullish(),
});

const BalanceSchema = z.object({
  balance_amount: z.object({ amount: Amount, currency: z.string() }),
  balance_type: z.string(),
  reference_date: z.string().nullish(),
});

// --- Übersetzung -----------------------------------------------------------------

function toSyncAccount(a: z.infer<typeof AccountSchema>): SyncAccount {
  return {
    externalId: a.identification_hash,
    name: cleanText(a.product) ?? cleanText(a.details) ?? cleanText(a.name) ?? "Konto",
    iban: a.account_id?.iban ?? null,
    kind: "cash",
    currency: a.currency ?? "EUR",
  };
}

/** Prüft auch `state`: nur die Antwort auf die eigene Anfrage zählt. */
export function readLoginCode(redirectedUrl: string, state: string): string {
  let params: URLSearchParams;
  try {
    params = new URL(redirectedUrl.trim()).searchParams;
  } catch {
    throw new SyncError("login_failed", "Das ist keine vollständige Adresse");
  }
  const error = params.get("error");
  if (error === "access_denied") throw new SyncError("login_cancelled", error);
  if (error) throw new SyncError("login_failed", bankErrorDetail("Bank:", error));
  const code = params.get("code");
  if (!code) throw new SyncError("login_failed", "In der Adresse fehlt der Code");
  if (params.get("state") !== state) throw new SyncError("login_failed", "Die Adresse gehört zu einer anderen Anmeldung");
  return code;
}

/**
 * Nur gebuchte Salden. "Verfügbar" enthält oft den Dispo und wäre als Vermögen falsch.
 */
export function pickBalance(balances: z.infer<typeof BalanceSchema>[], today: string): SyncBalance | null {
  for (const type of ["ITBD", "CLBD", "PRCD", "XPCD"]) {
    const match = balances.find((b) => b.balance_type === type && b.balance_amount.currency === "EUR");
    if (match) return { cents: toCents(match.balance_amount.amount), date: firstValidDate(match.reference_date) ?? today };
  }
  return null;
}

export function mapTransaction(tx: z.infer<typeof TransactionSchema>): SyncCashTransaction | null {
  if (tx.status !== "BOOK") return null;
  const bookingDate = firstValidDate(tx.booking_date, tx.transaction_date, tx.value_date);
  if (!bookingDate) return null;

  const isDebit = tx.credit_debit_indicator === "DBIT";
  const cents = toCents(Math.abs(tx.transaction_amount.amount));
  const purpose = cleanText(...(tx.remittance_information ?? []));
  const name = cleanText(isDebit ? tx.creditor?.name : tx.debtor?.name);
  const iban = (isDebit ? tx.creditor_account?.iban : tx.debtor_account?.iban) ?? null;
  return {
    syncId: tx.entry_reference || null,
    bookingDate,
    valueDate: firstValidDate(tx.value_date),
    amountCents: isDebit ? -cents : cents,
    counterparty: name ?? purpose?.slice(0, 80) ?? cleanText(tx.bank_transaction_code?.description) ?? "Unbekannt",
    counterpartyIban: iban,
    purpose: purpose === name ? null : purpose,
  };
}

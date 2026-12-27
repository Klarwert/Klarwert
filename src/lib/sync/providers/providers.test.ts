import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { __setTestDatabase } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import type { HttpRequest } from "../native";
import { SyncError, toSyncError } from "../types";
import { ComdirectClient, decodeRemittanceInfo, MAX_OPEN_TANS } from "./comdirect";
import { appIdFromFileName, consentDays, EnableBankingClient, mapTransaction, pickBalance, readLoginCode } from "./enableBanking";
import { mapHoldings, mapScalableTransactions, parseCliOutput } from "./scalable";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const invokeMock = vi.mocked(invoke);

const APP_ID = "0b1c2d3e-1111-2222-3333-444455556666";

beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
});

beforeEach(() => {
  invokeMock.mockReset();
});

/** Beantwortet native HTTP-Aufrufe über eine Funktion und merkt sich die Anfragen. */
function serve(handler: (request: HttpRequest) => { status?: number; headers?: Record<string, string>; body: unknown }): HttpRequest[] {
  const requests: HttpRequest[] = [];
// eslint-disable-next-line @typescript-eslint/require-await
  invokeMock.mockImplementation(async (_command, args) => {
    const { request } = args as { request: HttpRequest };
    requests.push(request);
    const { status = 200, headers = {}, body } = handler(request);
    return { status, headers, body: typeof body === "string" ? body : JSON.stringify(body) };
  });
  return requests;
}

const codeOf = async (promise: Promise<unknown>) =>
  promise.then(
    () => "kein Fehler",
    (e: unknown) => (e instanceof SyncError ? e.code : String(e)),
  );

describe("Enable Banking", () => {
  const booked = (over: Record<string, unknown> = {}) => ({
    entry_reference: "ref-1",
    transaction_amount: { currency: "EUR", amount: "12.34" },
    credit_debit_indicator: "DBIT",
    status: "BOOK",
    booking_date: "2026-12-16",
    creditor: { name: "Shop" },
    creditor_account: { iban: "DE1" },
    remittance_information: ["Zeile 1", "Zeile 2"],
    ...over,
  });

  it("erklärt eine leere Kontenliste mit der fehlenden Verknüpfung und gibt die Sitzung zurück", async () => {
    const requests = serve(({ method }) => (method === "POST" ? { body: { session_id: "s1", accounts: [], access: { valid_until: "2027-06-01T00:00:00Z" } } } : { body: {} }));
    expect(await codeOf(new EnableBankingClient().finishLogin("https://localhost/thesarium/callback?state=s&code=c", "s"))).toBe("accounts_not_linked");
    expect(requests.map((r) => r.method)).toEqual(["POST", "DELETE"]);
  });

  it("nennt einen kaputten Schlüssel beim Namen statt einer gestörten Verbindung", async () => {
    invokeMock.mockRejectedValueOnce("invalid_key: Die Datei enthält keinen privaten Schlüssel");
    expect(await codeOf(new EnableBankingClient().getApplication())).toBe("invalid_key");
    invokeMock.mockRejectedValueOnce("Keine Verbindung zu api.enablebanking.com");
    expect(await codeOf(new EnableBankingClient().getApplication())).toBe("network");
  });

  it("gibt die Konten nur so lange frei wie gewünscht und nie länger, als die Bank erlaubt", async () => {
    const bank = { name: "C24", country: "DE", maximum_consent_validity: 180 * 86_400 };
    expect(consentDays(bank)).toEqual([180, 90, 30]);
    expect(consentDays({ ...bank, maximum_consent_validity: 90 * 86_400 })).toEqual([90, 30]);
    expect(consentDays({ ...bank, maximum_consent_validity: null })).toEqual([90, 30]);

    const requests = serve(() => ({ body: { url: "https://auth.enablebanking.com/ais/start" } }));
    for (const days of [undefined, 30, 999]) await new EnableBankingClient().startLogin(bank, "https://localhost/thesarium/callback", days);
    const granted = requests.map(({ body }) => (Date.parse((JSON.parse(body!) as { access: { valid_until: string } }).access.valid_until) - Date.now()) / 86_400_000);
    expect(granted.map(Math.round)).toEqual([180, 30, 180]);
    expect(Math.max(...granted)).toBeLessThan(180);
  });

  it("liest die Anwendungs-ID aus dem Dateinamen", () => {
    expect(appIdFromFileName(`${APP_ID.toUpperCase()} (1).pem`)).toBe(APP_ID);
    expect(appIdFromFileName("schluessel.pem")).toBeNull();
  });

  it("akzeptiert nur den Code zur eigenen Anmeldung", () => {
    expect(readLoginCode("https://localhost/thesarium/callback?code=abc&state=s1", "s1")).toBe("abc");
    expect(() => readLoginCode("https://localhost/thesarium/callback?code=abc&state=fremd", "s1")).toThrow(SyncError);
    expect(() => readLoginCode("https://localhost/thesarium/callback?error=access_denied", "s1")).toThrow("login_cancelled");
  });

  it("holt alle Seiten, auch nach einer leeren, und verwirft vorgemerkte Buchungen", async () => {
    const requests = serve(({ url }) => {
      if (url.includes("/sessions/")) return { body: { status: "AUTHORIZED", accounts_data: [{ uid: "uid-neu", identification_hash: "hash" }] } };
      if (url.includes("/balances")) return { body: { balances: [{ balance_type: "CLBD", balance_amount: { currency: "EUR", amount: "100.50" }, reference_date: "2026-12-15" }] } };
      if (url.includes("continuation_key=2")) return { body: { transactions: [booked({ entry_reference: "ref-2", credit_debit_indicator: "CRDT", debtor: { name: "Arbeitgeber" } })] } };
      if (url.includes("continuation_key=1")) return { body: { transactions: [], continuation_key: "2" } };
      return { body: { transactions: [booked(), booked({ status: "PDNG" })], continuation_key: "1" } };
    });
    const [account] = await new EnableBankingClient().fetchAccounts("sitzung", [{ externalId: "hash", since: "2026-12-10" }]);
    expect(account.balance).toEqual({ cents: 10_050, date: "2026-12-15" });
    expect(account.transactions.map((t) => [t.syncId, t.amountCents, t.counterparty, t.purpose])).toEqual([
      ["ref-1", -1234, "Shop", "Zeile 1 Zeile 2"],
      ["ref-2", 1234, "Arbeitgeber", "Zeile 1 Zeile 2"],
    ]);
    expect(requests.find((r) => r.url.includes("/transactions"))?.url).toContain("date_from=2026-10-11");
  });

  it("meldet eine abgelaufene Freigabe und ein Tageslimit unterschiedlich", async () => {
    const fetchOnce = () => new EnableBankingClient().fetchAccounts("s", [{ externalId: "hash", since: null }]);
    serve(() => ({ status: 401, body: { error: "EXPIRED_SESSION", message: "Session is expired" } }));
    expect(await codeOf(fetchOnce())).toBe("session_expired");
    serve(() => ({ status: 429, body: { error: "ASPSP_RATE_LIMIT_EXCEEDED" } }));
    expect(await codeOf(fetchOnce())).toBe("rate_limited");
  });

  it("nimmt keinen verfügbaren Betrag mit Dispo als Kontostand", () => {
    const available = { balance_type: "CLAV", balance_amount: { currency: "EUR", amount: 5000 } };
    expect(pickBalance([available], "2026-12-24")).toBeNull();
    expect(pickBalance([available, { balance_type: "ITBD", balance_amount: { currency: "EUR", amount: -12.5 } }], "2026-12-24")).toEqual({ cents: -1250, date: "2026-12-24" });
  });

  it("nutzt den Verwendungszweck, wenn der Name fehlt", () => {
    expect(mapTransaction({ ...booked({ creditor: null }), transaction_amount: { amount: 1, currency: "EUR" } } as never)?.counterparty).toBe("Zeile 1 Zeile 2");
  });
});

describe("comdirect", () => {
  const tanHeader = (typ: string) => ({
    "x-once-authentication-info": JSON.stringify({ id: "99", typ, challenge: "0170", link: { href: "/api/session/v1/authentications/A1" } }),
  });
  const bank = (typ: string, patchStatus = 200) =>
    serve(({ method, url }) => {
      if (url.endsWith("/oauth/token")) return { body: "{}" };
      if (method === "GET" && url.endsWith("/sessions")) return { body: [{ identifier: "S1" }] };
      if (url.endsWith("/validate")) return { status: 201, headers: tanHeader(typ), body: "" };
      if (method === "PATCH") return { status: patchStatus, body: "{}" };
      return { body: { status: "AUTHENTICATED" } };
    });

  beforeEach(() => setSetting("comdirect_open_tans", "0"));

  it("meldet sich mit SMS-TAN an und setzt den Zähler zurück", async () => {
    const requests = bank("M_TAN");
    await ComdirectClient.login("pin", (c) => Promise.resolve(c.type === "sms" ? "123456" : null));
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch?.headers?.["x-once-authentication"]).toBe("123456");
    // Die PIN steht genau einmal in einer Anfrage, danach gilt nur noch die Kennung der Anmeldung.
    expect(requests.map((r) => r.auth?.kind)).toEqual(["comdirectLogin", "comdirect", "comdirect", "comdirect", "comdirectConfirmed"]);
    expect(JSON.stringify(requests).split('"pin"').length - 1).toBe(2);
    expect(await getSetting("comdirect_open_tans")).toBe("0");
  });

  it("fordert nach drei unbestätigten TANs keine weitere an", async () => {
    const requests = bank("P_TAN");
    for (let i = 0; i < MAX_OPEN_TANS; i += 1) {
      expect(await codeOf(ComdirectClient.login("pin", () => Promise.resolve(null)))).toBe("login_cancelled");
    }
    const before = requests.length;
    expect(await codeOf(ComdirectClient.login("pin", () => Promise.resolve("1")))).toBe("tan_locked");
    expect(requests.length).toBe(before);
  });

  it("wartet bei Push auf die Freigabe und aktiviert die Sitzung erst danach", async () => {
    vi.useFakeTimers();
    try {
      let polls = 0;
      const requests = serve(({ method, url }) => {
        if (url.endsWith("/oauth/token")) return { body: "{}" };
        if (method === "GET" && url.endsWith("/sessions")) return { body: [{ identifier: "S1" }] };
        if (url.endsWith("/validate")) return { status: 201, headers: tanHeader("P_TAN_PUSH"), body: "" };
        if (url.includes("/authentications/")) return { body: { status: (polls += 1) < 3 ? "PENDING" : "AUTHENTICATED" } };
        return { body: "{}" };
      });
      const login = ComdirectClient.login("pin", () => new Promise(() => undefined));
      await vi.advanceTimersByTimeAsync(10_000);
      await login;
      expect(polls).toBe(3);
      expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("setzt den zerteilten Verwendungszweck wieder zusammen", () => {
    const raw = `01${"Miete Dezember 2026".padEnd(35)}02${"Wohnung 4".padEnd(35)}`;
    expect(decodeRemittanceInfo(raw)).toBe("Miete Dezember 2026 Wohnung 4");
    expect(decodeRemittanceInfo("Freitext ohne Blöcke")).toBe("Freitext ohne Blöcke");
  });

  it("übersetzt Konten, Buchungen und Depot", async () => {
    serve(({ method, url }) => {
      if (url.endsWith("/oauth/token")) return { body: "{}" };
      if (method === "GET" && url.endsWith("/sessions")) return { body: [{ identifier: "S1" }] };
      if (url.endsWith("/validate")) return { status: 201, headers: tanHeader("M_TAN"), body: "" };
      if (url.includes("/accounts/balances")) return { body: { values: [{ accountId: "K1", account: { iban: "DE1", accountType: { text: "Girokonto" } }, balance: { value: "1234.56", unit: "EUR" } }] } };
      if (url.includes("/accounts/K1/transactions"))
        return {
          body: {
            paging: { matches: 2 },
            values: [
              { reference: "R1", bookingStatus: "BOOKED", bookingDate: "2026-12-01", valutaDate: "2026-02-30", amount: { value: "-20", unit: "EUR" }, creditor: { holderName: "Lidl" } },
              { reference: "R2", bookingStatus: "BOOKED", bookingDate: "2026-12-02", amount: { value: "-500", unit: "EUR" }, transactionType: { text: "Wertpapiere" }, remittanceInfo: "Kauf MSCI World" },
            ],
          },
        };
      if (url.includes("/positions")) return { body: { values: [{ quantity: { value: "2" }, purchasePrice: { value: "90", unit: "EUR" }, currentValue: { value: "200", unit: "EUR" }, instrument: { isin: "IE00B4L5Y983", name: "MSCI World" } }] } };
      if (url.includes("/depots/D1/transactions"))
        return { body: { values: [{ transactionId: "T1", bookingStatus: "BOOKED", bookingDate: "2026-12-02", quantity: { value: "2" }, executionPrice: { value: "90", unit: "EUR" }, transactionValue: { value: "184.9", unit: "EUR" }, transactionDirection: "IN", transactionType: "BUY", instrument: { isin: "IE00B4L5Y983", name: "MSCI World" } }] } };
      return { body: "{}" };
    });
    const client = await ComdirectClient.login("pin", () => Promise.resolve("1"));
    const [cash, depot] = await client.fetchAccounts([
      { externalId: "K1", kind: "cash", since: null },
      { externalId: "D1", kind: "depot", since: null },
    ]);
    expect(cash.balance?.cents).toBe(123_456);
    expect(cash.transactions[0]).toMatchObject({ syncId: "R1", amountCents: -2000, counterparty: "Lidl", valueDate: null, depotKind: undefined });
    expect(cash.transactions[1].depotKind).toBe("buy");
    expect(depot.positions).toEqual([expect.objectContaining({ shares: 2, purchasePriceCents: 9000, priceCents: 10_000 })]);
    expect(depot.depotTransactions).toEqual([expect.objectContaining({ type: "buy", amountCents: -18_490, feeCents: 490 })]);
  });
});

describe("Fehlertexte", () => {
  const LEAK = "Konto DE89 3704 0044 0532 0130 00 von Erika Mustermann, Kunde 123456789";
  const messageOf = (promise: Promise<unknown>) => promise.then(() => "kein Fehler", (e: unknown) => toSyncError(e).message);
  const comdirect = () => messageOf(ComdirectClient.login("pin", () => Promise.resolve("1")));
  const enableBanking = () => messageOf(new EnableBankingClient().getApplication());

  beforeEach(() => setSetting("comdirect_open_tans", "0"));

  it("enthalten Statuscode und Fehlerkennung, aber nie den Text der Bank", async () => {
    serve(() => ({ status: 422, body: { code: "422", messages: [{ severity: "ERROR", key: "konto.gesperrt", message: LEAK, args: { iban: LEAK } }] } }));
    expect(await comdirect()).toBe("unexpected: HTTP 422 422 konto.gesperrt");
    serve(() => ({ status: 500, body: LEAK }));
    expect(await comdirect()).toBe("bank_unavailable: HTTP 500");
    serve(() => ({ status: 403, body: { error: "ACCESS_DENIED", message: LEAK } }));
    expect(await enableBanking()).toBe("invalid_key: HTTP 403 ACCESS_DENIED");
  });

  it("übernehmen auch eine Fehlerkennung nicht, die keine ist", async () => {
    serve(() => ({ status: 400, body: { error: LEAK, message: LEAK } }));
    expect(await enableBanking()).toBe("unexpected: HTTP 400");
    serve(() => ({ status: 400, body: { error: "DE89370400440532013000" } }));
    expect(await enableBanking()).toBe("unexpected: HTTP 400");
  });

  it("zitieren keine unlesbare Antwort", async () => {
    serve(() => ({ body: `${LEAK} {` }));
    expect(await enableBanking()).toBe("unexpected: Antwort ist kein JSON (HTTP 200)");
    let error: unknown;
    try {
      JSON.parse('"Erika Mustermann" x');
    } catch (e) {
      error = e;
    }
    expect(toSyncError(error).message).toBe("unexpected: SyntaxError");
    expect(toSyncError(new Error(LEAK)).message).toBe("unexpected: Error");
    expect(toSyncError(new Error("database is locked")).message).toBe("unexpected: database is locked");
  });

  it("lassen auch bei Scalable und auf dem Rückweg der Anmeldung den Freitext weg", async () => {
    const cli = (exit_code: number, stdout: string) => messageOf(Promise.resolve().then(() => parseCliOutput({ exit_code, stdout, stderr: LEAK })));
    expect(await cli(1, LEAK)).toBe("not_installed: Exit 1");
    expect(await cli(30, JSON.stringify({ error: { code: "backend", message: LEAK } }))).toBe("bank_unavailable: Exit 30 backend");
    const redirect = `https://localhost/thesarium/callback?error=server_error&error_description=${encodeURIComponent(LEAK)}`;
    expect(await messageOf(Promise.resolve().then(() => readLoginCode(redirect, "s")))).toBe("login_failed: Bank: server_error");
  });
});

describe("Scalable", () => {
  it("unterscheidet abgemeldet, nicht installiert und kurzzeitig gestört", () => {
    const run = (exit_code: number, body: unknown) => () => parseCliOutput({ exit_code, stdout: typeof body === "string" ? body : JSON.stringify(body), stderr: "" });
    expect(run(20, { ok: false, error: { code: "no_session", message: "No active session." } })).toThrow("session_expired");
    expect(run(30, { ok: false, error: { code: "backend", message: "x" } })).toThrow("bank_unavailable");
    expect(run(1, "Usage: sc [file]")).toThrow("not_installed");
  });

  it("übersetzt Bestand mit Zahlen als Text", () => {
    expect(
      mapHoldings({
        items: [{ isin: "US0378331005", name: "Apple", security_type: "STOCK", quantity: "2", fifo_price: "150.5", valuation: 400, valuation_currency: "EUR", quote_timestamp_utc: "2026-12-23T16:00:00Z" }],
        crypto_items: [{ ticker: "BTC", name: "Bitcoin", position: { filled: "0.01" } }],
      }),
    ).toEqual([
      expect.objectContaining({ isin: "US0378331005", shares: 2, purchasePriceCents: 15_050, priceCents: 20_000, priceDate: "2026-12-23", assetClass: "stock" }),
      expect.objectContaining({ isin: "BTC", shares: 0.01, priceCents: null, assetClass: "crypto" }),
    ]);
  });

  it("trennt Orders, Geldbewegungen und nicht Ausgeführtes", () => {
    const base = { currency: "EUR", last_event_datetime: "2026-03-09T10:00:00Z", status: "FILLED" };
    const { cashTransactions, depotTransactions } = mapScalableTransactions(
      [
        { ...base, id: "1", isin: "US0378331005", side: "BUY", quantity: "1.23", amount: "200", description: "Apple" },
        { ...base, id: "2", isin: "US0378331005", side: "SELL", quantity: "1", amount: "300", status: "CANCELLED" },
        { ...base, id: "3", cash_transaction_type: "DEPOSIT", amount: "500" },
        { ...base, id: "4", cash_transaction_type: "DISTRIBUTION", amount: 4.2, related_isin: "US0378331005" },
        { ...base, id: "5", cash_transaction_type: "WITHDRAWAL", amount: "100" },
      ],
      [],
    );
    expect(depotTransactions.map((t) => [t.type, t.amountCents, t.shares])).toEqual([["buy", -20_000, 1.23], ["dividend", 420, 0]]);
    expect(cashTransactions.map((t) => [t.amountCents, t.depotKind])).toEqual([[-20_000, "buy"], [50_000, "deposit"], [420, "dividend"], [-10_000, "withdrawal"]]);
  });
});

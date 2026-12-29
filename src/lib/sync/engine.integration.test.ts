import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset, listAssets } from "@/db/repositories/assets";
import { getBankConnection, listBankConnections } from "@/db/repositories/bankConnections";
import { listDepotPositions } from "@/db/repositories/depot";
import { getCurrentBalances } from "@/db/repositories/networth";
import { setSetting } from "@/db/repositories/settings";
import * as quotes from "@/lib/quotes";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { disconnect, disconnectReplaced, forgetCredentials, saveConnection, suggestChoices, type PendingConnection } from "./connect";
import { getSyncSchedule, isDueForAutoSync, isWaitingForTan, runAutoSync, saveSyncSchedule, syncConnection } from "./engine";
import { deleteAllSecrets, getVaultOverview, setSession } from "./vault";

/** Nativer Teil im Speicher: Schlüsselbund und das Programm `sc`. */
interface NativeState {
  sessions: Record<string, string>;
  alpaca: boolean;
  /** Die Datei mit den Zugängen lässt sich nicht lesen */
  unreadable: boolean;
  /** Das Programm von Scalable ist noch nicht bestätigt */
  unconfirmed: boolean;
  cli: Record<string, unknown>;
  exitCode: number;
  /** Ist der Schlüssel von Enable Banking hinterlegt? */
  key: boolean;
  /** Antwort auf das Beenden einer Freigabe, und was dabei angefragt wurde */
  answer: { status: number; body: string };
  requests: string[];
}
const native = vi.hoisted((): NativeState => ({ unreadable: false, unconfirmed: false, sessions: {}, alpaca: false, cli: {}, exitCode: 0, key: false, answer: { status: 200, body: "{}" }, requests: [] }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: Record<string, unknown>) => {
    switch (command) {
      case "vault_overview":
        return Promise.resolve({ enableBanking: native.key ? { appId: "app", redirectUrl: "https://localhost" } : null, comdirect: null, sessions: native.sessions, alpaca: native.alpaca, unreadable: native.unreadable });
      case "vault_set_session": {
        const { connection, session } = args as { connection: string; session: string | null };
        if (session) native.sessions[connection] = session;
        else delete native.sessions[connection];
        return Promise.resolve(null);
      }
      case "vault_delete":
        native.sessions = {};
        native.key = false;
        return Promise.resolve(null);
      case "http_request": {
        // Ohne den Schlüssel käme die Anfrage im echten Programm nie los.
        if (!native.key) return Promise.reject(new Error("missing_credentials"));
        const { method, url } = args.request as { method: string; url: string };
        native.requests.push(`${method} ${url}`);
        return Promise.resolve({ ...native.answer, headers: {} });
      }
      case "set_api_credential":
        native.alpaca = args.key !== "" && args.secret !== "";
        return Promise.resolve(null);
      case "scalable_cli": {
        if (native.unconfirmed) return Promise.reject(new Error("program_unconfirmed: /opt/homebrew/bin/sc"));
        const body =
          native.exitCode === 0
            ? { ok: true, data: { portfolio_id: "P1", result: native.cli[args.command as string] ?? {} } }
            : { ok: false, error: { code: "no_session", message: "No active session." } };
        return Promise.resolve({ exit_code: native.exitCode, stdout: JSON.stringify(body), stderr: "" });
      }
      default:
        return Promise.reject(new Error(`Unerwarteter Aufruf: ${command}`));
    }
  },
}));

const scalable: PendingConnection = {
  provider: "scalable",
  name: "Scalable Capital",
  config: {},
  validUntil: null,
  accounts: [
    { externalId: "P1:depot", name: "Scalable Depot", iban: null, kind: "depot", currency: "EUR" },
    { externalId: "P1:cash", name: "Scalable Verrechnungskonto", iban: null, kind: "cash", currency: "EUR" },
  ],
};

beforeEach(async () => {
  native.sessions = {};
  native.alpaca = false;
  native.unreadable = false;
  native.unconfirmed = false;
  native.exitCode = 0;
  native.cli = {
    cash: { cash_balance: 500 },
    holdings: { items: [{ isin: "US0378331005", name: "Apple", security_type: "STOCK", quantity: 2, fifo_price: 150, valuation: 400, valuation_currency: "EUR" }] },
    transactions: { items: [{ id: "t1", cash_transaction_type: "DEPOSIT", amount: 500, currency: "EUR", status: "SETTLED", last_event_datetime: "2026-03-09T10:00:00Z", description: "Einzahlung" }] },
  };
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
});

async function connectScalable(): Promise<number> {
  const { choices } = await suggestChoices(scalable);
  return saveConnection(scalable, choices, []);
}

describe("Bank verbinden", () => {
  it("legt Konten an, füllt sie und meldet beim zweiten Abruf nichts Neues", async () => {
    const id = await connectScalable();
    expect(await syncConnection(id)).toMatchObject({ transactionsNew: 1, error: null });
    expect(await syncConnection(id)).toMatchObject({ transactionsNew: 0, corrections: [], error: null });

    const assets = await listAssets();
    const depot = assets.find((a) => a.account_type === "depot")!;
    const cash = assets.find((a) => a.account_type === "giro")!;
    expect((await getCurrentBalances([cash])).get(cash.id)).toBe(50_000);
    expect(await listDepotPositions(depot.id)).toEqual([expect.objectContaining({ isin: "US0378331005" })]);
    expect((await getBankConnection(id))?.status).toBe("active");
  });

  it("schlägt ein vorhandenes Konto mit derselben IBAN vor", async () => {
    const assetId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", iban: "DE02 1203 0000 0000 2020 51", owner_ids: [] });
    const { choices } = await suggestChoices({
      ...scalable,
      provider: "enable_banking",
      accounts: [
        { externalId: "a", name: "Girokonto", iban: "de02120300000000202051", kind: "cash", currency: "EUR" },
        { externalId: "b", name: "Tagesgeld", iban: null, kind: "cash", currency: "EUR" },
      ],
    });
    expect(choices.a).toEqual({ mode: "existing", assetId });
    expect(choices.b).toMatchObject({ mode: "new", accountType: "tagesgeld" });
  });

  it("bietet Konten einer anderen Verbindung nicht noch einmal an, der eigenen schon", async () => {
    const id = await connectScalable();
    expect((await suggestChoices(scalable)).available).toEqual([]);
    const renewed = await suggestChoices(scalable, id);
    expect(renewed.available).toHaveLength(2);
    expect(Object.values(renewed.choices).every((c) => c.mode === "existing")).toBe(true);
  });

  it("behält Konten und Buchungen beim Trennen, entfernt aber die Zugangsdaten", async () => {
    const id = await connectScalable();
    await syncConnection(id);
    await setSession(id, "freigabe");
    await disconnect(id);
    expect(await listBankConnections()).toEqual([]);
    expect((await getVaultOverview()).sessions).toEqual({});
    const db = await getDb();
    expect((await db.select<{ n: number }[]>("select count(*) as n from transactions where is_deleted = 0"))[0].n).toBe(1);
  });

  it("löscht beim Zurücksetzen alle Geheimnisse", async () => {
    await setSession(1, "freigabe");
    native.alpaca = true;
    await deleteAllSecrets();
    expect(native.sessions).toEqual({});
    expect(native.alpaca).toBe(false);
  });
});

describe("Dieselbe Bank auf einem anderen Weg", () => {
  const iban = "DE02120300000000202051";
  const service: PendingConnection = {
    provider: "enable_banking",
    name: "DKB",
    config: { bank: "DKB" },
    validUntil: null,
    accounts: [{ externalId: "hash", name: "Girokonto", iban, kind: "cash", currency: "EUR" }],
    sessionId: "sitzung-1",
  };
  const direct: PendingConnection = {
    provider: "fints",
    name: "DKB",
    config: { bank: "DKB", bankCode: "12030000" },
    validUntil: null,
    accounts: [
      { externalId: "1/00", name: "Girokonto", iban, kind: "cash", currency: "EUR" },
      { externalId: "2/00", name: "Visa-Karte", iban: null, kind: "cash", currency: "EUR", card: true },
    ],
  };

  beforeEach(() => {
    Object.assign(native, { key: true, answer: { status: 200, body: "{}" }, requests: [] });
  });

  it("führt die Konten weiter, statt sie doppelt anzulegen, und beendet danach den alten Zugang", async () => {
    const old = await saveConnection(service, (await suggestChoices(service)).choices, []);
    const [giro] = await listAssets();
    const { choices, moving } = await suggestChoices(direct);
    expect(choices["1/00"]).toEqual({ mode: "existing", assetId: giro.id });
    expect(choices["2/00"]).toMatchObject({ mode: "new", accountType: "kreditkarte" });
    expect(moving.get(giro.id)?.provider).toBe("enable_banking");

    const id = await saveConnection(direct, choices, []);
    expect(await listAssets()).toHaveLength(2);
    expect((await getBankConnection(old))?.accounts[0].asset_id).toBeNull();
    expect(await disconnectReplaced([old])).toEqual([]);
    expect(native.requests).toEqual(["DELETE https://api.enablebanking.com/sessions/sitzung-1"]);
    expect((await listBankConnections()).map((c) => c.id)).toEqual([id]);
  });

  it("lässt den alten Zugang, solange er noch ein Konto versorgt", async () => {
    const two = { ...service, accounts: [...service.accounts, { ...service.accounts[0], externalId: "hash2", name: "Tagesgeld", iban: "DE75120300000000202052" }] };
    const old = await saveConnection(two, (await suggestChoices(two)).choices, []);
    await saveConnection(direct, (await suggestChoices(direct)).choices, []);
    await disconnectReplaced([old]);
    expect((await getBankConnection(old))?.accounts.filter((a) => a.asset_id !== null)).toHaveLength(1);
    expect(native.requests).toEqual([]);
  });

  it("erkennt das eine Depot auch ohne IBAN", async () => {
    const depot: PendingConnection["accounts"][number] = { externalId: "d", name: "Depot", iban: null, kind: "depot", currency: "EUR" };
    const first: PendingConnection = { ...service, provider: "comdirect", name: "comdirect", accounts: [depot], sessionId: undefined };
    await saveConnection(first, (await suggestChoices(first)).choices, []);
    const [asset] = await listAssets();
    const { choices } = await suggestChoices({ ...direct, name: "comdirect", accounts: [{ ...depot, externalId: "1/02" }] });
    expect(choices["1/02"]).toEqual({ mode: "existing", assetId: asset.id });
  });
});

describe("Freigaben bei Enable Banking", () => {
  const bank: PendingConnection = {
    provider: "enable_banking",
    name: "DKB",
    config: { bank: "DKB", country: "DE" },
    validUntil: "2027-06-01T00:00:00Z",
    accounts: [{ externalId: "hash", name: "Girokonto", iban: null, kind: "cash", currency: "EUR" }],
    sessionId: "sitzung-1",
  };
  const END = "DELETE https://api.enablebanking.com/sessions/sitzung-1";

  beforeEach(() => {
    Object.assign(native, { key: true, answer: { status: 200, body: "{}" }, requests: [] });
  });

  it("enden, bevor alle Zugangsdaten verschwinden. Verbindung und Konten bleiben", async () => {
    const id = await saveConnection(bank, {}, []);
    expect(await forgetCredentials()).toEqual([]);
    expect(native.requests).toEqual([END]);
    expect(native.sessions).toEqual({});
    expect((await getBankConnection(id))?.status).toBe("expired");
  });

  it("melden, wenn sie weiterlaufen, und halten das Entfernen nicht auf", async () => {
    await saveConnection(bank, {}, []);
    native.answer = { status: 503, body: "" };
    expect(await forgetCredentials()).toEqual(["DKB"]);
    expect(native.sessions).toEqual({});

    native.key = true;
    const id = await saveConnection(bank, {}, []);
    expect(await disconnect(id)).toBe(false);
    expect(await getBankConnection(id)).toBeNull();
  });

  it("gelten als beendet, wenn sie schon abgelaufen sind", async () => {
    const id = await saveConnection(bank, {}, []);
    native.answer = { status: 401, body: '{"error":"EXPIRED_SESSION"}' };
    expect(await disconnect(id)).toBe(true);
  });

  it("speichern bei einem Fehler nur Statuscode und Fehlerkennung, nie den Text der Bank", async () => {
    const id = await saveConnection(bank, (await suggestChoices(bank)).choices, []);
    native.answer = { status: 422, body: JSON.stringify({ error: "WRONG_REQUEST_PARAMETERS", message: "Konto DE89370400440532013000 von Erika Mustermann ist gesperrt" }) };
    const result = await syncConnection(id);
    const saved = (await getBankConnection(id))!.last_error;
    expect(saved).toBe("unexpected: HTTP 422 WRONG_REQUEST_PARAMETERS");
    expect(result?.error?.message).toBe(saved);
  });

  it("melden auch, wenn der Schlüssel schon fehlt", async () => {
    await saveConnection(bank, {}, []);
    native.key = false;
    expect(await forgetCredentials()).toEqual(["DKB"]);
  });
});

describe("Fehler beim Abruf", () => {
  it("merkt sich eine abgelaufene Anmeldung und ruft sie nicht weiter automatisch ab", async () => {
    const id = await connectScalable();
    native.exitCode = 20;
    expect((await syncConnection(id))?.error?.code).toBe("session_expired");
    const connection = (await getBankConnection(id))!;
    expect(connection.status).toBe("expired");
    expect(isDueForAutoSync(connection, await getSyncSchedule(), new Date(Date.now() + 1e12))).toBe(false);
  });

  it("wartet auf den Nutzer, wenn das Programm von Scalable nicht bestätigt ist", async () => {
    const id = await connectScalable();
    native.unconfirmed = true;
    expect((await syncConnection(id))?.error?.code).toBe("program_unconfirmed");
    expect((await getBankConnection(id))?.status).toBe("expired");
  });

  it("nennt eine unlesbare Zugangsdatei beim Namen, Scalable läuft ohne sie weiter", async () => {
    native.unreadable = true;
    expect((await syncConnection(await connectScalable()))?.error).toBeNull();
    const accounts = [{ externalId: "a", name: "Giro", iban: null, kind: "cash" as const, currency: "EUR" }];
    const pending: PendingConnection = { ...scalable, provider: "enable_banking", name: "DKB", accounts };
    const id = await saveConnection(pending, (await suggestChoices(pending)).choices, []);
    expect((await syncConnection(id))?.error?.code).toBe("vault_unreadable");
    expect((await getBankConnection(id))?.status).toBe("expired");
  });

  it("schreibt keine halben Daten, wenn die Bank nichts liefert", async () => {
    const id = await connectScalable();
    native.exitCode = 20;
    await syncConnection(id);
    const db = await getDb();
    expect((await db.select<{ n: number }[]>("select count(*) as n from transactions"))[0].n).toBe(0);
  });

  it("meldet, wenn alle verknüpften Konten gelöscht wurden", async () => {
    const id = await connectScalable();
    const db = await getDb();
    await db.execute("update assets set is_deleted = 1");
    expect((await syncConnection(id))?.error?.code).toBe("no_accounts");
  });
});

describe("Automatik", () => {
  it("lässt sich abschalten", async () => {
    await connectScalable();
    await setSetting("sync_interval", "off");
    expect((await runAutoSync()).banks).toEqual([]);
  });

  it("holt zur geplanten Zeit ab und eine verpasste Zeit nach", async () => {
    const id = await connectScalable();
    await saveSyncSchedule({ interval: "daily", time: "18:00", weekday: 1 });
    const day = 86_400_000;
    const evening = new Date();
    evening.setHours(18, 0, 0, 0);

    expect((await runAutoSync()).banks).toHaveLength(1);
    expect((await runAutoSync()).banks).toEqual([]);
    const { last_sync_at } = (await getBankConnection(id))!;
    const next = new Date(evening.getTime() + (Date.parse(last_sync_at!) < evening.getTime() ? 0 : day));
    expect((await runAutoSync(new Date(next.getTime() - 60_000))).banks).toEqual([]);
    expect((await runAutoSync(new Date(next.getTime() + 3 * day))).banks).toHaveLength(1);
  });

  it("holt die Banken auch ab, wenn der Kursabruf nicht weitergehen kann", async () => {
    await connectScalable();
    const resume = vi.spyOn(quotes, "resumePrices").mockRejectedValue(new Error("Kein Zugang zu Alpaca hinterlegt"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await runAutoSync()).banks).toHaveLength(1);
    expect(resume).toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    resume.mockRestore();
    warn.mockRestore();
  });

  it("fragt nach einem Fehler nicht jede Minute noch einmal", async () => {
    await connectScalable();
    native.exitCode = 1;
    const now = Date.now();
    expect((await runAutoSync(new Date(now))).banks).toHaveLength(1);
    expect((await runAutoSync(new Date(now + 60_000))).banks).toEqual([]);
    native.exitCode = 0;
    const [result] = (await runAutoSync(new Date(now + 31 * 60_000))).banks;
    expect(result.error).toBeNull();
  });

  it("ruft comdirect nie von selbst ab, erinnert aber daran", async () => {
    const id = await connectScalable();
    await syncConnection(id);
    const schedule = await getSyncSchedule();
    const connection = { ...(await getBankConnection(id))!, provider: "comdirect" as const };
    const later = (days: number) => new Date(Date.now() + days * 86_400_000);
    expect(isDueForAutoSync(connection, schedule, later(30))).toBe(false);
    expect(isWaitingForTan(connection, schedule, new Date())).toBe(false);
    expect(isWaitingForTan(connection, schedule, later(8))).toBe(true);
  });
});

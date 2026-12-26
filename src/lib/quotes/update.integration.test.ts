import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { createDepotTransactions } from "@/db/repositories/depotTransactions";
import { bookSplit, loadExposures, loadMissingSplits } from "@/db/repositories/exposure";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { refreshPrices, resumePrices, saveQuoteSettings } from ".";
import { getQuoteProgress } from "./progress";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const SAP = "DE0007164600";
const NVIDIA = "US67066G1040";
const MINUTE = 60_000;

let assetId = 0;
let clock = Date.parse("2026-12-20T10:00:00Z");
let requests: string[] = [];
/** So antwortet der erfundene Anbieter. Jeder Test stellt ein, was er braucht. */
let isBlocked = false;
let split: { day: string; ratio: number } | null = null;
/** Diese Börse meldet nur den letzten Kurs */
let thinSymbol = "";
let isDirectoryDown = false;
/** Diese ISINs kennt der Anbieter nicht */
let unknown: string[] = [];

const seconds = (day: string) => Date.parse(`${day}T09:00:00Z`) / 1000;

function answer(url: string, sent: string): { status: number; body: unknown } {
  if (isBlocked) return { status: 429, body: {} };
  if (url.includes("openfigi")) return isDirectoryDown ? { status: 500, body: {} } : { status: 200, body: (JSON.parse(sent) as { idValue: string }[]).map(({ idValue }) => (idValue === NVIDIA ? { data: [{ ticker: "NVD", exchCode: "GY" }] } : { warning: "No identifier found." })) };
  if (unknown.some((id) => url.includes(id))) return { status: 200, body: { quotes: [] } };
  const isin = url.includes(SAP) || url.includes("SAP.DE") ? SAP : NVIDIA;
  const isThin = isin === NVIDIA && !!thinSymbol;
  const symbol = isin === SAP ? "SAP.DE" : url.includes("/search") && isThin ? thinSymbol : "NVD.DE";
  const onlyLatest = isThin && url.includes(thinSymbol);
  // Bei SAP nennt die Suche nach der ISIN keine Branche, die nach dem Kurssymbol schon.
  const sector = url.includes(SAP) ? null : "Technology";
  if (url.includes("/search")) return { status: 200, body: { quotes: [{ symbol, quoteType: "EQUITY", longname: symbol, sector }] } };
  const from = Number(/period1=(\d+)/.exec(url)?.[1]);
  const days = ["2025-12-01", "2026-06-01", "2026-12-18"].map(seconds).filter((time) => time >= from && !onlyLatest);
  const isSplit = split && isin === NVIDIA && seconds(split.day) >= from;
  const price = split && isin === NVIDIA ? 100 / split.ratio : 100;
  return {
    status: 200,
    body: {
      chart: {
        result: [
          {
            meta: { currency: "EUR", instrumentType: "EQUITY", longName: symbol, regularMarketPrice: price, regularMarketTime: Math.floor(Date.now() / 1000) },
            timestamp: days,
            events: isSplit ? { splits: { a: { date: seconds(split!.day), numerator: split!.ratio, denominator: 1 } } } : {},
            indicators: { quote: [{ close: days.map(() => price) }] },
          },
        ],
      },
    },
  };
}

/** Die Warteschlange lässt sich Zeit, im Test vergeht sie sofort. */
const soon = async <T>(promise: Promise<T>): Promise<T> => {
  promise.catch(() => {});
  await vi.runAllTimersAsync();
  return promise;
};
const later = (ms: number) => vi.setSystemTime((clock += ms));
const pricesOf = async (isin: string) =>
  (await (await getDb()).select<{ price_cents: number }[]>("select price_cents from depot_prices where isin = $1 order by date_str", [isin])).map((r) => r.price_cents);

beforeEach(async () => {
  // Jeder Test beginnt einen Tag später, damit keine Pause aus dem vorigen nachwirkt.
  vi.useFakeTimers({ now: (clock += 24 * 60 * MINUTE), toFake: ["Date", "setTimeout", "clearTimeout"] });
  [requests, isBlocked, split] = [[], false, null];
  [thinSymbol, isDirectoryDown, unknown] = ["", false, []];
  vi.mocked(invoke).mockImplementation((_command, args) => {
    const { url, body: sent } = (args as { request: { url: string; body?: string } }).request;
    requests.push(url);
    const { status, body } = answer(url, sent ?? "[]");
    return Promise.resolve({ status, headers: {}, body: JSON.stringify(body) });
  });
  __setTestDatabase(createSqliteTestDatabase());
  await soon(resetDatabase());
  for (const [key, value] of [["quotes_enabled", "1"], ["quotes_privacy_accepted", "2"], ["portfolio_benchmark", ""]] as const) await setSetting(key, value);
  assetId = await createAsset({ name: "Depot", kind: "account", account_type: "depot", owner_ids: [] });
  const buy = (isin: string) =>
    ({ asset_id: assetId, trade_date: "2025-12-01", type: "buy", isin, name: isin, shares: 2, amount_cents: -20_000, fee_cents: 0, tax_cents: 0, currency: "EUR", external_id: null, note: "" }) as const;
  await createDepotTransactions([buy(SAP), buy(NVIDIA)]);
});
afterEach(() => {
  vi.useRealTimers();
});

it("lädt Kurse und Branche in einem Zug", async () => {
  expect(await soon(refreshPrices(true))).toMatchObject({ status: "done", updated: 2, failed: [], resumeAt: null });
  // Je Aktie eine Suche und ein Kursverlauf, dazu einmal die Branche, wo sie in der Suche fehlte.
  expect(requests).toHaveLength(5);
  const exposures = await loadExposures([NVIDIA, SAP].map((isin) => ({ isin, name: isin, assetClass: "stock" })));
  expect(exposures.get(NVIDIA)?.country.weights).toEqual({ US: 1 });
  expect(exposures.get(NVIDIA)?.sector.weights).toEqual({ technology: 1 });
  expect(exposures.get(SAP)?.sector.weights).toEqual({ technology: 1 });
  expect(getQuoteProgress()).toEqual({ total: 0, done: 0, open: 0, resumeAt: 0 });
});

it("hält an, wenn der Anbieter bremst, und macht nach der Pause allein weiter", async () => {
  isBlocked = true;
  const result = await soon(refreshPrices(true));
  clock = Date.now();
  expect(result.failed.map((f) => f.reason)).toEqual(["throttled", "throttled"]);
  expect(result.resumeAt).toBeGreaterThan(Date.now());
  expect(getQuoteProgress().open).toBe(2);

  isBlocked = false;
  requests = [];
  // Solange die Pause läuft, geht keine einzige Anfrage raus.
  expect((await soon(resumePrices())).status).toBe("recent");
  await soon(refreshPrices(true));
  expect(requests).toEqual([]);

  later(3 * MINUTE);
  expect(await soon(resumePrices())).toMatchObject({ updated: 2, failed: [] });
  expect(getQuoteProgress().open).toBe(0);
  requests = [];
  expect((await soon(resumePrices())).status).toBe("recent");
  expect(requests).toEqual([]);
});

it("lädt nach einem Aktiensplit den ganzen Verlauf neu und bietet die Buchung an", async () => {
  await soon(refreshPrices(true));
  expect(new Set(await pricesOf(NVIDIA))).toEqual(new Set([10_000]));
  expect(await loadMissingSplits([assetId])).toEqual([]);

  later(24 * 60 * MINUTE);
  split = { day: "2026-12-18", ratio: 10 };
  await (await getDb()).execute("delete from depot_prices where isin = $1 and date_str >= '2026-12-01'", [NVIDIA]);
  await soon(refreshPrices(true));
  expect(new Set(await pricesOf(NVIDIA))).toEqual(new Set([1_000]));
  expect(new Set(await pricesOf(SAP))).toEqual(new Set([10_000]));

  const [missing] = await loadMissingSplits([assetId]);
  expect(missing).toMatchObject({ isin: NVIDIA, ratio: 10, before: 2, after: 20 });
  await bookSplit(missing);
  expect(await loadMissingSplits([assetId])).toEqual([]);
  const [position] = await (await getDb()).select<{ shares_amount: string }[]>("select shares_amount from depot_positions where isin = $1", [NVIDIA]);
  expect(Number(position.shares_amount)).toBe(20);
});

it("gibt sich nach einem Ausfall des Verzeichnisses nicht dauerhaft mit einem einzigen Kurs zufrieden", async () => {
  [thinSymbol, isDirectoryDown] = ["NVD.SG", true];
  await soon(refreshPrices(true));
  expect(await pricesOf(NVIDIA)).toHaveLength(1);

  isDirectoryDown = false;
  later(24 * 60 * MINUTE);
  await soon(refreshPrices(true));
  expect((await pricesOf(NVIDIA)).length).toBeGreaterThan(3);
});

it("sucht neu, wenn eine ältere Version sich eine Börse ohne Verlauf gemerkt hat", async () => {
  thinSymbol = "NVD.SG";
  await (await getDb()).execute("insert into securities (isin, symbol, symbol_currency) values ($1, 'NVD.SG', 'EUR') on conflict (isin) do update set symbol = 'NVD.SG', symbol_currency = 'EUR'", [NVIDIA]);
  await soon(refreshPrices(true));
  expect((await pricesOf(NVIDIA)).length).toBeGreaterThan(3);
});

it("fragt nach längst verkauften Wertpapieren ohne Treffer nur einmal im Monat", async () => {
  const sold = "DE000HG12345";
  unknown = [sold];
  const row = { asset_id: assetId, isin: sold, name: "Zertifikat", shares: 5, fee_cents: 0, tax_cents: 0, currency: "EUR", external_id: null, note: "" } as const;
  await createDepotTransactions([{ ...row, trade_date: "2025-12-01", type: "buy", amount_cents: -5_000 }, { ...row, trade_date: "2026-03-01", type: "sell", amount_cents: 6_000 }]);
  const asked = async () => {
    requests = [];
    expect((await soon(refreshPrices(true))).failed).toEqual([]);
    return requests.some((url) => url.includes(sold));
  };
  expect(await asked()).toBe(true);
  later(24 * 60 * MINUTE);
  expect(await asked()).toBe(false);
  later(31 * 24 * 60 * MINUTE);
  expect(await asked()).toBe(true);
});

it("überträgt die Pause nicht auf einen anderen Anbieter", async () => {
  isBlocked = true;
  await soon(refreshPrices(true));
  clock = Date.now();
  expect(Number(await getSetting("quotes_paused_until"))).toBeGreaterThan(clock);
  await saveQuoteSettings({ enabled: true, providerId: "alpaca", privacyAccepted: true, directoryAccepted: true });
  expect(await getSetting("quotes_paused_until")).toBe("0");
  expect(getQuoteProgress().resumeAt).toBe(0);
});

import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupListings, YahooFinanceProvider } from "./YahooFinanceProvider";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("Wertpapiersuche", () => {
  it("zeigt jedes Wertpapier einmal, mit dem besten Listing in der eigenen Währung", () => {
    const apple = { quoteType: "EQUITY", longname: "Apple Inc." };
    expect(groupListings([{ ...apple, symbol: "AAPL" }, { ...apple, symbol: "APC.F" }, { ...apple, symbol: "APC.DE" }], "EUR")).toEqual([
      { name: "Apple Inc.", assetClass: "stock", symbol: "APC.DE", isin: "APC.DE" },
    ]);
    expect(groupListings([{ ...apple, symbol: "AAPL" }], "EUR")).toEqual([]);
  });

  it("findet Kryptowährungen auch über das Dollarpaar", () => {
    expect(groupListings([{ symbol: "BTC-USD", quoteType: "CRYPTOCURRENCY", shortname: "Bitcoin USD" }, { symbol: "BTC-GBP", quoteType: "CRYPTOCURRENCY", shortname: "Bitcoin GBP" }], "EUR")).toEqual([
      { name: "Bitcoin", assetClass: "crypto", symbol: "BTC-EUR", isin: "BTC" },
    ]);
  });

  it("nimmt Indizes mit und lässt Futures und Optionen weg", () => {
    const names = groupListings([{ symbol: "^GDAXI", quoteType: "INDEX", longname: "DAX" }, { symbol: "ES=F", quoteType: "FUTURE", longname: "E-Mini" }], "EUR").map((m) => m.isin);
    expect(names).toEqual(["^GDAXI"]);
  });
});

describe("Kurse in Euro", () => {
  /** Yahoo kennt zur ISIN nur New York, OpenFIGI das Kürzel in Frankfurt. */
  const requests: string[] = [];
  const answer = (url: string): unknown => {
    if (url.includes("openfigi")) return [{ data: [{ ticker: "AMZN", exchCode: "US" }, { ticker: "AMZ", exchCode: "GF" }, { ticker: "AMZ", exchCode: "GY" }] }];
    if (url.includes("/search")) return { quotes: [{ symbol: "AMZN", quoteType: "EQUITY", longname: "Amazon.com, Inc." }] };
    const currency = url.includes("AMZ.DE") ? "EUR" : "USD";
    return { chart: { result: [{ meta: { currency, instrumentType: "EQUITY", regularMarketPrice: 200, regularMarketTime: 1_766_000_000 }, timestamp: [], indicators: { quote: [{ close: [] }] } }] } };
  };
  /** Die Warteschlange lässt sich Zeit, im Test vergeht sie sofort. */
  const soon = async <T>(promise: Promise<T>): Promise<T> => {
    promise.catch(() => {});
    await vi.runAllTimersAsync();
    return promise;
  };
  let clock = Date.parse("2026-12-20T10:00:00Z");
  beforeEach(() => {
    // Jeder Test beginnt Stunden später, damit keine Pause aus dem vorigen nachwirkt.
    vi.useFakeTimers({ now: (clock += 6 * 3_600_000) });
    requests.length = 0;
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url } = (args as { request: { url: string } }).request;
      requests.push(url);
      return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(answer(url)) });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const amazon = { isin: "US0231351067", symbol: null, currency: "EUR" };

  it("findet über das Verzeichnis das deutsche Listing", async () => {
    const series = await soon(new YahooFinanceProvider(true).load(amazon, "2026-12-01"));
    expect(series).toMatchObject({ symbol: "AMZ.DE", currency: "EUR" });
  });

  it("sucht weiter, wenn eine Börse nur den letzten Kurs ohne Verlauf meldet", async () => {
    const day = 86_400;
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url } = (args as { request: { url: string } }).request;
      const isDirect = url.includes("IE00TEST0001.SG");
      const body = url.includes("openfigi")
        ? [{ data: [{ ticker: "VGLA", exchCode: "GY" }] }]
        : url.includes("/search")
          ? { quotes: [{ symbol: "IE00TEST0001.SG", quoteType: "MUTUALFUND" }] }
          : { chart: { result: [{ meta: { currency: "EUR", regularMarketPrice: 10, regularMarketTime: 1_766_000_000 }, timestamp: isDirect ? [] : [1_766_000_000 - 2 * day, 1_766_000_000 - day], indicators: { quote: [{ close: isDirect ? [] : [9, 9.5] }] } }] } };
      return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(body) });
    });
    const etf = { isin: "IE00TEST0001", symbol: null, currency: "EUR" };
    expect(await soon(new YahooFinanceProvider(true).load(etf, "2026-12-01"))).toMatchObject({ symbol: "VGLA.DE" });
    expect(await soon(new YahooFinanceProvider(false).load(etf, "2026-12-01"))).toMatchObject({ symbol: "IE00TEST0001.SG" });
  });

  it("fragt das Verzeichnis für ein großes Depot gesammelt, höchstens zehn Kennungen auf einmal", async () => {
    const batches: { idType: string; idValue: string }[][] = [];
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url, body } = (args as { request: { url: string; body?: string } }).request;
      if (!url.includes("openfigi")) return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(answer(url)) });
      const jobs = JSON.parse(body!) as { idType: string; idValue: string }[];
      batches.push(jobs);
      return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(jobs.map((_, i) => (i % 2 ? { warning: "No identifier found." } : { data: [{ ticker: "AMZ", exchCode: "GY" }] }))) });
    });
    const isins = Array.from({ length: 45 }, (_, i) => `US00000000${String(i).padStart(2, "0")}`);
    const provider = new YahooFinanceProvider(true);
    const results = await soon(Promise.allSettled(isins.map((isin) => provider.load({ isin, symbol: null, currency: "EUR" }, "2026-12-01"))));
    expect(batches.map((b) => b.length)).toEqual([10, 10, 10, 10, 5]);
    expect(batches.flat().map((j) => j.idValue).sort()).toEqual(isins);
    // Jede Antwort landet beim richtigen Wertpapier.
    const found = new Set(batches.flatMap((b) => b.filter((_, i) => i % 2 === 0).map((j) => j.idValue)));
    results.forEach((r, i) => expect(r.status).toBe(found.has(isins[i]) ? "fulfilled" : "rejected"));
  });

  it("hält ein überlastetes Verzeichnis nicht für ein Wertpapier ohne Kurs", async () => {
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url } = (args as { request: { url: string } }).request;
      return Promise.resolve(url.includes("openfigi") ? { status: 429, headers: {}, body: "" } : { status: 200, headers: {}, body: JSON.stringify(answer(url)) });
    });
    await expect(soon(new YahooFinanceProvider(true).load(amazon, "2026-12-01"))).rejects.toMatchObject({ reason: "throttled" });
  });

  it("findet ein Wertpapier über die WKN", async () => {
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url, body } = (args as { request: { url: string; body?: string } }).request;
      const reply = url.includes("openfigi")
        ? body === JSON.stringify([{ idType: "ID_WERTPAPIER", idValue: "A0RPWH" }]) && [{ data: [{ ticker: "EUNL", exchCode: "GY" }] }]
        : { quotes: url.includes("EUNL.DE") ? [{ symbol: "EUNL.DE", quoteType: "ETF", longname: "iShares Core MSCI World" }] : [] };
      return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(reply) });
    });
    expect(await soon(new YahooFinanceProvider(true).search("a0rpwh", "EUR"))).toEqual([{ name: "iShares Core MSCI World", assetClass: "etf", symbol: "EUNL.DE", isin: "EUNL.DE" }]);
  });

  it("fragt das Verzeichnis nur mit Zustimmung und nicht, wenn das Symbol schon bekannt ist", async () => {
    await expect(soon(new YahooFinanceProvider(false).load(amazon, "2026-12-01"))).rejects.toThrow("Nur Kurse in USD gefunden");
    await soon(new YahooFinanceProvider(true).load({ ...amazon, symbol: "AMZ.DE" }, "2026-12-01"));
    expect(requests.some((url) => url.includes("openfigi"))).toBe(false);
  });

  it("nimmt Aktiensplits und die Branche mit, die Yahoo ohnehin nennt", async () => {
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url } = (args as { request: { url: string } }).request;
      requests.push(url);
      const body = url.includes("/search")
        ? { quotes: [{ symbol: "SAP.DE", quoteType: "EQUITY", longname: "SAP SE", sector: "Technology" }] }
        : {
            chart: {
              result: [
                {
                  meta: { currency: "EUR", instrumentType: "EQUITY", gmtoffset: 3600 },
                  timestamp: [1_718_002_800 - 86_400, 1_718_002_800],
                  events: { splits: { "1718002800": { date: 1_718_002_800, numerator: 10, denominator: 1, splitRatio: "10:1" } } },
                  indicators: { quote: [{ close: [100, 101] }] },
                },
              ],
            },
          };
      return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(body) });
    });
    const provider = new YahooFinanceProvider(true);
    expect(await soon(provider.load({ isin: "DE0007164600", symbol: null, currency: "EUR" }, "2024-06-01"))).toMatchObject({ splits: [{ date: "2024-06-10", ratio: 10 }], sector: "technology" });
    expect(await soon(provider.sector("SAP.DE"))).toBe("technology");
    expect(requests.find((url) => url.includes("/chart/"))).toContain("events=div%7Csplit");
  });
});

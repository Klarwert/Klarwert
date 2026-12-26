import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  beforeEach(() => {
    requests.length = 0;
    vi.mocked(invoke).mockImplementation((_command, args) => {
      const { url } = (args as { request: { url: string } }).request;
      requests.push(url);
      return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(answer(url)) });
    });
  });
  const amazon = { isin: "US0231351067", symbol: null, currency: "EUR" };

  it("findet über das Verzeichnis das deutsche Listing", async () => {
    const series = await new YahooFinanceProvider(true).load(amazon, "2026-12-01");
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
    expect(await new YahooFinanceProvider(true).load(etf, "2026-12-01")).toMatchObject({ symbol: "VGLA.DE" });
    expect(await new YahooFinanceProvider(false).load(etf, "2026-12-01")).toMatchObject({ symbol: "IE00TEST0001.SG" });
  });

  it("fragt das Verzeichnis nur mit Zustimmung und nicht, wenn das Symbol schon bekannt ist", async () => {
    await expect(new YahooFinanceProvider(false).load(amazon, "2026-12-01")).rejects.toThrow("Nur Kurse in USD gefunden");
    await new YahooFinanceProvider(true).load({ ...amazon, symbol: "AMZ.DE" }, "2026-12-01");
    expect(requests.some((url) => url.includes("openfigi"))).toBe(false);
  });
});

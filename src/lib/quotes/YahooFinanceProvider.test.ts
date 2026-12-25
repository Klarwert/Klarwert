import { describe, expect, it } from "vitest";
import { groupListings } from "./YahooFinanceProvider";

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

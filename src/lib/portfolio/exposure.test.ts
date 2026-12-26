import { describe, expect, it } from "vitest";
import { countryOfStock } from "./countries";
import { exposureOf, groupExposure, type ExposureInput } from "./exposure";
import { countriesOf, indexDate, INDEXES, matchIndex, sectorsOf, type IndexKey } from "./indexData";

const etf = (name: string, more: Partial<ExposureInput> = {}): ExposureInput => ({ isin: "IE00B4L5Y983", name, assetClass: "etf", sector: null, indexKey: null, manual: [], ...more });
const stock = (isin: string, more: Partial<ExposureInput> = {}): ExposureInput => ({ isin, name: "Aktie", assetClass: "stock", sector: null, indexKey: null, manual: [], ...more });
const sum = (weights: Record<string, number>) => Object.values(weights).reduce((total, w) => total + w, 0);

describe("mitgelieferte Indizes", () => {
  it("haben alle ein Datum und Länder, die zusammen 100 % ergeben", () => {
    for (const key of Object.keys(INDEXES) as IndexKey[]) {
      expect(indexDate(key), key).toMatch(/^20\d\d-\d\d-\d\d$/);
      expect(sum(countriesOf({ key })), key).toBeCloseTo(1, 6);
      expect(sum(sectorsOf({ key })), key).toBeLessThanOrEqual(1.000001);
    }
  });

  it("stimmen in der Größenordnung", () => {
    expect(countriesOf({ key: "msci_world" }).US).toBeGreaterThan(0.6);
    expect(sectorsOf({ key: "msci_world" }).technology).toBeGreaterThan(0.2);
    // Tencent und Alibaba sind auf den Kaimaninseln eingetragen und zählen trotzdem zu China.
    expect(countriesOf({ key: "msci_em" }).CN).toBeGreaterThan(0.15);
    expect(countriesOf({ key: "msci_em" }).KY).toBeUndefined();
  });
});

describe("Index am Fondsnamen erkennen", () => {
  it.each([
    ["iShares Core MSCI World UCITS ETF USD (Acc)", { key: "msci_world" }],
    ["Amundi MSCI World Swap UCITS ETF EUR Acc", { key: "msci_world" }],
    ["Vanguard FTSE All-World UCITS ETF USD Accumulation", { key: "ftse_global" }],
    ["SPDR MSCI ACWI IMI UCITS ETF", { key: "msci_acwi" }],
    ["iShares Core MSCI EM IMI UCITS ETF USD (Acc)", { key: "msci_em_imi" }],
    ["Xtrackers MSCI Emerging Markets UCITS ETF 1C", { key: "msci_em" }],
    ["Xtrackers MSCI World Information Technology UCITS ETF 1C", { key: "msci_world", sector: "technology" }],
    ["iShares MSCI World ex-USA UCITS ETF", { key: "msci_world", without: "US" }],
    ["Vanguard S&P 500 UCITS ETF", { key: "sp500", country: "US" }],
    ["iShares Core EURO STOXX 50 UCITS ETF", { key: "euro_stoxx_50" }],
    ["iShares Core DAX® UCITS ETF (DE)", { key: "dax", country: "DE" }],
    ["iShares MDAX UCITS ETF (DE)", { country: "DE" }],
    ["Franklin FTSE Korea UCITS ETF", { country: "KR" }],
    ["Amundi MSCI Emerging Ex China UCITS ETF Acc", { key: "msci_em", without: "CN" }],
    ["Franklin FTSE Emerging ex China UCITS ETF", { key: "ftse_em", without: "CN" }],
    ["iShares Core MSCI Pacific ex-Japan UCITS ETF", { key: "pacific" }],
    ["iShares STOXX Europe 600 Media UCITS ETF (DE)", { key: "msci_europe", sector: "communication" }],
    ["iShares STOXX Europe 600 Industrial Goods & Services UCITS ETF (DE)", { key: "msci_europe", sector: "industrials" }],
  ])("%s", (name, match) => {
    expect(matchIndex(name)).toEqual(match);
  });

  it("überträgt den Index nicht auf ETFs, die bewusst davon abweichen", () => {
    for (const name of [
      "iShares MSCI World SRI UCITS ETF",
      "Xtrackers MSCI World ESG UCITS ETF 1C",
      "Xtrackers MSCI World Value UCITS ETF 1C",
      "iShares MSCI World Small Cap UCITS ETF",
      "iShares Edge MSCI World Momentum Factor UCITS ETF",
      "Vanguard FTSE All-World High Dividend Yield UCITS ETF",
      "Amundi Nasdaq-100 Daily (2x) Leveraged UCITS ETF",
      "Vanguard FTSE Developed Asia Pacific ex Japan UCITS ETF",
      "Amundi MSCI AC Asia Pacific Ex Japan UCITS ETF",
      "iShares MSCI Europe ex-UK UCITS ETF",
      "iShares STOXX Europe 600 Travel & Leisure UCITS ETF (DE)",
      "iShares STOXX Europe 600 Personal & Household Goods UCITS ETF (DE)",
    ]) {
      expect(matchIndex(name), name).toBeNull();
    }
    expect(matchIndex("Invesco S&P 500 ESG UCITS ETF")).toEqual({ country: "US", sector: undefined });
    expect(matchIndex("iShares Global Clean Energy UCITS ETF")).toBeNull();
    expect(matchIndex("VanEck Space Innovators UCITS ETF")).toBeNull();
  });
});

describe("woher die Angabe kommt", () => {
  it("nimmt Eingetragenes vor dem gewählten Index und den vor dem Namen", () => {
    const manual = [{ kind: "country" as const, key: "DE", weight_bp: 6_000 }];
    expect(exposureOf(etf("Irgendein ETF", { indexKey: "msci_world", manual }), "country")).toEqual({ weights: { DE: 0.6 }, source: "manual", index: null });
    expect(exposureOf(etf("Vanguard S&P 500 UCITS ETF", { indexKey: "japan" }), "country").weights).toEqual({ JP: 1 });
    expect(exposureOf(etf("Vanguard S&P 500 UCITS ETF"), "sector")).toMatchObject({ source: "index", index: "sp500" });
  });

  it("nimmt bei Aktien die ISIN, außer die Firma sitzt woanders", () => {
    expect(countryOfStock("DE0007164600")).toBe("DE");
    expect(countryOfStock("US01609W1027")).toBe("CN");
    expect(countryOfStock("KYG000000000")).toBeNull();
    expect(countryOfStock("AMZ.DE")).toBeNull();
    expect(exposureOf(stock("DE0007164600", { sector: "technology" }), "sector")).toEqual({ weights: { technology: 1 }, source: "stock", index: null });
    expect(exposureOf(stock("DE0007164600"), "sector").source).toBe("none");
    // Eine Aktie, die zufällig wie ein Index heißt, ist keiner.
    expect(exposureOf(stock("US0000000000", { name: "Nasdaq 100 Holdings" }), "sector").source).toBe("none");
  });

  it("trennt „keine Aktie“ von „keine Angabe“", () => {
    expect(exposureOf(etf("iShares Core Global Aggregate Bond UCITS ETF"), "country").source).toBe("not_equity");
    expect(exposureOf(etf("Xtrackers II EUR Overnight Rate Swap UCITS ETF 1C"), "sector").source).toBe("not_equity");
    expect(exposureOf(etf("Bitcoin", { assetClass: "crypto" }), "sector").source).toBe("not_equity");
    expect(exposureOf(etf("iShares China CNY Bond UCITS ETF"), "country").source).toBe("not_equity");
    expect(exposureOf(etf("L&G India INR UCITS ETF", { assetClass: "bond" }), "country").source).toBe("not_equity");
    expect(exposureOf(etf("VanEck Gold Miners UCITS ETF"), "country").source).toBe("none");
  });
});

describe("Depot aufteilen", () => {
  const position = (isin: string, valueCents: number) => ({ isin, name: isin, valueCents });
  const exposures = (entries: Record<string, ExposureInput>) =>
    new Map(Object.entries(entries).map(([isin, input]) => [isin, { country: exposureOf(input, "country"), sector: exposureOf(input, "sector") }]));

  it("verteilt jeden Cent und stellt Offenes ans Ende", () => {
    const positions = [position("A", 100_003), position("B", 33_337), position("C", 500_000), position("D", 7)];
    const map = exposures({ A: etf("iShares Core MSCI World UCITS ETF"), B: stock("DE0007164600"), C: etf("Unbekannter Fonds"), D: etf("Gold", { assetClass: "commodity" }) });
    for (const view of ["region", "country", "sector"] as const) {
      const items = groupExposure(positions, map, view);
      expect(items.reduce((total, i) => total + i.cents, 0), view).toBe(633_347);
      expect(items.slice(-2).map((i) => i.key).sort(), view).toEqual(["not_equity", "unknown"]);
    }
    const europe = groupExposure(positions, map, "region").find((i) => i.key === "europe");
    expect(europe?.parts.map((p) => p.isin)).toEqual(["B", "A"]);
  });

  it("bleibt auch bei vielen kleinen Anteilen auf den Cent genau", () => {
    const map = exposures({ A: etf("SPDR MSCI ACWI UCITS ETF") });
    const items = groupExposure([position("A", 10_000)], map, "country");
    expect(items.reduce((total, i) => total + i.cents, 0)).toBe(10_000);
    expect(items[0].key).toBe("US");
  });

  it("zeigt den Rest einer unvollständigen Eingabe als offen", () => {
    const map = exposures({ A: etf("Fonds", { manual: [{ kind: "country", key: "US", weight_bp: 7_500 }] }) });
    expect(groupExposure([position("A", 1_000)], map, "country").map((i) => [i.key, i.cents])).toEqual([["US", 750], ["unknown", 250]]);
  });
});

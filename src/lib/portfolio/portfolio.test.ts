import { describe, expect, it } from "vitest";
import { buildHoldings, normalizeSplits, type LedgerTx } from "./ledger";
import { addDays, computePerformance, dividendsByPeriod, xirr, type PricePoint } from "./performance";

const ISIN = "IE00B4L5Y983";

function tx(date: string, type: LedgerTx["type"], shares: number, amountCents: number, extra: Partial<LedgerTx> = {}): LedgerTx {
  return { assetId: 1, date, type, isin: ISIN, name: "Welt-ETF", shares, amountCents, feeCents: 0, taxCents: 0, ...extra };
}

describe("buildHoldings", () => {
  it("rechnet Verkäufe nach FIFO ab", () => {
    const [holding] = buildHoldings([
      tx("2025-01-01", "buy", 10, -100_000),
      tx("2025-02-01", "buy", 10, -200_000),
      tx("2025-03-01", "sell", 15, 300_000),
    ]);
    expect(holding.shares).toBeCloseTo(5);
    expect(holding.costCents).toBe(100_000);
    // Einstand der 15 verkauften Stücke: 10 zu 100 € + 5 zu 200 € = 2.000 €
    expect(holding.realizedGainCents).toBe(100_000);
  });

  it("weist den Gewinn vor Steuern und nach Gebühren aus", () => {
    const [holding] = buildHoldings([
      tx("2025-01-01", "buy", 1, -10_100, { feeCents: 100 }),
      tx("2025-02-01", "sell", 1, 11_500, { taxCents: 400, feeCents: 100 }),
    ]);
    expect(holding.realizedGainCents).toBe(11_900 - 10_100);
  });

  it("meldet einen Verkauf ohne erfassten Kauf als unvollständig, statt Gewinn zu erfinden", () => {
    const [holding] = buildHoldings([tx("2025-02-01", "sell", 5, 50_000)]);
    expect(holding.incomplete).toBe(true);
    expect(holding.realizedGainCents).toBe(0);
    expect(holding.shares).toBe(0);
  });

  it("verarbeitet Kauf und Verkauf am selben Tag unabhängig von der Reihenfolge in der Datei", () => {
    const [holding] = buildHoldings([tx("2025-02-01", "sell", 5, 50_000), tx("2025-02-01", "buy", 5, -40_000)]);
    expect(holding.incomplete).toBe(false);
    expect(holding.realizedGainCents).toBe(10_000);
  });

  it("trennt dasselbe Wertpapier in zwei Depots", () => {
    const holdings = buildHoldings([tx("2025-01-01", "buy", 1, -100), tx("2025-01-01", "buy", 2, -300, { assetId: 2 })]);
    expect(holdings.map((h) => [h.assetId, h.shares])).toEqual([[1, 1], [2, 2]]);
  });
});

describe("normalizeSplits", () => {
  it("rechnet Stückzahlen vor dem Split auf den heutigen Stand um", () => {
    const result = normalizeSplits([tx("2025-01-01", "buy", 2, -20_000), tx("2025-06-01", "split", 6, 0), tx("2025-07-01", "buy", 1, -2_500)]);
    expect(result.map((t) => t.shares)).toEqual([8, 1]);
    const [holding] = buildHoldings([tx("2025-01-01", "buy", 2, -20_000), tx("2025-06-01", "split", 6, 0)]);
    expect(holding.shares).toBeCloseTo(8);
    expect(holding.costCents).toBe(20_000);
  });
});

describe("xirr", () => {
  it("liefert den bekannten Zinssatz", () => {
    expect(xirr([{ date: "2025-01-01", cents: -10_000 }, { date: "2026-01-01", cents: 11_000 }])).toBeCloseTo(0.1, 6);
  });
  it("kann mit Verlusten umgehen", () => {
    expect(xirr([{ date: "2025-01-01", cents: -10_000 }, { date: "2026-01-01", cents: 5_000 }])).toBeCloseTo(-0.5, 6);
  });
  it("gibt null zurück, wenn nur eingezahlt wurde", () => {
    expect(xirr([{ date: "2025-01-01", cents: -10_000 }])).toBeNull();
  });
});

describe("computePerformance", () => {
  const prices = (points: [string, number][]): Map<string, PricePoint[]> =>
    new Map([[ISIN, points.map(([date, cents]) => ({ date, cents }))]]);

  it("TTWROR bleibt von einer späten großen Einzahlung unberührt", () => {
    // Kurs +10 %, dann Nachkauf zum Zehnfachen, dann Kurs -10 %: zeitgewichtet 1,1 * 0,9 - 1 = -1 %
    const result = computePerformance({
      transactions: [tx("2025-01-02", "buy", 10, -100_000), tx("2025-01-10", "buy", 100, -1_100_000)],
      positions: [{ assetId: 1, isin: ISIN, shares: 110, purchasePriceCents: 10_909 }],
      prices: prices([["2025-01-02", 10_000], ["2025-01-09", 11_000], ["2025-01-20", 9_900]]),
      from: "2025-01-02",
      to: "2025-01-31",
    });
    expect(result.ttwror).toBeCloseTo(-0.01, 6);
    expect(result.gainCents).toBe(110 * 9_900 - 1_200_000);
    expect(result.irr).toBeNull();
    expect(result.incompleteIsins).toEqual([]);
  });

  it("zählt Dividenden brutto zur Rendite", () => {
    const result = computePerformance({
      transactions: [tx("2025-01-02", "buy", 10, -100_000), tx("2025-06-02", "dividend", 0, 3_700, { taxCents: 1_300 })],
      positions: [{ assetId: 1, isin: ISIN, shares: 10, purchasePriceCents: 10_000 }],
      prices: prices([["2025-01-02", 10_000]]),
      from: "2025-01-02",
      to: "2025-12-31",
    });
    expect(result.ttwror).toBeCloseTo(0.05, 6);
    expect(result.dividendsCents).toBe(5_000);
    expect(result.gainCents).toBe(5_000);
  });

  it("vergleicht mit denselben Einzahlungen in den Vergleichswert", () => {
    const result = computePerformance({
      transactions: [tx("2025-01-02", "buy", 10, -100_000)],
      positions: [{ assetId: 1, isin: ISIN, shares: 10, purchasePriceCents: 10_000 }],
      prices: prices([["2025-01-02", 10_000], ["2026-01-02", 12_000]]),
      benchmark: [{ date: "2025-01-01", cents: 5_000 }, { date: "2026-01-02", cents: 7_500 }],
      from: "2025-01-02",
      to: "2026-01-02",
    });
    expect(result.endValueCents).toBe(120_000);
    expect(result.benchmarkReturn).toBeCloseTo(0.5, 6);
    expect(result.benchmarkEndValueCents).toBe(150_000);
    expect(result.irr).toBeCloseTo(0.2, 4);
  });

  it("nutzt den eigenen Kaufkurs, solange noch kein Marktkurs vorliegt", () => {
    const result = computePerformance({
      transactions: [tx("2025-01-02", "buy", 10, -100_000)],
      positions: [{ assetId: 1, isin: ISIN, shares: 10, purchasePriceCents: 10_000 }],
      prices: prices([["2025-06-01", 15_000]]),
      from: "2025-01-02",
      to: "2025-06-30",
    });
    expect(result.points[0].valueCents).toBe(100_000);
    expect(result.ttwror).toBeCloseTo(0.5, 6);
  });

  it("behandelt einen Bestand ohne erfasste Käufe als Anfangsbestand und meldet ihn", () => {
    const result = computePerformance({
      transactions: [],
      positions: [{ assetId: 1, isin: ISIN, shares: 10, purchasePriceCents: 9_000 }],
      prices: prices([["2024-12-30", 10_000], ["2025-03-01", 11_000]]),
      from: "2025-01-01",
      to: "2025-03-31",
    });
    expect(result.startValueCents).toBe(100_000);
    expect(result.ttwror).toBeCloseTo(0.1, 6);
    expect(result.incompleteIsins).toEqual([ISIN]);
  });

  it("Verkauf des gesamten Bestands hält die Rendite fest", () => {
    const result = computePerformance({
      transactions: [tx("2025-01-02", "buy", 10, -100_000), tx("2025-02-03", "sell", 10, 120_000)],
      positions: [],
      prices: prices([["2025-01-02", 10_000], ["2025-02-03", 12_000], ["2025-03-01", 1_000]]),
      from: "2025-01-02",
      to: "2025-03-31",
    });
    expect(result.endValueCents).toBe(0);
    expect(result.ttwror).toBeCloseTo(0.2, 6);
    expect(result.gainCents).toBe(20_000);
  });
});

describe("Hilfsfunktionen", () => {
  it("addDays überspringt Monatsgrenzen und Schaltjahre korrekt", () => {
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2025-03-01", -1)).toBe("2025-02-28");
  });
  it("summiert Dividenden je Jahr", () => {
    const txs = [tx("2024-05-01", "dividend", 0, 100), tx("2024-08-01", "dividend", 0, 200, { taxCents: 50 }), tx("2025-01-01", "dividend", 0, 10)];
    expect(dividendsByPeriod(txs, "year")).toEqual([{ period: "2024", cents: 350 }, { period: "2025", cents: 10 }]);
  });
});

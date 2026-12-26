import { describe, expect, it } from "vitest";
import type { DepotPosition, Security } from "@/db/types";
import { explainChange } from "./change";
import type { LedgerTx } from "./ledger";
import { annualized, breakdownItems, buildReport, type ReportInput } from "./report";

const position = (assetId: number, isin: string, shares: string, purchase: number) =>
  ({ id: assetId, asset_id: assetId, isin, name: isin, shares_amount: shares, purchase_price_cents: purchase }) as DepotPosition;
const security = (isin: string, assetClass: Security["asset_class"]) => ({ isin, name: `Name ${isin}`, asset_class: assetClass }) as Security;
const tx = (date: string, type: LedgerTx["type"], shares: number, amountCents: number, extra: Partial<LedgerTx> = {}): LedgerTx => ({
  assetId: 1, date, type, isin: "ETF", name: "ETF", shares, amountCents, feeCents: 0, taxCents: 0, ...extra,
});

const base: ReportInput = {
  positions: [position(1, "ETF", "10", 10_000), position(2, "ETF", "5", 12_000), position(1, "AKTIE", "2", 5_000)],
  transactions: [],
  prices: new Map([["ETF", [{ date: "2026-01-02", cents: 10_000 }, { date: "2026-12-23", cents: 15_000 }]]]),
  securities: new Map([["ETF", security("ETF", "etf")], ["AKTIE", security("AKTIE", "stock")]]),
  benchmarkIsin: "",
  period: "max",
  today: "2026-12-24",
};

describe("buildReport", () => {
  it("fasst dasselbe Wertpapier aus zwei Depots zusammen", () => {
    const { positions, classes } = buildReport(base);
    expect(positions[0]).toMatchObject({ isin: "ETF", name: "Name ETF", shares: 15, costCents: 160_000, valueCents: 225_000, gainCents: 65_000, assetIds: [1, 2] });
    expect(positions.reduce((sum, p) => sum + p.weight, 0)).toBeCloseTo(1);
    expect(classes).toEqual([{ assetClass: "etf", cents: 225_000 }, { assetClass: "stock", cents: 10_000 }]);
  });

  it("nimmt ohne Kurs den Einstand und kennzeichnet das", () => {
    const stock = buildReport(base).positions.find((p) => p.isin === "AKTIE");
    expect(stock).toMatchObject({ priceCents: null, priceDate: null, valueCents: 10_000, gainCents: 0 });
  });

  it("zerlegt das Ergebnis so, dass die Teile die Summe ergeben", () => {
    const { breakdown, performance } = buildReport({
      ...base,
      positions: [position(1, "ETF", "8", 10_100)],
      transactions: [
        tx("2026-01-02", "buy", 10, -101_000, { feeCents: 1_000 }),
        tx("2026-06-01", "dividend", 0, 1_500, { taxCents: 500 }),
        tx("2026-12-23", "sell", 2, 29_000, { taxCents: 1_000 }),
      ],
    });
    expect(breakdown).toMatchObject({ dividendsCents: 2_000, feesCents: 1_000, taxesCents: 1_500 });
    const { priceGainCents, dividendsCents, feesCents, taxesCents, netCents } = breakdown;
    expect(priceGainCents + dividendsCents - feesCents).toBe(performance.gainCents);
    expect(priceGainCents + dividendsCents - feesCents - taxesCents).toBe(netCents);
    // 1.200 € Bestand + 290 € Verkauf netto + 15 € Dividende netto - 1.010 € Einsatz
    expect(netCents).toBe(120_000 + 29_000 + 1_500 - 101_000);
  });

  it("beginnt frühestens mit der ersten Buchung und verkraftet ein leeres Depot", () => {
    expect(buildReport({ ...base, period: "3y", transactions: [tx("2026-05-04", "buy", 10, -100_000)] }).from).toBe("2026-05-04");
    const empty = buildReport({ ...base, positions: [], prices: new Map() });
    expect(empty).toMatchObject({ positions: [], classes: [], priceDate: null, hasTransactions: false });
  });
});

it("rechnet Renditen erst ab einem Jahr auf ein Jahr um", () => {
  expect(annualized(0.1, 200)).toBeNull();
  expect(annualized(0.21, 730)).toBeCloseTo(0.1, 3);
});

describe("Depotübertrag", () => {
  // Ausgang am 13., Eingang erst am 15.: dazwischen gehören die Stücke keinem Depot, dir aber schon.
  const moved: ReportInput = {
    ...base,
    today: "2026-07-20",
    positions: [position(2, "ETF", "10", 0)],
    prices: new Map([["ETF", [{ date: "2026-01-02", cents: 10_000 }, { date: "2026-07-14", cents: 11_000 }]]]),
    transactions: [
      tx("2026-01-02", "buy", 10, -101_000, { feeCents: 1_000 }),
      tx("2026-07-13", "transfer_out", 10, 100_000),
      tx("2026-07-15", "transfer_in", 10, 0, { assetId: 2 }),
    ],
  };

  it("lässt den Wert nicht einbrechen und zählt nicht als Ein- oder Auszahlung", () => {
    const { points, gainCents } = buildReport(moved).performance;
    const on = (date: string) => points.find((p) => p.date === date);
    expect(on("2026-07-13")).toMatchObject({ valueCents: 100_000, investedCents: 101_000 });
    expect(on("2026-07-14")).toMatchObject({ valueCents: 110_000, investedCents: 101_000 });
    expect(on("2026-07-16")).toMatchObject({ valueCents: 110_000, investedCents: 101_000 });
    expect(gainCents).toBe(9_000);
  });

  it("nimmt Kaufpreis und Kaufdatum mit ins neue Depot", () => {
    expect(buildReport(moved).positions[0]).toMatchObject({ costCents: 101_000, valueCents: 110_000, gainCents: 9_000 });
  });

  it("einzeln betrachtet verlässt das Papier das alte Depot", () => {
    const old = buildReport({ ...moved, positions: [], transactions: moved.transactions.filter((t) => t.assetId === 1) });
    expect(old.performance.endValueCents).toBe(0);
  });
});

describe("Nachvollziehen", () => {
  const input: ReportInput = {
    ...base,
    today: "2026-03-10",
    positions: [position(1, "ETF", "12", 10_000), position(1, "AKTIE", "2", 5_000)],
    prices: new Map([
      ["ETF", [{ date: "2026-01-02", cents: 10_000 }, { date: "2026-02-02", cents: 11_000 }, { date: "2026-03-02", cents: 12_000 }]],
      ["AKTIE", [{ date: "2026-01-02", cents: 5_000 }, { date: "2026-02-02", cents: 4_000 }]],
    ]),
    transactions: [
      tx("2026-01-02", "buy", 10, -100_000),
      tx("2026-01-02", "buy", 2, -10_000, { isin: "AKTIE", name: "AKTIE" }),
      tx("2026-02-02", "buy", 2, -22_100, { feeCents: 100 }),
      tx("2026-03-05", "fee", 0, -250, { isin: null }),
    ],
  };

  it("teilt die Änderung eines Tages in Kurse und Buchungen auf", () => {
    const { history } = buildReport(input);
    const change = explainChange(history, "2026-02-02", "2026-02-02", () => undefined);
    expect(change).toMatchObject({ valueChangeCents: 30_000, priceCents: 8_000, flowCents: 22_000 });
    expect(change.securities.map((s) => [s.isin, s.priceCents])).toEqual([["ETF", 10_000], ["AKTIE", -2_000]]);
    expect(change.bookings).toHaveLength(1);
  });

  it("nennt zu den Gebühren jede einzelne Buchung", () => {
    const { breakdown, history, from, to } = buildReport(input);
    const items = breakdownItems(history.transactions, "fees", from, to);
    expect(items.map((i) => [i.tx.date, i.cents])).toEqual([["2026-03-05", 250], ["2026-02-02", 100]]);
    expect(breakdown.feesCents).toBe(350);
  });
});

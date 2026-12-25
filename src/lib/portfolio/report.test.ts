import { describe, expect, it } from "vitest";
import type { DepotPosition, Security } from "@/db/types";
import { computeWealthAllocation } from "./allocation";
import type { LedgerTx } from "./ledger";
import { annualized, buildReport, type ReportInput } from "./report";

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

describe("computeWealthAllocation", () => {
  const asset = (id: number, account_type: string | null, valuable_type: string | null = null) =>
    ({ id, kind: account_type ? "account" : "valuable", account_type, valuable_type }) as Parameters<typeof computeWealthAllocation>[0][number];

  it("teilt Depots nach Anlageklassen auf und zählt Schulden getrennt", () => {
    const result = computeWealthAllocation(
      [asset(1, "giro"), asset(2, "tagesgeld"), asset(3, "depot"), asset(4, "kreditkarte"), asset(5, null, "bargeld")],
      new Map([[1, 1_000], [2, 5_000], [3, 99_999], [4, -300], [5, 50]]),
      [{ assetClass: "etf", cents: 8_000 }],
    );
    expect(result).toEqual({
      groups: [{ group: "etf", cents: 8_000 }, { group: "savings", cents: 5_000 }, { group: "cash", cents: 1_050 }],
      debtCents: 300,
    });
  });
});

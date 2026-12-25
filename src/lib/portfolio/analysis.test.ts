import { describe, expect, it } from "vitest";
import { riskFigures, yearRows } from "./analysis";
import { buildTrades, type LedgerTx } from "./ledger";
import { addDays, computePerformance, type PerformancePoint } from "./performance";
import { rebalance } from "./rebalance";
import { dueExecutions, executionDates } from "./savingsPlan";
import type { SavingsPlan } from "@/db/types";

const point = (date: string, ttwror: number, extra: Partial<PerformancePoint> = {}): PerformancePoint => ({
  date, ttwror, valueCents: 0, investedCents: 0, gainCents: 0, benchmark: null, ...extra,
});
const tx = (date: string, type: LedgerTx["type"], shares: number, amountCents: number, extra: Partial<LedgerTx> = {}): LedgerTx => ({
  assetId: 1, date, type, isin: "A", name: "A", shares, amountCents, feeCents: 0, taxCents: 0, ...extra,
});

describe("riskFigures", () => {
  it("findet den größten Rückgang mit Beginn, Tiefpunkt und Erholung", () => {
    const { maxDrawdown } = riskFigures([
      point("2026-01-01", 0), point("2026-01-02", 0.2), point("2026-01-05", 0.08), point("2026-01-06", -0.1),
      point("2026-01-07", 0.1), point("2026-01-08", 0.21), point("2026-01-09", 0.15),
    ]);
    expect(maxDrawdown).toMatchObject({ peakDate: "2026-01-02", lowDate: "2026-01-06", recoveredDate: "2026-01-08" });
    expect(maxDrawdown!.ratio).toBeCloseTo(0.9 / 1.2 - 1);
  });

  it("lässt die Erholung offen, solange der alte Höchststand nicht erreicht ist", () => {
    expect(riskFigures([point("2026-01-01", 0), point("2026-01-02", -0.3), point("2026-01-05", -0.05)]).maxDrawdown).toMatchObject({ lowDate: "2026-01-02", recoveredDate: null });
    expect(riskFigures([point("2026-01-01", 0), point("2026-01-02", 0.1)]).maxDrawdown).toBeNull();
  });

  it("rechnet die Tagesschwankung aufs Jahr hoch und lässt Wochenenden weg", () => {
    let factor = 1;
    let up = false;
    const points = Array.from({ length: 400 }, (_, i) => {
      const date = addDays("2025-01-01", i);
      if (![0, 6].includes(new Date(date).getUTCDay())) {
        factor *= up ? 1.01 : 1 / 1.01;
        up = !up;
      }
      return point(date, factor - 1);
    });
    const { volatility, sharpe } = riskFigures(points);
    expect(volatility).toBeCloseTo(Math.log(1.01) * Math.sqrt(252), 2);
    expect(sharpe).toBeLessThan(0);
    expect(riskFigures(points.slice(0, 30)).volatility).toBeNull();
  });
});

describe("yearRows", () => {
  it("teilt Rendite, Gewinn und Einzahlungen auf Monate und Jahre auf", () => {
    const [second, first] = yearRows(
      [
        point("2025-12-30", 0, { valueCents: 1000, investedCents: 1000, gainCents: 0 }),
        point("2025-12-31", 0.1, { valueCents: 1100, investedCents: 1000, gainCents: 100 }),
        point("2026-01-31", 0.21, { valueCents: 1710, investedCents: 1500, gainCents: 210 }),
        point("2026-02-01", 0.0890, { valueCents: 1539, investedCents: 1500, gainCents: 39 }),
      ],
      400,
    );
    expect(first).toMatchObject({ year: 2025, gainCents: 100, investedCents: 600, endValueCents: 1100 });
    expect(first.ttwror).toBeCloseTo(0.1);
    expect(second).toMatchObject({ year: 2026, gainCents: -61, investedCents: 500 });
    expect(second.months[0]).toBeCloseTo(0.1);
    expect(second.months[1]).toBeCloseTo(-0.1);
    expect(second.months[2]).toBeNull();
    expect(second.ttwror).toBeCloseTo(-0.01);
  });
});

describe("buildTrades", () => {
  it("ordnet einem Verkauf die ältesten Käufe zu", () => {
    const [trade] = buildTrades([
      tx("2025-01-01", "buy", 10, -100_000), tx("2025-01-11", "buy", 10, -200_000), tx("2025-01-21", "sell", 15, 290_000, { taxCents: 10_000 }),
    ]);
    // 10 Stück 20 Tage + 5 Stück 10 Tage = 250 / 15
    expect(trade).toMatchObject({ firstBuyDate: "2025-01-01", sellDate: "2025-01-21", holdingDays: 17, costCents: 200_000, proceedsCents: 300_000, gainCents: 100_000 });
  });

  it("lässt Verkäufe ohne bekannten Kaufpreis weg", () => {
    expect(buildTrades([tx("2025-01-21", "sell", 1, 100)])).toEqual([]);
  });
});

describe("Übertrag zwischen eigenen Depots", () => {
  it("verändert weder Gewinn noch Rendite", () => {
    const result = computePerformance({
      transactions: [tx("2025-01-02", "buy", 10, -10_000), tx("2025-01-05", "transfer_out", 10, 10_000), tx("2025-01-05", "transfer_in", 10, -10_000, { assetId: 2 })],
      positions: [{ assetId: 2, isin: "A", shares: 10, purchasePriceCents: 1_000 }],
      prices: new Map([["A", [{ date: "2025-01-02", cents: 1_000 }, { date: "2025-01-05", cents: 1_100 }]]]),
      from: "2025-01-02",
      to: "2025-01-06",
    });
    expect(result.gainCents).toBe(1_000);
    expect(result.ttwror).toBeCloseTo(0.1);
    expect(result.points[4].investedCents).toBe(10_000);
  });
});

describe("rebalance", () => {
  const items = [{ key: "a", valueCents: 80_000, targetBp: 7_000 }, { key: "b", valueCents: 20_000, targetBp: 3_000 }];

  it("steckt neues Geld dorthin, wo am meisten fehlt", () => {
    const rows = rebalance(items, 10_000, false);
    expect(rows.map((r) => r.changeCents)).toEqual([0, 10_000]);
    expect(rows[1].weightAfter).toBeCloseTo(30_000 / 110_000);
  });

  it("trifft mit Verkäufen das Ziel genau und verliert keinen Cent", () => {
    expect(rebalance(items, 0, true).map((r) => r.changeCents)).toEqual([-10_000, 10_000]);
    const thirds = rebalance([1, 2, 3].map((k) => ({ key: String(k), valueCents: 0, targetBp: k === 3 ? 3_334 : 3_333 })), 10_001, false);
    expect(thirds.reduce((sum, r) => sum + r.changeCents, 0)).toBe(10_001);
  });

  it("kommt mit leerem Depot und fehlenden Zielen zurecht", () => {
    expect(rebalance([], 1_000, false)).toEqual([]);
    expect(rebalance([{ key: "a", valueCents: 0, targetBp: 0 }], 1_000, false)[0].changeCents).toBe(0);
  });
});

describe("Sparplan", () => {
  const plan = { id: 1, asset_id: 1, isin: "A", name: "A", amount_cents: 10_000, fee_cents: 100, interval_months: 1, start_date: "2026-01-31", booked_until: null, created_at: "" } satisfies SavingsPlan;

  it("führt in kurzen Monaten am letzten Tag aus", () => {
    expect(executionDates(plan, "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("kauft am nächsten Handelstag und wartet, wenn der Kurs fehlt", () => {
    const prices = [{ date: "2026-02-02", cents: 1_000 }, { date: "2026-03-31", cents: 1_100 }];
    const { due, waiting } = dueExecutions(plan, prices, "2026-04-01");
    // Für den 28. Februar gibt es keinen Kurs: diese und die folgende Ausführung bleiben offen.
    expect(due).toEqual([{ scheduled: "2026-01-31", date: "2026-02-02", shares: 9.9, amountCents: -10_000, feeCents: 100 }]);
    expect(waiting).toBe(2);
    expect(dueExecutions({ ...plan, booked_until: "2026-03-31" }, prices, "2026-04-01")).toEqual({ due: [], waiting: 0 });
  });
});

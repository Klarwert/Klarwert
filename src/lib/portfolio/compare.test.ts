import { describe, expect, it } from "vitest";
import { compareGrowth, totalReturn } from "./compare";
import { addDays } from "./performance";

const days = (from: string, cents: number[]) => cents.map((c, i) => ({ date: addDays(from, i), cents: c }));
const NOTHING = { onceCents: 0, monthlyCents: 0 };

describe("totalReturn", () => {
  it("legt Ausschüttungen am Tag des Abschlags wieder an", () => {
    // Kurs fällt um die Ausschüttung: Die Rendite bleibt null.
    const growth = totalReturn(days("2026-01-01", [100, 100, 96, 96]), [{ date: "2026-01-03", cents: 4 }]);
    expect(growth[2].factor).toBeCloseTo(1, 2);
    expect(growth[3].factor).toBeCloseTo(1, 2);
  });

  it("lässt Ausschüttungen vor dem ersten Kurs weg und holt sie nach einem Feiertag nach", () => {
    expect(totalReturn(days("2026-01-05", [100, 110]), [{ date: "2025-12-01", cents: 50 }]).map((g) => g.factor)).toEqual([1, 1.1]);
    const gap = totalReturn([{ date: "2026-01-01", cents: 100 }, { date: "2026-01-05", cents: 100 }], [{ date: "2026-01-03", cents: 10 }]);
    expect(gap[1].factor).toBeCloseTo(1.1, 6);
  });
});

describe("compareGrowth", () => {
  const growth = (from: string, cents: number[]) => totalReturn(days(from, cents), []);

  it("beginnt für alle am selben Tag, sobald es das jüngste Wertpapier gibt", () => {
    const old = { key: "alt", growth: growth("2026-01-01", Array.from({ length: 40 }, (_, i) => 100 + i)) };
    const young = { key: "neu", growth: growth("2026-01-21", Array.from({ length: 20 }, () => 50)) };
    const result = compareGrowth([old, young], "2026-01-01", "2026-02-09", NOTHING);
    expect(result).toMatchObject({ from: "2026-01-21", limitedBy: "neu" });
    expect(result?.rows.map((r) => r.values[0])).toEqual([0, 0]);
    expect(result?.rows[0].total).toBeCloseTo(139 / 120 - 1, 6);
  });

  it("rechnet Einmalanlage und Sparrate mit", () => {
    const flat = { key: "a", growth: growth("2026-01-15", Array.from({ length: 60 }, () => 100)) };
    const result = compareGrowth([flat], "2026-01-15", "2026-03-15", { onceCents: 100_000, monthlyCents: 10_000 });
    expect(result?.investedCents).toBe(130_000);
    expect(result?.rows[0].endValueCents).toBe(130_000);
  });

  it("zeigt die Rendite je Kalenderjahr und lässt Wertpapiere ohne Kurse weg", () => {
    const a = { key: "a", growth: [{ date: "2024-12-30", factor: 1 }, { date: "2025-12-30", factor: 1.1 }, { date: "2026-06-30", factor: 0.99 }] };
    const result = compareGrowth([a, { key: "leer", growth: [] }].filter((s) => s.growth.length > 0), "2024-12-30", "2026-12-31", NOTHING);
    expect(result?.rows).toHaveLength(1);
    expect([...(result?.rows[0].byYear ?? [])].map(([y, r]) => [y, Number(r.toFixed(4))])).toEqual([[2024, 0], [2025, 0.1], [2026, -0.1]]);
    expect(result?.rows[0].drawdown).toBeCloseTo(-0.1, 6);
  });
});

import { describe, expect, it } from "vitest";
import { labelStep, niceTicks, smoothPath, monthTicks } from "./scale";

describe("niceTicks", () => {
  it("deckt den Bereich mit runden Werten ab", () => {
    expect(niceTicks(0, 1800)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(niceTicks(-120, 340)).toEqual([-200, 0, 200, 400]);
    expect(niceTicks(0.1, 0.4)).toEqual([0.1, 0.2, 0.3, 0.4]);
  });

  it("kommt mit gleichen und fehlenden Werten zurecht", () => {
    const ticks = niceTicks(500, 500);
    expect(ticks[0]).toBeLessThan(500);
    expect(ticks[ticks.length - 1]).toBeGreaterThan(500);
    expect(niceTicks(Infinity, -Infinity)).toEqual([0, 1]);
  });
});

it("smoothPath schwingt nicht über die Werte hinaus", () => {
  const ys = [0, 0, 100, 100, 20];
  const path = smoothPath(ys.map((y, i) => ({ x: i * 10, y })));
  const drawn = [...path.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
  expect(Math.min(...drawn)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...drawn)).toBeLessThanOrEqual(100);
});

it("labelStep lässt Beschriftungen weg, bevor sie sich berühren", () => {
  const months = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun"];
  expect(labelStep(months, 600)).toBe(1);
  expect(labelStep(months, 100)).toBeGreaterThan(1);
});

describe("monthTicks", () => {
  const days = (from: string, count: number) => Array.from({ length: count }, (_, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10));

  it("beschriftet immer den Monatsanfang in gleichen Abständen", () => {
    const dates = days("2025-12-26", 366);
    expect(monthTicks(dates, 12).map((i) => dates[i])).toEqual(["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(monthTicks(dates, 5).map((i) => dates[i])).toEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"]);
  });

  it("nimmt den ersten Stichtag des Monats, wenn nicht jeder Tag dabei ist", () => {
    const dates = ["2026-01-05", "2026-02-02", "2026-02-16", "2026-03-02"];
    expect(monthTicks(dates, 6)).toEqual([1, 3]);
  });
});

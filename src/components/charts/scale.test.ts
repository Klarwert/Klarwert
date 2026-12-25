import { describe, expect, it } from "vitest";
import { labelStep, niceTicks, smoothPath } from "./scale";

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

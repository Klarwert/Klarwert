import { describe, expect, it } from "vitest";
import { goalMonth, lastFullMonths, suggestedLimitCents } from "@/lib/planning";

describe("Budget-Vorschlag", () => {
  it("nimmt nur volle Monate, auch über den Jahreswechsel", () => {
    expect(lastFullMonths("2026-12-25")).toEqual({ from: "2026-09-01", to: "2026-11-30" });
    expect(lastFullMonths("2027-01-31")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
  });

  it("rundet auf eine übliche Zahl auf", () => {
    expect([3_700, 4_000, 12_300, 51_200, 114_900].map(suggestedLimitCents)).toEqual([4_000, 4_000, 13_000, 55_000, 120_000]);
  });
});

describe("Sparziel", () => {
  const base = { today: "2026-12-25", savedCents: 100_000, targetCents: 160_000 };
  it("nennt den Monat beim bisherigen Tempo", () => {
    expect(goalMonth({ ...base, perMonthCents: 20_000 })).toBe("2027-03-01");
    expect(goalMonth({ ...base, perMonthCents: 25_000 })).toBe("2027-03-01");
  });
  it("sagt nichts, wenn das Ziel erreicht ist oder nichts gespart wird", () => {
    expect(goalMonth({ ...base, savedCents: 160_000, perMonthCents: 20_000 })).toBeNull();
    expect(goalMonth({ ...base, perMonthCents: 0 })).toBeNull();
    expect(goalMonth({ ...base, perMonthCents: 1 })).toBeNull();
  });
});

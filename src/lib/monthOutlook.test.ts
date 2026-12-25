import { describe, expect, it } from "vitest";
import { computeMonthOutlook, nextDueDate } from "./monthOutlook";
import { toIsoDate } from "./dates";

const contract = (name: string, amountCents: number, lastPaymentDate: string | null, interval: "monthly" | "yearly" | "irregular" = "monthly") => ({
  name, amountCents, interval, lastPaymentDate,
});

describe("computeMonthOutlook", () => {
  it("zieht nur ab, was in diesem Monat noch fällig ist", () => {
    const result = computeMonthOutlook({
      today: "2026-12-10",
      incomeCents: 300_000,
      averageIncomeCents: 290_000,
      spentCents: 120_000,
      contracts: [
        contract("Strom", -8_000, "2026-11-15"),
        contract("Miete", -90_000, "2026-12-01"),
        contract("Versicherung", -40_000, "2025-12-20", "yearly"),
        contract("Unklar", -1_000, "2026-11-12", "irregular"),
      ],
    });
    expect(result.upcoming.map((u) => u.name)).toEqual(["Strom", "Versicherung"]);
    expect(result).toMatchObject({ upcomingCents: 48_000, expectedIncomeCents: 0, availableCents: 132_000 });
  });

  it("rechnet vor dem Gehaltseingang mit dem Durchschnitt", () => {
    const result = computeMonthOutlook({ today: "2026-12-10", incomeCents: 0, averageIncomeCents: 300_000, spentCents: 50_000, contracts: [] });
    expect(result).toMatchObject({ incomeCents: 300_000, expectedIncomeCents: 300_000, availableCents: 250_000 });
  });
});

describe("Kalendertage", () => {
  it("bleiben am Monatsende im richtigen Monat", () => {
    expect(nextDueDate("2026-01-31", "monthly")).toBe("2026-02-28");
    expect(nextDueDate("2026-08-31", "quarterly")).toBe("2026-11-30");
  });

  it("verschieben sich nicht durch die Zeitzone", () => {
    expect(toIsoDate(new Date(2026, 11, 1))).toBe("2026-12-01");
    expect(toIsoDate(new Date(2026, 6, 1))).toBe("2026-07-01");
  });
});

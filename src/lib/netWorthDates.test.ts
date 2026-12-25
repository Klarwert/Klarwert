import { describe, expect, it } from "vitest";
import { monthsBefore, NET_WORTH_PERIODS, netWorthDates } from "./netWorthDates";

const TODAY = "2026-12-25";

describe("netWorthDates", () => {
  it("beginnt am Anfang des Zeitraums und endet heute", () => {
    const dates = netWorthDates("1y", TODAY, "2020-01-01");
    expect(dates[0]).toBe("2025-12-25");
    expect(dates[dates.length - 1]).toBe(TODAY);
  });

  it("zeigt einen Monat tageweise", () => {
    expect(netWorthDates("1m", TODAY, null)).toHaveLength(31);
  });

  it("liefert für jeden Zeitraum wenige, aufsteigende und einmalige Tage", () => {
    for (const period of NET_WORTH_PERIODS) {
      const dates = netWorthDates(period, TODAY, "1998-05-04");
      expect(dates.length).toBeLessThanOrEqual(64);
      expect([...new Set(dates)].sort()).toEqual(dates);
    }
  });

  it("fängt nicht vor der ersten bekannten Angabe an", () => {
    expect(netWorthDates("5y", TODAY, "2026-10-03")[0]).toBe("2026-10-03");
    expect(netWorthDates("max", TODAY, "2019-03-01")[0]).toBe("2019-03-01");
  });

  it("kommt mit einer ersten Angabe von heute zurecht", () => {
    const dates = netWorthDates("max", TODAY, TODAY);
    expect(dates.length).toBeGreaterThan(1);
    expect(dates[dates.length - 1]).toBe(TODAY);
  });
});

describe("monthsBefore", () => {
  it("weicht auf den letzten Tag des Monats aus", () => {
    expect(monthsBefore("2026-03-31", 1)).toBe("2026-02-28");
    expect(monthsBefore("2026-01-15", 12)).toBe("2025-01-15");
  });
});

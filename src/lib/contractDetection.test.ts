import { describe, expect, it } from "vitest";
import { amountsConsistent, intervalOf, tokenOverlap } from "./contractPatterns";

describe("tokenOverlap", () => {
  it("liefert 1 für gleiche und 0 für ganz verschiedene oder leere Texte", () => {
    expect(tokenOverlap("Spotify AB", "Spotify AB")).toBe(1);
    expect(tokenOverlap("Spotify", "REWE")).toBe(0);
    expect(tokenOverlap("", "Spotify")).toBe(0);
    expect(tokenOverlap("Spotify", "")).toBe(0);
  });

  it("erkennt teilweise Übereinstimmung", () => {
    const score = tokenOverlap("Netflix International", "Netflix");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });
});

describe("amountsConsistent", () => {
  it("lässt höchstens 5 % Abweichung zu", () => {
    expect(amountsConsistent([-999, -999, -999])).toBe(true);
    expect(amountsConsistent([-1000, -1010, -990])).toBe(true);
    expect(amountsConsistent([-1000, -1000, -800])).toBe(false);
  });
});

describe("intervalOf", () => {
  it.each([
    ["monthly", ["2024-03-01", "2024-01-01", "2024-02-01"]],
    ["quarterly", ["2024-01-01", "2024-04-01"]],
    ["yearly", ["2024-01-01", "2025-01-01"]],
    ["irregular", ["2024-01-01", "2024-03-01"]],
    ["irregular", ["2024-01-01"]],
  ])("%s", (interval, dates) => expect(intervalOf(dates)).toBe(interval));

  it("verzeiht eine ausgefallene Zahlung", () => {
    expect(intervalOf(["2024-01-01", "2024-02-01", "2024-04-01", "2024-05-01"])).toBe("monthly");
  });

  it("lässt sich vom Durchschnitt nicht täuschen", () => {
    expect(intervalOf(["2024-01-01", "2024-01-04", "2024-03-01"])).toBe("irregular");
  });
});

import { describe, expect, it } from "vitest";
import { compareHome, compareRental, tippingPoint, type HomeInput, type RentalInput } from "./immobilie";
import { defaultDepreciation } from "./immobilieWerte";

/** Erwartete Werte aus einer unabhängigen Referenzrechnung, Abweichung höchstens ein Euro. */
const INVEST = { annualReturn: 0.06, ter: 0.002, capitalTax: 0.26375, allowanceCents: 100_000 };
const euro = (cents: number) => cents / 100;
const near = (cents: number, expected: number) => expect(Math.abs(euro(cents) - expected)).toBeLessThan(1);

const A1: HomeInput = {
  ...INVEST, priceCents: 40_000_000, sideCosts: 0.1207, equityCents: 10_000_000, renovationCents: 0, rentCents: 130_000, rate: 0.04, repayment: 0.02, fixedYears: 10,
  followUpRate: 0.045, specialCents: 0, maintenance: 0.01, adminMonthlyCents: 3_000, costGrowth: 0.02, rentGrowth: 0.02, priceGrowth: 0.02, sellingCosts: 0.0357, years: 20,
};

describe("Mieten oder kaufen", () => {
  it("durchschnittlicher Kauf in NRW: Mieten bleibt vorn", () => {
    const r = compareHome(A1);
    const last = r.rows[19];
    near(last.property, 424_640.23);
    near(last.investment, 528_336.06);
    near(last.balance, 148_519.4);
    near(r.firstMonth.payment, 1_741.4);
    near(r.firstMonth.difference, 804.73);
    near(r.rows[9].property, 207_384.13);
    near(r.rows[9].investment, 274_323.55);
    expect(r.breakEvenYear).toBeNull();
  });

  it("hohe Vergleichsmiete und Sondertilgung: Kaufen holt im elften Jahr auf", () => {
    const r = compareHome({
      ...A1, priceCents: 45_000_000, sideCosts: 0.0907, equityCents: 15_000_000, rentCents: 190_000, rate: 0.0415, repayment: 0.025, fixedYears: 15, specialCents: 500_000,
      maintenance: 0.012, adminMonthlyCents: 0, years: 30,
    });
    near(r.rows[29].property, 1_261_138.31);
    near(r.rows[29].investment, 1_053_130.67);
    expect(r.breakEvenYear).toBe(11);
  });

  it("teures Haus, kurze Haltedauer", () => {
    const r = compareHome({ ...A1, priceCents: 65_000_000, sideCosts: 0.08, equityCents: 13_000_000, rentCents: 150_000, priceGrowth: 0.01, years: 10 });
    near(r.rows[9].property, 260_749.77);
    near(r.rows[9].investment, 494_961.24);
  });

  it("findet den Kipppunkt und kommt mit Randfällen zurecht", () => {
    const rent = tippingPoint(compareHome, A1, "rentCents", 10_000, 600_000);
    expect(rent).toBeGreaterThan(A1.rentCents);
    expect(Math.abs(compareHome({ ...A1, rentCents: rent ?? 0 }).advantage)).toBeLessThan(100);
    // Ohne Kredit: Wer mehr Geld hat als das Haus kostet, legt den Rest an.
    const paid = compareHome({ ...A1, equityCents: 60_000_000, years: 1 });
    expect(paid.loan).toBe(0);
    expect(paid.buyerDepot).toBeGreaterThan(15_000_000);
    expect(tippingPoint(compareHome, A1, "rentCents", 100, 200)).toBeNull();
  });
});

const B1: RentalInput = {
  ...INVEST, priceCents: 25_000_000, sideCosts: 0.1207, equityCents: 6_000_000, rentCents: 90_000, vacancy: 0.02, adminCents: 44_000, maintenanceCents: 130_000, rate: 0.042,
  repayment: 0.02, fixedYears: 10, followUpRate: 0.045, specialCents: 0, rentGrowth: 0.02, costGrowth: 0.02, priceGrowth: 0.02, buildingShare: 0.75, depreciation: "linear2",
  incomeTax: 0.42, sellingCosts: 0.0357, years: 15,
};

describe("Immobilie oder ETF", () => {
  it("vermietete Wohnung über 15 Jahre", () => {
    const r = compareRental(B1);
    near(r.rows[0].cashflow, -2_908.36);
    near(r.rows[14].property, 193_582.22);
    near(r.rows[14].investment, 188_799.1);
    expect(r.equityReturn).toBeCloseTo(0.054, 3);
    expect(r.breakEvenYear).toBe(13);
  });

  it("Verkauf vor zehn Jahren kostet Steuern", () => {
    const r = compareRental({ ...B1, years: 8 });
    near(r.rows[7].speculationTax, 15_079.59);
    near(r.rows[7].property, 88_985.95);
    near(r.rows[7].investment, 117_281.04);
    expect(compareRental({ ...B1, years: 10 }).rows[9].speculationTax).toBe(0);
  });

  it("Neubau mit degressiver Abschreibung", () => {
    const r = compareRental({
      ...B1, priceCents: 38_000_000, sideCosts: 0.07, equityCents: 9_000_000, rentCents: 125_000, maintenanceCents: 80_000, rate: 0.0423, fixedYears: 20, priceGrowth: 0.015,
      buildingShare: 0.8, depreciation: "degressive5", years: 20,
    });
    near(r.rows[0].cashflow, 486.05);
    near(r.rows[19].property, 377_528.33);
    near(r.rows[19].investment, 290_905.5);
    expect(r.equityReturn).toBeCloseTo(0.0667, 3);
    expect(r.breakEvenYear).toBe(10);
  });

  it("wählt die Abschreibung nach Baujahr", () => {
    expect([1910, 1925, 2022, 2023].map(defaultDepreciation)).toEqual(["linear2.5", "linear2", "linear2", "linear3"]);
  });
});

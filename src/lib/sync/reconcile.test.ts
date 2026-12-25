import { describe, expect, it } from "vitest";
import { reconcile, type ReconcileExisting, type ReconcileIncoming } from "./reconcile";

function row(bookingDate: string, amountCents: number, counterparty: string, sourceId: string | null = null, purpose: string | null = null): ReconcileIncoming {
  return { bookingDate, valueDate: null, amountCents, counterparty, purpose, sourceId };
}
function stored(id: number, r: ReconcileIncoming): ReconcileExisting {
  return { ...r, id };
}

describe("reconcile", () => {
  it("erkennt dieselbe Kennung wieder, auch wenn sich Datum und Text geändert haben", () => {
    const result = reconcile(
      [row("2026-03-10", -500, "REWE Markt GmbH", "a1")],
      [stored(7, row("2026-03-02", -500, "Kartenzahlung", "a1"))],
    );
    expect(result.matches.get(0)).toBe(7);
    expect(result.unmatched).toEqual([]);
  });

  it("findet eine aus CSV importierte Buchung ohne gemeinsame Kennung", () => {
    const result = reconcile(
      [row("2026-03-03", -4210, "REWE SAGT DANKE", "api-1", "Kartenzahlung 02.03.")],
      [stored(1, row("2026-03-02", -4210, "Rewe Markt", null, "REWE SAGT DANKE 42"))],
    );
    expect(result.matches.get(0)).toBe(1);
  });

  it("behält zwei gleiche Beträge am selben Tag als zwei Buchungen", () => {
    const coffee = row("2026-03-02", -350, "Bäckerei Sommer");
    const result = reconcile([coffee, coffee], [stored(1, coffee)]);
    expect(result.matches.size).toBe(1);
    expect(result.unmatched).toHaveLength(1);
  });

  it("vergibt die exakte Übereinstimmung vor der unscharfen", () => {
    const result = reconcile(
      [row("2026-03-03", -350, "Bäckerei Sommer"), row("2026-03-02", -350, "Bäckerei Sommer")],
      [stored(1, row("2026-03-02", -350, "Bäckerei Sommer"))],
    );
    expect(result.matches.get(1)).toBe(1);
    expect(result.unmatched).toEqual([0]);
  });

  it("übernimmt neu vergebene Kennungen, ohne die Buchung zu verdoppeln", () => {
    const result = reconcile(
      [row("2026-03-02", -999, "Spotify", "neu")],
      [stored(3, row("2026-03-02", -999, "Spotify", "alt"))],
    );
    expect(result.matches.get(0)).toBe(3);
  });

  it("trennt gleiche Beträge bei verschiedenen Empfängern", () => {
    const result = reconcile(
      [row("2026-03-05", -1000, "Lidl")],
      [stored(1, row("2026-03-02", -1000, "Aral Tankstelle"))],
    );
    expect(result.unmatched).toEqual([0]);
  });

  it("ordnet nichts zu, wenn der Betrag abweicht", () => {
    const result = reconcile([row("2026-03-02", -1001, "Lidl")], [stored(1, row("2026-03-02", -1000, "Lidl"))]);
    expect(result.unmatched).toEqual([0]);
  });
});

describe("reconcile: Kennungen der Bank", () => {
  const coffee = (id: number, date: string, sourceId: string | null) => ({
    id,
    sourceId,
    bookingDate: date,
    valueDate: null,
    amountCents: -350,
    counterparty: "Bäckerei Sommer",
    purpose: null,
  });

  it("hält zwei gleiche Buchungen mit verschiedenen Kennungen auseinander", () => {
    const { unmatched } = reconcile([coffee(0, "2026-03-03", "b")], [coffee(1, "2026-03-02", "a")]);
    expect(unmatched).toEqual([0]);
  });

  it("erkennt Buchungen auch dann wieder, wenn die Bank jedes Mal neue Kennungen vergibt", () => {
    const days = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"];
    const { matches, unmatched } = reconcile(
      days.map((d, i) => coffee(0, d, `neu-${i}`)),
      days.slice(0, 3).map((d, i) => coffee(i + 1, d, `alt-${i}`)),
    );
    expect(matches.size).toBe(3);
    expect(unmatched).toEqual([3]);
  });
});

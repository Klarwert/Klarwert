import { describe, expect, it } from "vitest";
import { payeeName, splitTransferText } from "./payeeName";

describe("payeeName", () => {
  it.each([
    ["Outgoing transfer for Max Mustermann (DE89370400440532013000)", "Max Mustermann"],
    ["Sepa Direct Debit transfer to Beispiel Energie GmbH", "Beispiel Energie GmbH"],
    ["DM.Drogerie.Markt/Augsburg", "DM Drogerie Markt"],
    ["Norma/Kempten", "Norma"],
    ["SumUp..Beispielcafe/Kempten", "SumUp Beispielcafe"],
    ["Stadtwerke GmbH ..", "Stadtwerke GmbH"],
    ["Booking.com", "Booking.com"],
    ["www.bahn.de", "www.bahn.de"],
    ["Müller / Meier GbR", "Müller / Meier GbR"],
    ["REWE Markt", "REWE Markt"],
  ])("%s → %s", (raw, clean) => expect(payeeName(raw)).toBe(clean));

  it("liest die IBAN aus dem Überweisungstext", () => {
    expect(splitTransferText("Incoming transfer from Erika Beispiel (DE89370400440532013000)")).toEqual({ name: "Erika Beispiel", iban: "DE89370400440532013000" });
    expect(splitTransferText("Savings plan execution")).toBeNull();
  });
});

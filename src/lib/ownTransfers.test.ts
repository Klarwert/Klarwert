import { describe, expect, it } from "vitest";
import { detectInvestment, isOwnName, judgeTransfer, type OwnAccount, type TransferSide } from "./ownTransfers";

const account = (over: Partial<OwnAccount> = {}): OwnAccount => ({ id: 1, name: "Girokonto", account_type: "giro", identifier: null, default_sparzweck_id: null, ...over });
const side = (over: Partial<TransferSide> = {}): TransferSide => ({ booking_date: "2026-03-06", counterparty: "Unbekannt", purpose: null, counterpartyIban: null, account: account(), ...over });
const NAMES = ["Max Mustermann"];

describe("judgeTransfer", () => {
  it("die IBAN entscheidet, in beide Richtungen", () => {
    const saving = side({ account: account({ id: 2, identifier: "DE99" }) });
    expect(judgeTransfer(side({ counterpartyIban: "DE99" }), saving, NAMES)).toBe("sure");
    expect(judgeTransfer(saving, side({ counterpartyIban: "DE99" }), NAMES)).toBe("sure");
    expect(judgeTransfer(side({ counterpartyIban: "DE11", counterparty: "Max Mustermann" }), saving, NAMES)).toBe("no");
  });

  it("übernimmt eindeutige Hinweise auf beiden Seiten, auch über ein langes Wochenende", () => {
    const out = side({ counterparty: "Max Mustermann" });
    const into = side({ booking_date: "2026-03-10", counterparty: "Mustermann, Max" });
    expect(judgeTransfer(out, into, NAMES)).toBe("sure");
    expect(judgeTransfer(out, { ...into, booking_date: "2026-03-12" }, NAMES)).toBe("no");
  });

  it("schlägt mit nur einem Hinweis vor und verlangt ohne Hinweis zeitliche Nähe", () => {
    expect(judgeTransfer(side({ purpose: "Umbuchung" }), side({ booking_date: "2026-03-10" }), NAMES)).toBe("likely");
    expect(judgeTransfer(side(), side({ booking_date: "2026-03-08" }), NAMES)).toBe("weak");
    expect(judgeTransfer(side(), side({ booking_date: "2026-03-09" }), NAMES)).toBe("no");
  });

  it("erkennt den Kontonamen im Text, aber keine Allerweltswörter", () => {
    const c24 = side({ account: account({ id: 2, name: "C24 Girokonto" }) });
    expect(judgeTransfer(side({ counterparty: "C24 Bank" }), c24, [])).toBe("likely");
    expect(judgeTransfer(side({ counterparty: "Bank Konto" }), c24, [])).toBe("weak");
  });
});

describe("isOwnName", () => {
  it("verlangt den vollen Namen, die Reihenfolge ist egal", () => {
    expect(isOwnName("Herr Max Mustermann", NAMES)).toBe(true);
    expect(isOwnName("MUSTERMANN MAX", NAMES)).toBe(true);
    expect(isOwnName("Erika Mustermann", NAMES)).toBe(false);
    expect(isOwnName("M. Mustermann", NAMES)).toBe(false);
    // Eine Abkürzung zählt nur, wenn sie genau so eingetragen ist.
    expect(isOwnName("Mustermann, M.", ["Mustermann, M."])).toBe(true);
    expect(isOwnName("Mustermann, M. und Erika", ["Mustermann, M."])).toBe(false);
    expect(isOwnName("Jürgen Groß", ["Juergen Gross"])).toBe(true);
  });
});

describe("detectInvestment", () => {
  const detect = (counterparty: string, purpose: string | null = null, amount_cents = -5000) => detectInvestment({ counterparty, purpose, amount_cents });

  it("erkennt Broker, Wertpapierkäufe, Bausparen und Vorsorge", () => {
    expect(detect("Trade Republic Bank GmbH")).toBe("wertpapieranlage");
    expect(detect("DKB AG", "WERTPAPIERABRECHNUNG ISIN XX0000000001")).toBe("wertpapieranlage");
    expect(detect("Bausparkasse Schwäbisch Hall")).toBe("bausparen");
    expect(detect("Alte Leipziger", "Riester-Vertrag 123")).toBe("private_rentenversicherung");
  });

  it("lässt Erträge, Steuern, Gebühren und Käufe im Laden in Ruhe", () => {
    expect(detect("DKB AG", "Dividende ISIN XX0000000001", 1200)).toBeNull();
    expect(detect("Flatex", "Depotgebühr")).toBeNull();
    expect(detect("Buchhandlung", "Buch über Trade Republic")).toBeNull();
    expect(detect("REWE")).toBeNull();
  });
});

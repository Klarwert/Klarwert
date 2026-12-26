import { describe, expect, it } from "vitest";
import { defaultMerchants } from "@/db/seedMerchants";
import categories from "@/locales/de/categories.json";
import { detectInvestment } from "@/lib/ownTransfers";
import { isCapitalIncome, isSalary, keywordCategory } from "./keywords";

const tx = (purpose: string | null, amount_cents = -1_000, counterparty = "Unbekannt") => ({ purpose, amount_cents, counterparty });

describe("keywordCategory", () => {
  it.each([
    ["Kindergeld KG12345", 25_500, "einnahmen.staatliche_leistung_foerderung"],
    ["Miete Januar Wohnung 4", -85_000, "wohnen.miete_wohngeld"],
    ["Miete Januar Wohnung 4", 85_000, "einnahmen.mieteinnahmen"],
    ["Abschlag Strom 01/2026", -8_900, "wohnen.strom"],
    ["Gasabschlag Februar", -7_000, "wohnen.gas"],
    ["Hausgeld WEG Musterstr.", -21_000, "wohnen.wohnnebenkosten"],
    ["Privathaftpflicht Beitrag 2026", -6_500, "versicherung.haftpflichtversicherung"],
    ["KFZ-Haftpflicht A-BC 123", -31_000, "mobilitaet.kfz_versicherung"],
    ["Hundehaftpflicht", -5_000, "versicherung.tierversicherung"],
    ["Auslandsreisekrankenversicherung", -1_500, "versicherung.reiseversicherung"],
    ["Zahnzusatzversicherung", -1_500, "versicherung.kranken_zusatzversicherung"],
    ["Darlehensrate 3", -40_000, "bank_kredit.kredittilgung_zinsen"],
    ["Spende Winterhilfe", -5_000, "freizeit_hobbies_soziales.kirche_spende"],
    ["Pizza gestern", -1_250, "freizeit_hobbies_soziales.restaurant_cafe_bar"],
    ["Depotgebühr Q1", -1_250, "bank_kredit.bankgebuehren"],
    ["Bargeldauszahlung", -10_000, "bank_kredit.barauszahlung"],
    ["Kita-Beitrag März", -19_000, "kinder.kinderbetreuung_gruppen"],
  ])("%s (%i)", (purpose, cents, key) => expect(keywordCategory(tx(purpose, cents))).toBe(key));

  it.each(["Visa Debitkartenumsatz Essen", "Bestellung 4711", "Stromberg Staffel 2", "Gastgeschenk", null])("rät nicht bei „%s“", (purpose) => expect(keywordCategory(tx(purpose))).toBeNull());

  it("erkennt Gebühren beim Broker und Bargeld, wenn nur der Name etwas sagt", () => {
    expect(keywordCategory(tx("Fremde Spesen und Provision", -99, "Trade Republic Bank GmbH"))).toBe("bank_kredit.bankgebuehren");
    expect(keywordCategory(tx(null, -5_000, "Geldautomat Hauptstr. 1"))).toBe("bank_kredit.barauszahlung");
  });

  it("nennt nur Kategorien, die es gibt", () => {
    const used = new Set(["Kindergeld", "Rente", "Kfz-Steuer", "Mobilfunk", "Glasfaser", "Fahrkarte", "Zahnarzt", "Flugticket", "Ferienwohnung"].map((p) => keywordCategory(tx(p, p === "Kindergeld" || p === "Rente" ? 100 : -100))));
    for (const key of used) expect(Object.keys(categories)).toContain(key);
    for (const { categoryKey } of defaultMerchants()) if (categoryKey) expect(Object.keys(categories)).toContain(categoryKey);
  });
});

describe("Depot und Kapitalerträge", () => {
  it.each(["Dividende Apple Inc.", "Bardividende", "Ertragsgutschrift Fonds", "Festgeldzinsen", "Dividend for ISIN US0378331005", "Kupon Anleihe"])("%s ist Kapitaleinkommen", (purpose) =>
    expect(isCapitalIncome(tx(purpose, 1_234))).toBe(true));

  it("Steuern auf Erträge gehören dazu, Sollzinsen und Mietzins nicht", () => {
    expect(isCapitalIncome(tx("Kapitalertragsteuer", -321))).toBe(true);
    expect(isCapitalIncome(tx("Vorabpauschale 2026", -321))).toBe(true);
    expect(isCapitalIncome(tx("Sollzinsen", -321))).toBe(false);
    expect(isCapitalIncome(tx("Mietzins", 321))).toBe(false);
  });

  it.each(["Kauf 12 Stk. US0378331005", "Aktienkauf Allianz", "ETF Sparplan", "Wertpapierabrechnung", "Fondsanteile"])("%s ist Geldanlage", (purpose) =>
    expect(detectInvestment(tx(purpose))).toBe("wertpapieranlage"));

  it.each(["Beispiel Aktiengesellschaft Rechnung", "Kauf auf Rechnung 4711", "Order 12345", "DE89370400440532013000 Kauf"])("%s ist keine", (purpose) => expect(detectInvestment(tx(purpose))).toBeNull());

  it("Gehalt nur bei Eingang", () => {
    expect(isSalary(tx("Lohn/Gehalt 01.26", 300_000))).toBe(true);
    expect(isSalary(tx("Gehaltsabrechnung Jan", 300_000))).toBe(true);
    expect(isSalary(tx("Gehalt", -300_000))).toBe(false);
  });
});

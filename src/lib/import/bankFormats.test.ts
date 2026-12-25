import { describe, expect, it } from "vitest";
import { guessColumnRoles, hasInvertedAmounts } from "@/lib/import/heuristics";
import { buildParsedFile, detectHeaderRowIndex, parseRawGrid } from "@/lib/import/parseFile";
import { parseRows } from "@/lib/import/runImport";

/** Liest eine Datei so, wie es der Import tut, ganz ohne Vorlage für die Bank. */
async function read(lines: string[], invertAmounts = false) {
  const raw = await parseRawGrid(new File([lines.join("\n")], "umsaetze.csv"));
  const headerRow = detectHeaderRowIndex(raw.grid);
  if (headerRow === null) throw new Error("Kopfzeile nicht erkannt");
  const file = buildParsedFile(raw, headerRow);
  const { roles, certain } = guessColumnRoles(file.headers, file.rows);
  const { parsed, skipped } = parseRows({
    assetId: 1,
    filename: "umsaetze.csv",
    profileId: null,
    headers: file.headers,
    rows: file.rows,
    roleToIndex: roles,
    extractCounterpartyFromPurpose: roles.counterparty === undefined && roles.counterparty_outgoing === undefined,
    invertAmounts,
    dateFormat: file.detected.dateFormat,
    decimalFormat: file.detected.decimalFormat,
    mode: "upsert",
    currentBalanceInput: null,
  });
  return { certain, skipped, file, rows: parsed.map((r) => [r.booking_date, r.counterparty, r.purpose, r.amount_cents]) };
}

/** Kopfzeilen aus echten Exporten, Buchungen erfunden. */
const FORMATS: { bank: string; lines: string[]; expected: unknown[][] }[] = [
  {
    bank: "Sparkasse",
    lines: [
      '"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Glaeubiger ID";"Mandatsreferenz";"Kundenreferenz (End-to-End)";"Sammlerreferenz";"Lastschrift Ursprungsbetrag";"Auslagenersatz Ruecklastschrift";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"',
      '"DE00";"02.11.26";"02.11.26";"FOLGELASTSCHRIFT";"Beitrag November";"DE1";"M1";"NOTPROVIDED";"";"";"";"Sportverein";"DE11";"GENO";"-25,00";"EUR";"Umsatz gebucht"',
      '"DE00";"03.11.26";"03.11.26";"ENTGELTABSCHLUSS";"Entgelt";"";"";"";"";"";"";"";"";"";"-4,90";"EUR";"Umsatz gebucht"',
      '"DE00";"04.11.26";"04.11.26";"KARTENZAHLUNG";"Einkauf";"";"";"";"";"";"";"Supermarkt";"";"";"-12,30";"EUR";"Umsatz vorgemerkt"',
    ],
    expected: [
      ["2026-11-02", "Sportverein", "Beitrag November", -2500],
      ["2026-11-03", "ENTGELTABSCHLUSS", "Entgelt", -490],
    ],
  },
  {
    bank: "Volksbank",
    lines: [
      "Bezeichnung Auftragskonto;IBAN Auftragskonto;BIC Auftragskonto;Bankname Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;IBAN Zahlungsbeteiligter;BIC (SWIFT-Code) Zahlungsbeteiligter;Buchungstext;Verwendungszweck;Betrag;Waehrung;Saldo nach Buchung;Bemerkung;Gekennzeichneter Umsatz;Glaeubiger ID;Mandatsreferenz",
      "Giro;DE00;GENO;Volksbank;02.11.2026;02.11.2026;Stadtwerke;DE11;GENO;Lastschrift;Abschlag;-1.085,50;EUR;2.000,00;;;;",
    ],
    expected: [["2026-11-02", "Stadtwerke", "Abschlag", -108550]],
  },
  {
    bank: "Postbank und Deutsche Bank",
    lines: [
      "Umsätze",
      "Konto;Filial-/Kontonummer;IBAN;Währung",
      "Giro;123;DE00;EUR",
      "Letzter Kontostand;;;;2000,00;EUR",
      "Buchungstag;Wert;Umsatzart;Begünstigter / Auftraggeber;Verwendungszweck;IBAN / Kontonummer;BIC;Kundenreferenz;Mandatsreferenz;Gläubiger ID;Fremde Gebühren;Betrag;Abweichender Empfänger;Anzahl der Aufträge;Anzahl der Schecks;Soll;Haben;Währung",
      "2.11.2026;2.11.2026;SEPA Überweisung;Vermieter;Miete;DE11;GENO;;;;;-850,00;;;;-850,00;;EUR",
      "13.11.2026;13.11.2026;Gutschrift;Arbeitgeber GmbH;Gehalt;DE22;GENO;;;;;2.750,10;;;;;2.750,10;EUR",
      "Kontostand;13.11.2026;;;2000,00;EUR",
    ],
    expected: [
      ["2026-11-02", "Vermieter", "Miete", -85000],
      ["2026-11-13", "Arbeitgeber GmbH", "Gehalt", 275010],
    ],
  },
  {
    bank: "Commerzbank",
    lines: [
      "Buchungstag;Wertstellung;Umsatzart;Buchungstext;Betrag;Währung;IBAN Kontoinhaber;Kategorie;Sender;Empfänger;Verwendungszweck",
      "02.11.2026;02.11.2026;Überweisung;Miete an Vermieter;-850,00;EUR;DE00;Wohnen;Ich;Vermieter;Miete",
      "03.11.2026;03.11.2026;Gutschrift;Gehalt von Arbeitgeber;2750,10;EUR;DE00;Einkommen;Arbeitgeber GmbH;Ich;Gehalt",
    ],
    expected: [
      ["2026-11-02", "Vermieter", "Miete", -85000],
      ["2026-11-03", "Arbeitgeber GmbH", "Gehalt", 275010],
    ],
  },
  {
    bank: "ING mit Vorspann",
    lines: [
      "Umsatzanzeige;Datei erstellt am: 05.11.2026 10:00",
      "",
      "IBAN;DE00",
      "Kontoname;Girokonto",
      "Bank;ING",
      "Kunde;Anna Vogel",
      "Saldo;1.234,56;EUR",
      "Buchung;Wertstellungsdatum;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Referenz;Saldo;Währung;Betrag;Währung",
      "02.11.2026;02.11.2026;Supermarkt;Lastschrift;Einkauf;R1;1.234,56;EUR;-42,50;EUR",
    ],
    expected: [["2026-11-02", "Supermarkt", "Einkauf", -4250]],
  },
  {
    bank: "comdirect",
    lines: [
      ';\n"Umsätze Girokonto";"Zeitraum: 30 Tage";',
      '"Neuer Kontostand";"1.234,56 EUR";',
      "",
      '"Buchungstag";"Wertstellung (Valuta)";"Vorgang";"Buchungstext";"Umsatz in EUR";',
      '"02.11.2026";"02.11.2026";"Lastschrift";" Auftraggeber: Stadtwerke Buchungstext: Abschlag November Ref. X1";"-85,50";',
      '"offen";"--";"Kartenzahlung";" Buchungstext: Supermarkt";"-12,00";',
      '"Alter Kontostand";"1.320,06 EUR";',
    ],
    expected: [["2026-11-02", "Stadtwerke", "Abschlag November Ref. X1", -8550]],
  },
  {
    bank: "N26",
    lines: [
      '"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)","Original Amount","Original Currency","Exchange Rate"',
      '2026-11-02,2026-11-02,"Café, Mitte",,Presentment,,Hauptkonto,-4.5,-4.5,EUR,1',
    ],
    expected: [["2026-11-02", "Café, Mitte", null, -450]],
  },
  {
    bank: "Consorsbank",
    lines: [
      "Buchung ;Valuta;Sender / Empfänger;IBAN;BIC;Buchungstext;Verwendungszweck;Kategorie;Stichwörter;Umsatz geteilt;Betrag;Währung",
      "02.11.2026;02.11.2026;Vermieter;DE11;GENO;Überweisung;Miete;Wohnen;;;-850,00;EUR",
    ],
    expected: [["2026-11-02", "Vermieter", "Miete", -85000]],
  },
  {
    bank: "Revolut",
    lines: [
      "Art,Produkt,Datum des Beginns,Datum des Abschlusses,Beschreibung,Betrag,Gebühr,Währung,Status,Kontostand",
      "Kartenzahlung,Aktuell,2026-11-01 18:20:11,2026-11-02 09:00:00,Supermarkt,-12.30,0.00,EUR,ABGESCHLOSSEN,100.00",
      "Kartenzahlung,Aktuell,2026-11-03 18:20:11,,Tankstelle,-50.00,0.00,EUR,RÜCKGÄNGIG GEMACHT,",
    ],
    expected: [["2026-11-02", "Supermarkt", null, -1230]],
  },
  {
    bank: "bunq",
    lines: ['Date;Interest Date;Amount;Account;Counterparty;Name;Description', '2026-11-02;2026-11-02;-1.085,50;NL00;NL11;Vermieter;Miete'],
    expected: [["2026-11-02", "Vermieter", "Miete", -108550]],
  },
  {
    bank: "PayPal",
    lines: [
      '"Datum","Uhrzeit","Zeitzone","Name","Typ","Status","Währung","Brutto","Gebühr","Netto","Absender E-Mail-Adresse","Empfänger E-Mail-Adresse","Transaktionscode","Lieferadresse","Adress-Status","Artikelbezeichnung"',
      '"02.11.2026","10:00:00","CET","Onlineshop","Zahlung","Abgeschlossen","EUR","-19,99","0,00","-19,99","a@example.org","b@example.org","T1","","","Buch"',
      '"03.11.2026","10:00:00","CET","Onlineshop","Zahlung","Ausstehend","EUR","-5,00","0,00","-5,00","a@example.org","b@example.org","T2","","","Stift"',
    ],
    expected: [["2026-11-02", "Onlineshop", "Buch", -1999]],
  },
  {
    bank: "Finanzguru",
    lines: [
      "Buchungstag;Referenzkonto;Name Referenzkonto;Betrag;Kontostand;Waehrung;Beguenstigter/Auftraggeber;IBAN Beguenstigter/Auftraggeber;Verwendungszweck;E-Ref;Mandatsreferenz;Glaeubiger-ID;Analyse-Hauptkategorie;Analyse-Unterkategorie",
      "2026-11-02;DE00;Giro;-42.5;100;EUR;Supermarkt;DE11;Einkauf;;;;Lebensmittel;Supermarkt",
    ],
    expected: [["2026-11-02", "Supermarkt", "Einkauf", -4250]],
  },
];

describe("Kontoauszüge ohne eigene Vorlage", () => {
  it.each(FORMATS)("$bank", async ({ lines, expected }) => {
    const result = await read(lines);
    expect(result.certain).toBe(true);
    expect(result.rows).toEqual(expected);
  });

  it("American Express: Ausgaben ohne Minus, Tag vor Monat", async () => {
    const lines = [
      "Datum,Beschreibung,Karteninhaber,Konto #,Betrag,Weitere Details,Erscheint auf Ihrer Abrechnung als,Adresse,Stadt,PLZ,Land,Betreff,Kategorie",
      '02/11/2026,SUPERMARKT,ANNA VOGEL,-1001,"42,50",,SUPERMARKT,,,,,1,Einkauf',
      '13/11/2026,ZAHLUNG ERHALTEN,ANNA VOGEL,-1001,"-300,00",,ZAHLUNG,,,,,2,',
    ];
    const { file } = await read(lines);
    expect(hasInvertedAmounts(file.headers, [], false)).toBe(true);
    const { rows } = await read(lines, true);
    expect(rows.map(([date, name, , cents]) => [date, name, cents])).toEqual([
      ["2026-11-02", "SUPERMARKT", -4250],
      ["2026-11-13", "ZAHLUNG ERHALTEN", 30000],
    ]);
  });

  it("dreht das Vorzeichen nur bei Kreditkarten um", () => {
    expect(hasInvertedAmounts(["Datum", "Betrag"], ["10,00", "5,00", "-3,00"], true)).toBe(true);
    expect(hasInvertedAmounts(["Datum", "Betrag"], ["10,00", "5,00", "-3,00"], false)).toBe(false);
    expect(hasInvertedAmounts(["Datum", "Betrag"], ["-10,00", "-5,00", "3,00"], true)).toBe(false);
  });

  it("rät nach dem Inhalt, wenn die Spaltennamen unbekannt sind", async () => {
    const { certain, rows } = await read(["Tag;Euro;Wer;Wofür genau", "02.11.2026;-42,50;Laden;Einkauf am Montag"]);
    expect(certain).toBe(false);
    expect(rows).toEqual([["2026-11-02", "Laden", "Einkauf am Montag", -4250]]);
  });

  it("überspringt ein Datum, das es nicht gibt", async () => {
    const { rows, skipped } = await read(["Buchungstag;Betrag;Empfänger", "31.02.2026;-1,00;Laden", "01.03.2026;-2,00;Laden"]);
    expect(rows).toHaveLength(1);
    expect(skipped).toBe(1);
  });
});

import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { isDepotFile, parseDepotCsv } from "./depotCsv";

/** Kopfzeilen wie in echten Exporten, die Werte sind erfunden. */
const parse = (text: string) => parseDepotCsv(Papa.parse<string[]>(text.trim(), { skipEmptyLines: true }).data)!;

describe("parseDepotCsv", () => {
  it("Scalable Capital: Betrag ohne Gebühr, Storno und Kontobewegungen bleiben draußen", () => {
    const { transactions, skipped } = parse(`
date;time;status;reference;description;assetType;type;isin;shares;price;amount;fee;tax;currency
2026-01-05;10:00:00;Executed;"R1";"Welt ETF";Security;Savings plan;IE00B4L5Y983;1,234567;81,00;-100,00;0,00;0,00;EUR
2026-01-06;10:00:00;Executed;"R2";"SAP SE";Security;Buy;DE0007164600;5;200,00;-1.000,00;0,99;0,00;EUR
2026-01-07;10:00:00;Cancelled;"R3";"SAP SE";Security;Buy;DE0007164600;5;200,00;-1.000,00;0,99;0,00;EUR
2026-01-08;10:00:00;Executed;"R4";"Einzahlung";Cash;Deposit;;;;500,00;0,00;0,00;EUR
2026-01-09;10:00:00;Executed;"R5";"SAP SE";Security;Sell;DE0007164600;2;210,00;420,00;0,99;10,00;EUR
2026-01-10;10:00:00;Executed;"R6";"SAP SE";Security;Security transfer;DE0007164600;3;210,00;0,00;0,00;0,00;EUR
2026-01-11;10:00:00;Executed;"R7";"SAP SE";Security;Corporate action;DE0007164600;3;;;;;EUR`);
    expect(transactions.map((t) => [t.type, t.shares, t.amountCents, t.feeCents, t.taxCents])).toEqual([
      ["buy", 1.234567, -10_000, 0, 0],
      ["buy", 5, -100_099, 99, 0],
      ["sell", 2, 40_901, 99, 1_000],
      ["transfer_in", 3, -63_000, 0, 0],
    ]);
    expect(transactions[0]).toMatchObject({ externalId: "R1", date: "2026-01-05", isin: "IE00B4L5Y983", name: "Welt ETF" });
    expect(skipped).toEqual([{ reason: "type", label: "Corporate action", count: 1 }]);
  });

  it("Portfolio Performance: Betrag enthält Gebühren schon", () => {
    const { transactions } = parse(`
Datum;Typ;Wert;Buchungswährung;Bruttobetrag;Währung Bruttobetrag;Wechselkurs;Gebühren;Steuern;Stück;ISIN;WKN;Ticker-Symbol;Wertpapiername;Notiz
2025-03-03T00:00;Kauf;1.004,90;EUR;1.000,00;EUR;;4,90;0,00;10;IE00B4L5Y983;A0RPWH;;Welt ETF;Erster Kauf
2025-06-03T00:00;Dividende;7,36;EUR;10,00;EUR;;0,00;2,64;10;DE0007164600;716460;;SAP SE;
2025-07-03T00:00;Umbuchung (Eingang);500,00;EUR;;;;0,00;0,00;5;IE00B4L5Y983;A0RPWH;;Welt ETF;
2025-08-03T00:00;Einlage;500,00;EUR;;;;0,00;0,00;;;;;;
2025-09-03T00:00;Steuerrückerstattung;3,00;EUR;;;;0,00;0,00;;DE0007164600;;;SAP SE;`);
    expect(transactions.map((t) => [t.type, t.shares, t.amountCents, t.feeCents, t.taxCents])).toEqual([
      ["buy", 10, -100_490, 490, 0],
      ["dividend", 0, 736, 0, 264],
      ["transfer_in", 5, -50_000, 0, 0],
      ["tax", 0, 300, 0, 0],
    ]);
  });

  it("DEGIRO: Verkauf nur am Vorzeichen erkennbar, eine Order in zwei Teilen", () => {
    const { transactions } = parse(`
Datum,Uhrzeit,Produkt,ISIN,Referenzbörse,Ausführungsort,Anzahl,Kurs,,Wert in Lokalwährung,,Wert EUR,Wechselkurs,AutoFX-Gebühr,Transaktionsgebühren und/oder Fremdkosten EUR,Gesamt EUR,Order-ID,
03-02-2026,09:04,WELT ETF,IE00B4L5Y983,XET,XETA,6,"100,0000",EUR,"-600,00",EUR,"-600,00",,"0,00","-1,00","-601,00",,abc
03-02-2026,09:04,APPLE INC,US0378331005,NDQ,ARCX,2,"200,0000",USD,"-400,00",USD,"-370,00","1,0811","-0,93","-2,00","-372,93",o1,
04-02-2026,09:04,APPLE INC,US0378331005,NDQ,ARCX,-1,"210,0000",USD,"210,00",USD,"195,00","1,0811","-0,49","-1,00","193,51",o1,`);
    expect(transactions.map((t) => [t.type, t.shares, t.amountCents, t.externalId])).toEqual([
      ["buy", 6, -60_100, null],
      ["buy", 2, -37_293, null],
      ["sell", 1, 19_351, null],
    ]);
  });

  it("flatex: Kopfzeile mit leeren Spalten, kein Betrag, Art steckt im Text", () => {
    const { transactions } = parse(`
Nummer;Buchtag;Valuta;ISIN;Bezeichnung;Nominal;;Buchungsinformationen;TA-Nr.;Kurs;;Depot
1;02.03.2026;04.03.2026;DE0007164600;SAP SE;10,00;Stk.;Ausführung ORDER Kauf DE0007164600;111;200,50;EUR;123
2;05.03.2026;07.03.2026;DE0007164600;SAP SE;-4,00;Stk.;Ausführung ORDER Verkauf DE0007164600;112;210,00;EUR;123
3;09.03.2026;09.03.2026;DE0007164600;SAP SE;5,00;Stk.;Depotübertrag;113;0,00;EUR;123`);
    expect(transactions.map((t) => [t.date, t.type, t.shares, t.amountCents])).toEqual([
      ["2026-03-02", "buy", 10, -200_500],
      ["2026-03-05", "sell", 4, 84_000],
      ["2026-03-09", "transfer_in", 5, 0],
    ]);
  });

  it("Interactive Brokers: englische Zahlen, Datum ohne Trennzeichen, Dollar wird gemeldet", () => {
    const { transactions, skipped } = parse(`
"Buy/Sell","TradeDate","ISIN","Quantity","TradePrice","TradeMoney","CurrencyPrimary","IBCommission","IBCommissionCurrency"
"BUY","20260105","IE00B4L5Y983","12","100.125","1201.5","EUR","-1.25","EUR"
"SELL","20260106","IE00B4L5Y983","-2","101.5","-203","EUR","-1.25","EUR"
"BUY","20260106","US0378331005","2","200","400","USD","-1","USD"`);
    expect(transactions.map((t) => [t.date, t.type, t.amountCents, t.feeCents])).toEqual([["2026-01-05", "buy", -120_275, 125], ["2026-01-06", "sell", 20_175, 125]]);
    expect(skipped).toEqual([{ reason: "currency", label: "USD", count: 1 }]);
  });

  it("Kryptobörsen: Kürzel statt ISIN, Euro ist kein Wertpapier", () => {
    const bitpanda = parse(`
"Disclaimer: Beispieltext"
Transaction ID,Timestamp,Transaction Type,In/Out,Amount Fiat,Fiat,Amount Asset,Asset,Asset market price,Asset market price currency,Asset class,Product ID,Fee,Fee asset,Spread,Spread Currency,Tax Fiat
t1,2026-02-01T10:00:00+01:00,deposit,incoming,500.00,EUR,-,EUR,-,-,Fiat,-,0.00,EUR,-,-,0.00
t2,2026-02-02T10:00:00+01:00,buy,outgoing,100.00,EUR,0.00125000,BTC,80000.00,EUR,Cryptocurrency,1,-,-,-,-,0.00`);
    expect(bitpanda.transactions).toEqual([expect.objectContaining({ externalId: "t2", type: "buy", isin: "BTC", shares: 0.00125, amountCents: -10_000, assetClass: "crypto" })]);

    const bitvavo = parse(`
Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address
Europe/Berlin,2026-02-03,10:00:00,buy,ETH,0.5,EUR,2000,EUR,-1002.5,EUR,2.5,Completed,x1,
Europe/Berlin,2026-02-04,10:00:00,sell,ETH,-0.1,EUR,2100,EUR,209.5,EUR,0.5,Completed,x2,`);
    expect(bitvavo.transactions.map((t) => [t.type, t.isin, t.shares, t.amountCents, t.feeCents])).toEqual([["buy", "ETH", 0.5, -100_250, 250], ["sell", "ETH", 0.1, 20_950, 50]]);
  });

  it("erkennt Monat vor Tag, wenn die Datei es beweist", () => {
    const { transactions } = parse(`
Date,Type,ISIN,Shares,Price
01/05/2026,Buy,IE00B4L5Y983,1.5,100.25
01/25/2026,Buy,IE00B4L5Y983,2,100.50`);
    expect(transactions.map((t) => t.date)).toEqual(["2026-01-05", "2026-01-25"]);
    expect(transactions[0].amountCents).toBe(-15_038);
  });

  it("hält einen Kontoauszug nicht für eine Depotdatei", () => {
    expect(isDepotFile([["Buchungstag", "Verwendungszweck", "Betrag"], ["01.01.2026", "Miete", "-900,00"]])).toBe(false);
  });
});

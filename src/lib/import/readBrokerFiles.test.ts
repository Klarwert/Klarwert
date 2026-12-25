import { describe, expect, it } from "vitest";
import { mergeDepotTransactions, readBrokerFiles } from "@/lib/import/readBrokerFiles";
import type { SyncDepotTransaction } from "@/lib/sync/types";

const file = (name: string, lines: string[]) => new File([lines.join("\n")], name);
const HEADER = "Datum;Typ;Wert;Buchungswährung;Bruttobetrag;Währung Bruttobetrag;Wechselkurs;Gebühren;Steuern;Stück;ISIN;WKN;Ticker-Symbol;Wertpapiername;Notiz";
const BUY = "2026-03-02T00:00;Kauf;1.001,00;EUR;;;;1,00;0,00;10;IE00B4L5Y983;;;Welt-ETF;";

describe("readBrokerFiles", () => {
  it("Portfolio Performance: ein Kauf in Depot- und Kontoumsätzen zählt einmal, die Dividende kommt dazu", async () => {
    const result = await readBrokerFiles([
      file("depot.csv", [HEADER, BUY]),
      file("konto.csv", [HEADER, "2026-01-02T00:00;Einlage;2.000,00;EUR;;;;;;;;;;;", BUY, "2026-06-02T00:00;Dividende;12,50;EUR;;;;0,00;2,50;10;IE00B4L5Y983;;;Welt-ETF;"]),
    ]);
    expect(result.depot.map((tx) => [tx.date, tx.type, tx.shares, tx.amountCents])).toEqual([
      ["2026-03-02", "buy", 10, -100100],
      ["2026-06-02", "dividend", 0, 1250],
    ]);
    expect([result.firstDate, result.lastDate]).toEqual(["2026-03-02", "2026-06-02"]);
  });

  it("nennt den Grund, wenn eine Datei nicht passt", async () => {
    await expect(readBrokerFiles([file("a.pdf", ["%PDF"])])).rejects.toMatchObject({ problem: "pdf", filename: "a.pdf" });
    await expect(readBrokerFiles([file("giro.csv", ["Buchungstag;Betrag;Empfänger", "02.03.2026;-1,00;Laden"])])).rejects.toMatchObject({ problem: "account" });
    await expect(readBrokerFiles([file("x.csv", ["a;b", "1;2"])])).rejects.toMatchObject({ problem: "unknown" });
  });
});

describe("mergeDepotTransactions", () => {
  const tx = (date: string): SyncDepotTransaction => ({
    externalId: null, date, type: "buy", isin: "IE00B4L5Y983", name: "ETF", shares: 1, amountCents: -100, feeCents: 0, taxCents: 0, currency: "EUR",
  });

  it("behält zwei gleiche Käufe in einer Datei, zählt überlappende Zeiträume aber nicht doppelt", () => {
    const merged = mergeDepotTransactions([[tx("2026-01-01"), tx("2026-01-01")], [tx("2026-01-01"), tx("2026-02-01")]]);
    expect(merged.map((t) => t.date)).toEqual(["2026-01-01", "2026-01-01", "2026-02-01"]);
  });
});

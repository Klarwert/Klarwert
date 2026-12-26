import { describe, expect, it } from "vitest";
import { isTradeRepublicExport, parseTradeRepublicCsv } from "./tradeRepublicCsv";

const HEADER =
  '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id","counterparty_name","counterparty_iban","payment_reference","mcc_code"';

let id = 0;
function line(fields: Record<string, string>): string {
  const names = HEADER.replace(/"/g, "").split(",");
  const values = { currency: "EUR", transaction_id: `t${(id += 1)}`, account_type: "DEFAULT", ...fields } as Record<string, string>;
  return names.map((n) => `"${values[n] ?? ""}"`).join(",");
}

const parse = (...lines: string[]) => parseTradeRepublicCsv([`\uFEFF${HEADER}`, ...lines].join("\n"));

describe("Trade-Republic-Export", () => {
  it("erkennt das Format an den Spaltennamen", () => {
    expect(isTradeRepublicExport(HEADER.replace(/"/g, "").split(","))).toBe(true);
    expect(isTradeRepublicExport(["Datum", "Betrag", "Beschreibung"])).toBe(false);
  });

  it("rechnet Kauf, Verkauf und Dividende mit Gebühren und Steuern", () => {
    const result = parse(
      line({ date: "2026-03-28", category: "CASH", type: "DIVIDEND", asset_class: "STOCK", name: "Global Net Lease", symbol: "US3793782018", shares: "181.6", amount: "29.580000", tax: "-7.80" }),
      line({ date: "2026-03-06", category: "TRADING", type: "BUY", asset_class: "STOCK", name: "Apple", symbol: "US0378331005", shares: "0.223214", price: "25.5", amount: "-5.69", fee: "-1.00" }),
      line({ date: "2026-03-07", category: "TRADING", type: "SELL", asset_class: "STOCK", name: "Apple", symbol: "US0378331005", shares: "-0.223214", price: "25", amount: "5.58", fee: "-1.00" }),
    );
    expect(result.depot.map((t) => [t.type, t.shares, t.amountCents, t.feeCents, t.taxCents])).toEqual([
      ["buy", 0.223214, -669, 100, 0],
      ["sell", 0.223214, 458, 100, 0],
      ["dividend", 0, 2178, 0, 780],
    ]);
    expect(result.cash.map((t) => t.depotKind)).toEqual(["buy", "sell", "dividend"]);
    expect(result.cashTotalCents).toBe(-669 + 458 + 2178);
    expect(result.unknown).toEqual([]);
  });

  it("führt Saveback als Einnahme und Kartenzahlungen als Ausgabe", () => {
    const result = parse(
      line({ date: "2026-05-02", category: "CASH", type: "BENEFITS_SAVEBACK", asset_class: "FUND", symbol: "IE0032895942", amount: "4.31", description: "Your Saveback payment" }),
      line({ date: "2026-05-03", category: "CASH", type: "CARD_TRANSACTION", name: "Bäckerei", amount: "-3.50" }),
    );
    expect(result.depot).toEqual([]);
    expect(result.cash.map((t) => [t.counterparty, t.amountCents])).toEqual([["Your Saveback payment", 431], ["Bäckerei", -350]]);
  });

  it("verbindet eine Rückzahlung mit dem Abgang der Stücke", () => {
    const result = parse(
      line({ date: "2026-06-01", category: "CORPORATE_ACTION", type: "FINAL_MATURITY", asset_class: "BOND", name: "Bund", symbol: "DE0001102309", shares: "-10" }),
      line({ date: "2026-06-02", category: "CASH", type: "FINAL_MATURITY", asset_class: "BOND", name: "Bund", symbol: "DE0001102309", amount: "1000" }),
    );
    expect(result.depot.map((t) => [t.type, t.shares, t.amountCents])).toEqual([["sell", 10, 100_000]]);
    expect(result.unknown).toEqual([]);
  });

  it("hebt stornierte Käufe auf und meldet Unbekanntes statt zu raten", () => {
    const result = parse(
      line({ date: "2026-06-01", category: "TRADING", type: "BUY", symbol: "X", shares: "1", amount: "-10" }),
      line({ date: "2026-06-01", category: "TRADING", type: "BUY_CANCELLED", symbol: "X", shares: "-1", amount: "10" }),
      line({ date: "2026-06-03", category: "TRADING", type: "WUNDERTUETE", symbol: "X", shares: "1", amount: "-10" }),
    );
    expect(result.depot).toEqual([]);
    expect(result.unknown).toEqual([{ label: "TRADING / WUNDERTUETE", count: 1 }]);
  });

  it("liest auch die ältere Fassung mit Semikolon", () => {
    const text = "datetime;date;account_type;category;type;asset_class;name;symbol;shares;price;amount;fee;tax;currency;original_amount;original_currency;fx_rate;description;transaction_id;value_date\n2024-03-01T08:30:00Z;2024-03-01;DEFAULT;CASH;INTEREST_PAYMENT;;;;;;50.00;;-7.50;EUR;;;;Interest;a1;2024-03-01";
    expect(parseTradeRepublicCsv(text).cash).toEqual([expect.objectContaining({ syncId: "a1", amountCents: 4250, counterparty: "Trade Republic Zinsen" })]);
  });
});

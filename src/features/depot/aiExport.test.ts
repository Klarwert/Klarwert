import { beforeEach, describe, expect, it } from "vitest";
import type { DepotPosition, SavingsPlan, Security } from "@/db/types";
import type { LedgerTx } from "@/lib/portfolio/ledger";
import { addDays, type PricePoint } from "@/lib/portfolio/performance";
import { buildReport, type ReportInput } from "@/lib/portfolio/report";
import { useSettingsStore } from "@/stores/settingsStore";
import { buildAiText, fittingQuestions, questionText, type AiExportData } from "./aiExport";

const WORLD = "IE00B4L5Y983";
const SHARE = "DE0007164600";

/** Täglicher Kurs, der gleichmäßig von `start` nach `end` läuft */
function series(from: string, days: number, start: number, end: number): PricePoint[] {
  return Array.from({ length: days + 1 }, (_, i) => ({ date: addDays(from, i), cents: start + ((end - start) * i) / days }));
}

const position = (isin: string, name: string, shares: string, purchase: number) =>
  ({ id: 1, asset_id: 1, isin, name, shares_amount: shares, purchase_price_cents: purchase }) as DepotPosition;
const tx = (date: string, type: LedgerTx["type"], isin: string, shares: number, amountCents: number, extra: Partial<LedgerTx> = {}): LedgerTx => ({
  assetId: 1, date, type, isin, name: isin, shares, amountCents, feeCents: 0, taxCents: 0, ...extra,
});
const plan = (name: string, isin: string, amount: number, months: number) =>
  ({ id: 1, asset_id: 1, isin, name, amount_cents: amount, fee_cents: 0, interval_months: months, start_date: "2026-01-01", booked_until: null, created_at: "" }) as SavingsPlan;

const input: ReportInput = {
  positions: [position(WORLD, "MSCI World", "80", 10_000), position(SHARE, "SAP | Stamm", "10", 20_000)],
  transactions: [
    tx("2024-07-01", "buy", WORLD, 80, -801_000, { feeCents: 1_000 }),
    tx("2024-07-01", "buy", SHARE, 10, -200_000),
    tx("2026-05-04", "dividend", SHARE, 0, 1_500, { taxCents: 500 }),
  ],
  prices: new Map([
    [WORLD, series("2024-07-01", 908, 10_000, 15_000)],
    [SHARE, series("2024-07-01", 908, 20_000, 30_000)],
  ]),
  benchmark: series("2024-07-01", 908, 10_000, 15_000),
  securities: new Map([[SHARE, { isin: SHARE, name: "SAP | Stamm", asset_class: "stock" } as Security], [WORLD, { isin: WORLD, name: "MSCI World", asset_class: "etf" } as Security]]),
  benchmarkIsin: WORLD,
  period: "max",
  today: "2026-12-26",
};

const data = (change: Partial<ReportInput> = {}, rest: Partial<AiExportData> = {}): AiExportData => ({ report: buildReport({ ...input, ...change }), targets: [], plans: [], exposures: new Map(), ...rest });

beforeEach(() => useSettingsStore.setState({ privacyMode: false }));

describe("buildAiText", () => {
  it("nennt ohne Freigabe weder Beträge noch Stückzahlen", () => {
    const text = buildAiText(data({}, { plans: [plan("Weltdepot", WORLD, 15_000, 1), plan("Quartal", SHARE, 15_000, 3)] }), ["Wie sieht es aus?"], false);
    expect(text).not.toMatch(/€|Stück|15\.000|12\.000|\| 80 \||\b150\b/);
    expect(text).toContain("| MSCI World | IE00B4L5Y983 | ETF | 80,0 % | +50,0 % |");
    expect(text).toContain(`Weltdepot (${WORLD}): monatlich, 75,0 % meiner Sparrate`);
    // 150 € im Monat und 150 € im Quartal sind 2.400 € im Jahr, bei 15.000 € Depotwert
    expect(text).toContain("Zusammen im Jahr: 16,0 % des Depotwerts");
    expect(text).toContain("Beträge habe ich weggelassen.");
  });

  it("nennt Beträge auf Wunsch, auch wenn Thesarium sie gerade verdeckt", () => {
    useSettingsStore.setState({ privacyMode: true });
    const text = buildAiText(data({}, { plans: [plan("Weltdepot", WORLD, 15_000, 1)] }), [], true);
    expect(text).toContain("Wert: 15.000,00 €");
    expect(text).toContain("| 80 | 12.000,00 € |");
    expect(text).toContain("150,00 € monatlich");
    expect(text).toContain("Gebühren seit Beginn: 10,00 € (0,07 % des Depotwerts)");
    expect(text).not.toContain("••••");
  });

  it("stellt die Fragen voran und zerreißt die Tabelle nicht", () => {
    const text = buildAiText(data(), ["Erste?", "Zweite?"], false);
    expect(text).toContain("## Meine Fragen\n\n1. Erste?\n2. Zweite?");
    expect(text).toContain("| SAP / Stamm |");
    expect(buildAiText(data(), [], false)).not.toContain("## Meine Fragen");
  });

  it("vergleicht die Rendite mit dem Index, insgesamt und je Jahr", () => {
    const text = buildAiText(data(), [], false);
    expect(text).toMatch(/MSCI World zum Vergleich: \+50,0 %, pro Jahr \+17,\d %/);
    expect(text).toMatch(/\| 2025 \| \+\d+,\d % \| \+\d+,\d % \|/);
  });

  it("vergleicht nur volle Jahre, wenn der Index später beginnt", () => {
    const late = series("2025-03-01", 665, 10_000, 15_000);
    const text = buildAiText(data({ prices: new Map([...input.prices, [WORLD, late]]), benchmark: late }), [], false);
    expect(text).not.toContain("zum Vergleich:");
    expect(text).toMatch(/\| 2025 \| [^|]+ \| – \|/);
    expect(text).toMatch(/\| 2026 \| [^|]+ \| \+\d+,\d % \|/);
    expect(text).toContain("Kurse für MSCI World gibt es erst ab 01.03.2025.");
  });

  it("stellt Ziele dem heutigen Stand gegenüber", () => {
    const targets: AiExportData["targets"] = [
      { kind: "class", key: "etf", weight_bp: 7_000 },
      { kind: "class", key: "bond", weight_bp: 3_000 },
      { kind: "security", key: "LU0000000000", weight_bp: 10_000 },
    ];
    const text = buildAiText(data({}, { targets }), [], false);
    expect(text).toContain("- ETF: Ziel 70,0 %, heute 80,0 %\n- Anleihen: Ziel 30,0 %, heute 0,0 %");
    expect(text).not.toContain("LU0000000000");
  });

  it("sagt, was in den Daten fehlt", () => {
    const text = buildAiText(data({ transactions: [], prices: new Map([[WORLD, input.prices.get(WORLD)!]]) }), [], false);
    expect(text).toContain("Käufe und Verkäufe sind nicht erfasst.");
    expect(text).toContain("Ohne aktuellen Kurs, zum Kaufpreis gerechnet: SAP | Stamm");
    expect(text).toMatch(/SAP \/ Stamm .* – \|/);
  });

  it("kommt mit einem Depot zurecht, in dem alles verkauft ist", () => {
    const sold = [...input.transactions, tx("2026-12-01", "sell", WORLD, 80, 1_190_000), tx("2026-12-01", "sell", SHARE, 10, 295_000)];
    const text = buildAiText(data({ positions: [], transactions: sold }), [], false);
    expect(text).not.toMatch(/NaN|Infinity|null|undefined/);
    expect(text).not.toContain("## Positionen");
    expect(text).toContain("## Rendite vom");
  });
});

it("bietet nur Fragen an, zu denen es Daten gibt", () => {
  expect(fittingQuestions(data())).not.toContain("targets");
  expect(fittingQuestions(data({ benchmark: undefined, benchmarkIsin: "" }))).not.toContain("benchmark");
  expect(questionText("benchmark", data().report)).toBe("Warum lief mein Depot anders als der MSCI World?");
});

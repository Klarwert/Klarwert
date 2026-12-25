import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createCategory } from "@/db/repositories/categories";
import { getCategoryTotals, getDashboardKpis } from "@/db/repositories/dashboard";
import { getTransactionTotals, listTransactions, searchTerms } from "@/db/repositories/transactions";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

const RANGE = { dateFrom: "2026-01-01", dateTo: "2026-01-31" };
const FILTER = { from: "2026-01-01", to: "2026-01-31" };

let counter = 0;
async function insert(cents: number, fields: Record<string, unknown> = {}) {
  const db = await getDb();
  counter += 1;
  const row = { asset_id: 1, booking_date: "2026-01-15", counterparty: "Test", purpose: "", amount_cents: cents, source: "import", fingerprint: `t${counter}`, ...fields };
  const keys = Object.keys(row);
  const marks = keys.map((_, i) => `$${i + 1}`);
  await db.execute(`insert into transactions (${keys.join(", ")}) values (${marks.join(", ")})`, Object.values(row));
}

let parent: number;
let child: number;

beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  const db = await getDb();
  await db.execute("insert into assets (id, name, kind, account_type) values (1, 'Giro', 'account', 'giro')");
  parent = await createCategory({ name: "Essen", color: "#112233" });
  child = await createCategory({ name: "Kantine", color: "#112233", parent_id: parent });
  await insert(300000, { counterparty: "Arbeitgeber" });
  await insert(-1250, { category_id: parent, purpose: "Pizza" });
  await insert(-800, { category_id: child });
  await insert(-5000);
  await insert(-20000, { is_saving: 1 });
  await insert(-99900, { is_transfer: 1 });
  await insert(-700, { exclude_from_stats: 1 });
});

describe("Vom Diagramm zu den Buchungen", () => {
  it("zeigt zu jeder Kennzahl genau die Buchungen, aus denen sie entstanden ist", async () => {
    const kpis = await getDashboardKpis(FILTER, "month");
    const sum = async (flow: "income" | "expense" | "saving") => (await getTransactionTotals({ ...RANGE, scope: { flow } })).sumCents;
    expect(await sum("income")).toBe(kpis.incomeCents);
    expect(-(await sum("expense"))).toBe(kpis.expensesCents);
    expect(-(await sum("saving"))).toBe(kpis.savingCents);
  });

  it("trifft je Kategorie denselben Betrag, samt Unterkategorien und Buchungen ohne Kategorie", async () => {
    const totals = await getCategoryTotals(FILTER, "expense");
    expect(totals.map((c) => [c.categoryId, c.cents])).toEqual([[null, 5000], [parent, 2050]]);
    for (const { categoryId, cents } of totals) {
      expect((await getTransactionTotals({ ...RANGE, scope: { flow: "expense", categoryIds: [categoryId] } })).sumCents).toBe(-cents);
    }
    const both = await getTransactionTotals({ ...RANGE, scope: { flow: "expense", categoryIds: [parent, null] } });
    expect(both).toEqual({ count: 3, sumCents: -7050 });
  });

  it("verbindet den Ausschnitt mit Suche und Sortierung", async () => {
    const rows = await listTransactions({ ...RANGE, scope: { flow: "expense" }, sortBy: "amount_cents", sortDir: "asc" });
    expect(rows.map((r) => r.amount_cents)).toEqual([-5000, -1250, -800]);
    expect(await getTransactionTotals({ ...RANGE, scope: { flow: "expense" }, search: "12,50" })).toEqual({ count: 1, sumCents: -1250 });
    expect((await getTransactionTotals({ search: "15.1.2026" })).count).toBe(7);
    expect((await getTransactionTotals({ search: "pizza" })).count).toBe(1);
    expect((await getTransactionTotals({ search: "Kantine" })).count).toBe(1);
  });

  it("eine Erstattung mindert die Ausgabe ihrer Kategorie und ist keine Einnahme", async () => {
    await insert(450, { category_id: child });
    const kpis = await getDashboardKpis(FILTER, "month");
    expect([kpis.incomeCents, kpis.expensesCents]).toEqual([300000, 5000 + 1250 + 800 - 450]);
    expect((await getCategoryTotals(FILTER, "expense")).find((c) => c.categoryId === parent)?.cents).toBe(1600);
    expect((await getCategoryTotals(FILTER, "income")).map((c) => c.cents)).toEqual([300000]);
  });

  it("vom Sparen geht ab, was zurückgeholt wurde, und ein Eingang auf dem Sparkonto zählt dazu", async () => {
    await insert(5000, { is_saving: 1, is_transfer: 1 });
    const db = await getDb();
    await db.execute("insert into assets (id, name, kind, account_type) values (2, 'Tagesgeld', 'account', 'tagesgeld')");
    await insert(700, { asset_id: 2, is_saving: 1, is_transfer: 1 });
    expect((await getDashboardKpis(FILTER, "month")).savingCents).toBe(20000 - 5000 + 700);
  });

  it("eine leere Auswahl findet nichts statt alles", async () => {
    expect((await getTransactionTotals({ scope: { categoryIds: [] } })).count).toBe(0);
  });
});

describe("searchTerms", () => {
  it("übersetzt Beträge und Daten, lässt anderen Text aber stehen", () => {
    expect(searchTerms("1.234,5 €").amount).toBe("%12345%");
    expect(searchTerms("24.12.").date).toBe("%-12-24%");
    expect(searchTerms("REWE")).toEqual({ text: "%REWE%", amount: "%REWE%", date: "%REWE%" });
  });
});

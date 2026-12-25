import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { createDepotTransactions, updateDepotTransaction, type DepotTransactionInput } from "@/db/repositories/depotTransactions";
import { bookExecutions, createSavingsPlan, listSavingsPlans, listTargets, saveTargets } from "@/db/repositories/portfolioPlanning";
import type { DepotPosition, DepotTransaction } from "@/db/types";
import { sharesOn, splitDelta, transferCost } from "@/lib/portfolio/bookings";
import { parseShares } from "@/lib/portfolio/ledger";
import { applyDepotSync } from "@/lib/sync/applyDepotSync";
import type { SyncDepotTransaction } from "@/lib/sync/types";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

const ISIN = "IE00B4L5Y983";
let depot: number;

beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  depot = await createAsset({ name: "Depot", kind: "account", account_type: "depot", owner_ids: [] });
});

const buy = (trade_date: string, shares: number, amount: number, asset_id = depot): DepotTransactionInput => ({
  asset_id, trade_date, type: "buy", isin: ISIN, name: "Welt-ETF", shares, amount_cents: -amount, fee_cents: 0, tax_cents: 0, currency: "EUR", external_id: null,
});
const rows = async () => (await getDb()).select<DepotTransaction[]>("select * from depot_transactions order by trade_date, id");
const holdings = async () =>
  (await (await getDb()).select<DepotPosition[]>("select * from depot_positions order by asset_id")).map((p) => [p.asset_id, parseShares(p.shares_amount), Math.round(p.purchase_price_cents)]);

describe("Depotbuchungen", () => {
  it("berechnet den Bestand nach Eintragen, Ändern und Umbuchen neu", async () => {
    const other = await createAsset({ name: "Zweitdepot", kind: "account", account_type: "depot", owner_ids: [] });
    await createDepotTransactions([buy("2026-01-02", 10, 100_000), buy("2026-02-02", 10, 120_000)]);
    expect(await holdings()).toEqual([[depot, 20, 11_000]]);

    const [, second] = await rows();
    await updateDepotTransaction(second.id, buy("2026-02-02", 5, 60_000));
    expect(await holdings()).toEqual([[depot, 15, 10_667]]);

    await updateDepotTransaction(second.id, buy("2026-02-02", 5, 60_000, other));
    expect(await holdings()).toEqual([[depot, 10, 10_000], [other, 5, 12_000]]);
  });

  it("eine geänderte Importbuchung kommt beim nächsten Import derselben Datei nicht doppelt zurück", async () => {
    const imported: SyncDepotTransaction = { externalId: null, date: "2026-01-02", type: "buy", isin: ISIN, name: "ETF", shares: 10, amountCents: -100_000, feeCents: 0, taxCents: 0, currency: "EUR" };
    await applyDepotSync(depot, { positions: null, transactions: [imported] }, "import");
    await updateDepotTransaction((await rows())[0].id, buy("2026-01-03", 10, 100_100));
    await applyDepotSync(depot, { positions: null, transactions: [imported] }, "import");
    expect((await rows()).map((r) => [r.trade_date, r.amount_cents])).toEqual([["2026-01-03", -100_100]]);
  });

  it("Split und Übertrag rechnen mit dem Bestand am Buchungstag", async () => {
    await createDepotTransactions([buy("2026-01-02", 10, 100_000), buy("2026-03-02", 10, 200_000)]);
    const all = await rows();
    expect(sharesOn(all, ISIN, "2026-02-01")).toBe(10);
    expect(splitDelta(all, ISIN, "2026-02-01", 4)).toBe(30);
    // Zuerst gehen die ältesten Stücke: 10 zu 100 €, dann 5 zu 200 €.
    expect(transferCost(all, ISIN, "2026-04-01", 15)).toBe(200_000);
    expect(transferCost(all, ISIN, "2026-02-01", 15)).toBe(0);
  });
});

describe("Planung", () => {
  it("ersetzt Ziele je Art und lässt die anderen stehen", async () => {
    await saveTargets("security", [{ key: ISIN, weightBp: 7000 }, { key: "DE0007164600", weightBp: 3000 }]);
    await saveTargets("class", [{ key: "etf", weightBp: 10_000 }]);
    await saveTargets("security", [{ key: ISIN, weightBp: 10_000 }, { key: "DE0007164600", weightBp: 0 }]);
    expect((await listTargets()).map((t) => [t.kind, t.key, t.weight_bp]).sort()).toEqual([["class", "etf", 10_000], ["security", ISIN, 10_000]]);
  });

  it("bucht fällige Sparraten und merkt sich, bis wohin", async () => {
    await createSavingsPlan({ asset_id: depot, isin: ISIN, name: "Welt-ETF", amount_cents: 10_000, fee_cents: 0, interval_months: 1, start_date: "2026-01-02", booked_until: null });
    const [plan] = await listSavingsPlans();
    await bookExecutions(plan, [
      { scheduled: "2026-01-02", date: "2026-01-02", shares: 1, amountCents: -10_000, feeCents: 0 },
      { scheduled: "2026-02-02", date: "2026-02-02", shares: 0.8, amountCents: -10_000, feeCents: 0 },
    ], "EUR");
    expect(await holdings()).toEqual([[depot, 1.8, 11_111]]);
    expect((await listSavingsPlans())[0].booked_until).toBe("2026-02-02");
  });
});

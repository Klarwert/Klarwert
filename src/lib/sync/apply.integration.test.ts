import { beforeAll, describe, expect, it } from "vitest";
import { getDb, __setTestDatabase } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { createAsset, listAssets } from "@/db/repositories/assets";
import { listDepotPositions } from "@/db/repositories/depot";
import { bookSplit } from "@/db/repositories/exposure";
import { getCurrentBalances } from "@/db/repositories/networth";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { applyCashSync } from "./applyCashSync";
import { applyDepotSync } from "./applyDepotSync";
import type { SyncCashTransaction, SyncDepotTransaction } from "./types";

beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await runMigrations();
});

let counter = 0;
const account = (type: "giro" | "depot") =>
  createAsset({ name: `Konto ${(counter += 1)}`, kind: "account", account_type: type, owner_ids: [] });

async function balance(assetId: number): Promise<number> {
  const assets = (await listAssets()).filter((a) => a.id === assetId);
  return (await getCurrentBalances(assets)).get(assetId) ?? 0;
}

const tx = (syncId: string | null, bookingDate: string, amountCents: number, counterparty: string): SyncCashTransaction => ({
  syncId,
  bookingDate,
  valueDate: null,
  amountCents,
  counterparty,
  counterpartyIban: null,
  purpose: null,
});

describe("applyCashSync", () => {
  it("übernimmt Buchungen und Kontostand und legt beim zweiten Abruf nichts doppelt an", async () => {
    const id = await account("giro");
    const rows = [tx("a", "2026-03-02", -350, "Bäckerei"), tx("b", "2026-03-02", -350, "Bäckerei"), tx("c", "2026-03-03", 100_000, "Gehalt")];
    const first = await applyCashSync(id, rows, { cents: 250_000, date: "2026-03-03" });
    expect(first).toMatchObject({ rowsNew: 3, balanceCorrectionCents: 0 });
    expect(await balance(id)).toBe(250_000);

    const second = await applyCashSync(id, [...rows, tx("d", "2026-03-04", -1_000, "Lidl")], { cents: 249_000, date: "2026-03-04" });
    expect(second).toMatchObject({ rowsNew: 1, rowsKnown: 3, balanceCorrectionCents: 0 });
    expect(await balance(id)).toBe(249_000);
  });

  it("holt gelöschte Buchungen nicht zurück", async () => {
    const id = await account("giro");
    await applyCashSync(id, [tx("a", "2026-03-02", -350, "Bäckerei")], { cents: 0, date: "2026-03-02" });
    const db = await getDb();
    await db.execute("update transactions set is_deleted = 1 where asset_id = $1", [id]);
    expect((await applyCashSync(id, [tx("a", "2026-03-02", -350, "Bäckerei")], null)).rowsNew).toBe(0);
  });

  it("gleicht den Kontostand an die Bank an und meldet die Differenz", async () => {
    const id = await account("giro");
    await applyCashSync(id, [tx("a", "2026-03-02", -350, "Bäckerei")], { cents: 10_000, date: "2026-03-02" });
    const result = await applyCashSync(id, [tx("a", "2026-03-02", -350, "Bäckerei")], { cents: 9_500, date: "2026-03-05" });
    expect(result.balanceCorrectionCents).toBe(-500);
    expect(await balance(id)).toBe(9_500);
  });

  it("zählt Buchungen nach dem Stichtag zum Kontostand dazu", async () => {
    const id = await account("giro");
    await applyCashSync(id, [tx("a", "2026-03-02", -350, "Bäckerei"), tx("b", "2026-03-04", -1_000, "Lidl")], { cents: 10_000, date: "2026-03-03" });
    expect(await balance(id)).toBe(9_000);
  });
});

const trade = (externalId: string, date: string, type: "buy" | "sell", shares: number, amountCents: number): SyncDepotTransaction => ({
  externalId,
  date,
  type,
  isin: "IE00B4L5Y983",
  name: "MSCI World",
  shares,
  amountCents,
  feeCents: 100,
  taxCents: 0,
  currency: "EUR",
  assetClass: "etf",
});

describe("applyDepotSync", () => {
  it("berechnet den Bestand aus Buchungen, wenn der Anbieter keinen liefert", async () => {
    const id = await account("depot");
    const trades = [trade("1", "2026-01-05", "buy", 10, -100_000), trade("2", "2026-02-05", "sell", 4, 44_000)];
    expect(await applyDepotSync(id, { positions: null, transactions: trades }, "import")).toMatchObject({ transactionsNew: 2, positions: 1 });
    expect(await applyDepotSync(id, { positions: null, transactions: trades }, "import")).toMatchObject({ transactionsNew: 0, transactionsKnown: 2 });
    const [position] = await listDepotPositions(id);
    expect(position).toMatchObject({ shares_amount: "6", purchase_price_cents: 10_000, source: "ledger" });
  });

  it("zählt einen selbst eingetragenen Split nicht noch einmal, wenn die Bank ihn später meldet", async () => {
    const row = (date: string, type: SyncDepotTransaction["type"], shares: number): SyncDepotTransaction => ({
      ...({ externalId: null, isin: "US67066G1040", name: "Nvidia", feeCents: 0, taxCents: 0, currency: "EUR", assetClass: "stock" } as const),
      ...{ date, type, shares, amountCents: type === "buy" ? -300_000 : 0 },
    });
    const buy = row("2024-01-10", "buy", 3);
    const reports = [[row("2024-06-11", "split", 27)], [row("2024-06-10", "transfer_in", 27)], [row("2024-06-12", "transfer_out", 3), row("2024-06-12", "transfer_in", 30)]];
    for (const report of reports) {
      const id = await account("depot");
      await applyDepotSync(id, { positions: null, transactions: [buy] }, "import");
      await bookSplit({ isin: "US67066G1040", name: "Nvidia", assetId: id, date: "2024-06-10", ratio: 10, before: 3, after: 30 });
      for (let i = 0; i < 2; i += 1) {
        await applyDepotSync(id, { positions: null, transactions: [buy, ...report] }, "import");
        expect((await listDepotPositions(id)).map((p) => Number(p.shares_amount))).toEqual([30]);
      }
    }
  });

  it("übernimmt den Bestand des Anbieters samt Kurs", async () => {
    const id = await account("depot");
    const position = { isin: "US0378331005", name: "Apple", shares: 2.5, purchasePriceCents: 15_000, priceCents: 20_000, priceDate: null, currency: "EUR" };
    await applyDepotSync(id, { positions: [position], transactions: [] }, "sync");
    expect(await balance(id)).toBe(50_000);
    await applyDepotSync(id, { positions: [], transactions: [] }, "sync");
    expect(await listDepotPositions(id)).toHaveLength(0);
  });
});

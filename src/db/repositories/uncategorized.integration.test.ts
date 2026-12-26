import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { getUnkategorisiertId, seedTemplateCategories } from "@/db/repositories/categories";
import { countTransactions } from "@/db/repositories/transactions";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
});

describe("Unkategorisiert", () => {
  it("zählt Buchungen ohne Kategorie und solche, bei denen es früher ausdrücklich gewählt war", async () => {
    const db = await getDb();
    const assetId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", owner_ids: [] });
    const [food] = await db.select<{ id: number }[]>("select id from categories where template_key = 'lebenshaltung'");
    for (const [i, category] of [null, await getUnkategorisiertId(), food.id].entries()) {
      await db.execute("insert into transactions (asset_id, booking_date, counterparty, amount_cents, category_id, source, fingerprint) values ($1, '2026-12-01', 'X', -100, $2, 'import', $3)", [assetId, category, `f${i}`]);
    }
    expect(await countTransactions({ quickUnkategorisiert: true })).toBe(2);
    expect(await countTransactions({ scope: { categoryIds: [null] } })).toBe(2);
    expect(await countTransactions({ uncategorized: "only" })).toBe(2);
    expect(await countTransactions({ uncategorized: "without" })).toBe(1);
  });

  it("bekommt eine fehlende Kennzeichnung beim Start zurück und ist wieder sichtbar", async () => {
    const db = await getDb();
    const id = await getUnkategorisiertId();
    await db.execute("update categories set is_system = 0, is_hidden = 1 where id = $1", [id]);
    await seedTemplateCategories();
    expect(await db.select("select id, is_system, is_hidden from categories where template_key = 'unkategorisiert'")).toEqual([{ id, is_system: 1, is_hidden: 0 }]);
  });
});

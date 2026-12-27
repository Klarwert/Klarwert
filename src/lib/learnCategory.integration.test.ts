import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { getMerchantUsage, listMerchantAliases, listUnknownPayees, previewAliasMatches, saveMerchant } from "@/db/repositories/merchants";
import { assignPayee, canLearnFrom, learnCategory } from "@/lib/learnCategory";
import { reapplyMerchant, runPipelineForTransactions } from "@/lib/pipeline";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

let assetId = 0;
let counter = 0;
beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  assetId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", owner_ids: [] });
});

async function book(counterparty: string, purpose: string | null = null) {
  const db = await getDb();
  const result = await db.execute(
    "insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint) values ($1, '2026-12-01', $2, $3, -1000, 'import', $4)",
    [assetId, counterparty, purpose, `f${(counter += 1)}`],
  );
  await runPipelineForTransactions([Number(result.lastInsertId)]);
  return load(Number(result.lastInsertId));
}
const load = async (id: number) =>
  (
    await (await getDb()).select<{ id: number; counterparty: string; purpose: string | null; merchant_id: number | null; key: string | null }[]>(
      "select t.id, t.counterparty, t.purpose, t.merchant_id, c.template_key as key from transactions t left join categories c on c.id = t.category_id where t.id = $1",
      [id],
    )
  )[0];
const categoryId = async (key: string) => (await (await getDb()).select<{ id: number }[]>("select id from categories where template_key = $1", [key]))[0].id;

describe("aus Korrekturen lernen", () => {
  it("ordnet einen häufigen Empfänger mit einer Wahl ein, in jeder Schreibweise und ab jetzt immer", async () => {
    const [first, second] = [await book("QUENDELHOF NORD 0815 MUSTERSTADT"), await book("Quendelhof Nord 4711 Musterstadt")];
    const [payee] = await listUnknownPayees();
    expect(payee).toMatchObject({ count: 2 });
    await assignPayee(payee.name, await categoryId("lebenshaltung.haushaltsbedarf"));
    for (const { id } of [first, second]) expect((await load(id)).key).toBe("lebenshaltung.haushaltsbedarf");
    expect((await book("QUENDELHOF NORD 0042 MUSTERSTADT")).key).toBe("lebenshaltung.haushaltsbedarf");
    expect(await listUnknownPayees()).toEqual([]);
  });

  it("ändert den Händler für alle seine Buchungen, auch die bisherigen", async () => {
    const [first, second] = [await book("REWE Markt 1"), await book("REWE Markt 2")];
    expect(first.key).toBe("lebenshaltung.lebensmittel_getraenke");
    expect(await learnCategory(first, await categoryId("lebenshaltung.haushaltsbedarf"))).toBe("REWE");
    expect((await load(second.id)).key).toBe("lebenshaltung.haushaltsbedarf");
    expect((await book("REWE Markt 3")).key).toBe("lebenshaltung.haushaltsbedarf");
  });

  it("legt unbekannte Händler an, auch hinter PayPal", async () => {
    const booking = await book("PayPal Europe S.a.r.l.", "Ihr Einkauf bei Kunstatelier Blau");
    expect(booking.key).toBeNull();
    await learnCategory(booking, await categoryId("freizeit_hobbies_soziales"));
    expect((await book("PayPal Europe S.a.r.l.", "1/. Ihr Einkauf bei Kunstatelier Blau")).key).toBe("freizeit_hobbies_soziales");
    expect((await book("PayPal Europe S.a.r.l.", "Ihr Einkauf bei Anderer Laden")).key).toBeNull();
  });

  it("lernt nichts, wenn nur der Bezahldienst dasteht", () => {
    expect(canLearnFrom({ counterparty: "PayPal Europe S.a.r.l.", purpose: "Abbuchung", merchant_id: null })).toBe(false);
    expect(canLearnFrom({ counterparty: "Kiosk", purpose: null, merchant_id: null })).toBe(true);
  });
});

describe("Händler speichern", () => {
  it("nimmt den vorhandenen Händler, statt einen zweiten anzulegen, und behält seine Schreibweisen", async () => {
    const id = await saveMerchant(null, { display_name: "Rewe", default_category_id: null, aliases: [{ match_type: "regex", match_field: "purpose", match_value: "\\Srewe" }] });
    const values = (await listMerchantAliases(id)).map((a) => a.match_value);
    expect(values).toEqual(expect.arrayContaining(["rewe", "\\Srewe"]));
  });

  it("zeigt vorab dieselben Treffer wie der Import", async () => {
    await book("Obi Markt");
    await book("Mobilfunk");
    await book("O'Neill Shop");
    const preview = (match_value: string) => previewAliasMatches([{ match_type: "name_fuzzy", match_field: "counterparty", match_value }]);
    expect((await preview("obi")).examples).toEqual([{ text: "Obi Markt", count: 1 }]);
    expect((await preview("o'neill")).count).toBe(1);
  });

  it("schlägt häufige unbekannte Empfänger vor und ordnet sie nach dem Anlegen ein", async () => {
    const first = await book("KUNSTATELIER BLAU 0815 MUSTERSTADT");
    await book("KUNSTATELIER BLAU 4711 MUSTERSTADT");
    await book("Einmaliger Laden");
    await book("REWE Markt");
    const [payee, ...others] = await listUnknownPayees();
    expect(payee).toMatchObject({ name: "Kunstatelier Blau", count: 2 });
    expect(others).toEqual([]);
    const id = await saveMerchant(null, { display_name: payee.name, default_category_id: await categoryId("freizeit_hobbies_soziales"), aliases: [{ match_type: "name_fuzzy", match_field: "counterparty", match_value: payee.name }] });
    expect((await reapplyMerchant(id)).categorized).toBe(2);
    expect((await load(first.id)).key).toBe("freizeit_hobbies_soziales");
    expect((await getMerchantUsage()).get(id)).toBe(2);
    expect(await listUnknownPayees()).toEqual([]);
  });

  it("holt Buchungen zum eigenen Händler, die bisher bei einem mitgelieferten standen", async () => {
    const booking = await book("REWE Lieferservice");
    const id = await saveMerchant(null, { display_name: "Mein Lieferdienst", default_category_id: await categoryId("freizeit_hobbies_soziales"), aliases: [{ match_type: "name_fuzzy", match_field: "counterparty", match_value: "rewe lieferservice" }] });
    await reapplyMerchant(id);
    expect(await load(booking.id)).toMatchObject({ merchant_id: id, key: "freizeit_hobbies_soziales" });
  });
});

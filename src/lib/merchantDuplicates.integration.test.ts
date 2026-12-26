import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { applyMerchantDataRelease, listAllMerchants, listMerchantAliases, parseMerchantDataRelease, saveMerchant } from "@/db/repositories/merchants";
import { createMerchantRule, listRulesForMerchant } from "@/db/repositories/rules";
import { setSetting } from "@/db/repositories/settings";
import { seedDefaultMerchants } from "@/db/seedMerchants";
import type { Merchant } from "@/db/types";
import { findBuiltinByName, findMerchantDuplicates, keepBoth, mergeByHand, mergeDirection, mergeDuplicates } from "@/lib/merchantDuplicates";
import { runPipelineForTransactions } from "@/lib/pipeline";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

let assetId = 0;
let counter = 0;
beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  await seedDefaultMerchants();
  assetId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", owner_ids: [] });
});

const categoryId = async (key: string) => (await (await getDb()).select<{ id: number }[]>("select id from categories where template_key = $1", [key]))[0].id;
const merchant = async (name: string): Promise<Merchant | undefined> => (await listAllMerchants()).find((m) => m.display_name === name);
const own = async (display_name: string, key: string, spellings: string[] = []) =>
  saveMerchant(null, { display_name, default_category_id: await categoryId(key), aliases: spellings.map((match_value) => ({ match_type: "name_fuzzy", match_field: "counterparty", match_value })) });

async function book(counterparty: string): Promise<number> {
  const result = await (await getDb()).execute(
    "insert into transactions (asset_id, booking_date, counterparty, amount_cents, source, fingerprint) values ($1, '2026-12-01', $2, -1000, 'import', $3)",
    [assetId, counterparty, `f${(counter += 1)}`],
  );
  await runPipelineForTransactions([Number(result.lastInsertId)]);
  return Number(result.lastInsertId);
}
const load = async (id: number) =>
  (
    await (await getDb()).select<{ merchant: string | null; key: string | null }[]>(
      "select m.display_name as merchant, c.template_key as key from transactions t left join merchants m on m.id = t.merchant_id left join categories c on c.id = t.category_id where t.id = $1",
      [id],
    )
  )[0];

const FOOD = "lebenshaltung.lebensmittel_getraenke";
const HOUSEHOLD = "lebenshaltung.haushaltsbedarf";

describe("doppelte Händler finden", () => {
  it("erkennt den mitgelieferten im Namen oder in den Schreibweisen", async () => {
    await own("REWE Markt Süd", FOOD);
    await own("Laden im Erdgeschoss", FOOD, ["edeka center nord"]);
    await own("Blumen Beispiel", HOUSEHOLD);
    const found = await findMerchantDuplicates();
    expect(found.map((d) => [d.source.display_name, d.name, d.changesCategory])).toEqual([
      ["REWE Markt Süd", "REWE", false],
      ["Laden im Erdgeschoss", "EDEKA", false],
    ]);
    expect((await findBuiltinByName("Rewe City"))?.display_name).toBe("REWE");
    expect(await findBuiltinByName("Blumen Beispiel")).toBeNull();
  });

  it("lässt eigene Sammlungen, Bezahldienste und bewusste Ausnahmen in Ruhe", async () => {
    await own("Supermärkte", FOOD, ["rewe", "edeka", "lidl"]);
    await own("PayPal Freunde", HOUSEHOLD);
    await saveMerchant(null, { display_name: "Amazon Musik", default_category_id: null, aliases: [{ match_type: "name_fuzzy", match_field: "purpose", match_value: "amazon music" }] });
    expect(await findMerchantDuplicates()).toEqual([]);
  });

  it("findet zwei eigene mit demselben Namen und behält den häufigeren", async () => {
    await own("Bäckerei Beispiel GmbH", FOOD, ["beispiel gmbh"]);
    await own("Bäckerei Beispiel", FOOD);
    await book("Bäckerei Beispiel");
    const [found] = await findMerchantDuplicates();
    expect([found.source.display_name, found.target?.display_name]).toEqual(["Bäckerei Beispiel GmbH", "Bäckerei Beispiel"]);
  });

  it("fragt nach einem Nein nicht noch einmal", async () => {
    await own("REWE Markt Süd", FOOD);
    await keepBoth((await findMerchantDuplicates())[0]);
    expect(await findMerchantDuplicates()).toEqual([]);
  });
});

describe("zusammenführen", () => {
  it("der mitgelieferte gewinnt und bekommt Schreibweisen, Ausnahmen und Buchungen dazu", async () => {
    const id = await own("REWE Markt Süd", HOUSEHOLD, ["rewe markt süd", "rms beispielstadt"]);
    await createMerchantRule(id, { conditions: [{ field: "purpose", operator: "contains", value: "getränke" }], category_id: await categoryId(FOOD) });
    const booking = await book("RMS Beispielstadt");
    expect(await load(booking)).toEqual({ merchant: "REWE Markt Süd", key: HOUSEHOLD });

    const found = await findMerchantDuplicates();
    expect(found[0]).toMatchObject({ bookings: 1, changesCategory: true });
    expect(await mergeDuplicates(found)).toBe(1);

    const rewe = (await merchant("REWE"))!;
    expect(rewe).toMatchObject({ is_builtin: 1, is_modified: 0 });
    expect(await merchant("REWE Markt Süd")).toBeUndefined();
    expect((await listMerchantAliases(rewe.id)).map((a) => a.match_value)).toEqual(expect.arrayContaining(["rewe", "rms beispielstadt"]));
    expect(await listRulesForMerchant(rewe.id)).toHaveLength(1);
    expect(await load(booking)).toEqual({ merchant: "REWE", key: FOOD });
    expect(await load(await book("RMS Beispielstadt 2"))).toEqual({ merchant: "REWE", key: FOOD });
  });

  it("die dazugenommenen Schreibweisen überstehen neue Listen", async () => {
    await own("REWE Markt Süd", FOOD, ["rms beispielstadt"]);
    await mergeDuplicates(await findMerchantDuplicates());
    await setSetting("merchant_list_version", "0");
    await seedDefaultMerchants();
    await applyMerchantDataRelease(
      parseMerchantDataRelease({
        schema_version: 1,
        source_version: "neu",
        merchants: [{ canonical_name: "rewe", display_name: "REWE", default_category_template_key: FOOD, status: "active", aliases: [{ type: "name_fuzzy", value: "rewe" }, { type: "name_fuzzy", value: "rewe neu" }] }],
      }),
    );
    const aliases = (await listMerchantAliases((await merchant("REWE"))!.id)).map((a) => a.match_value);
    expect(aliases).toEqual(expect.arrayContaining(["rewe", "rewe neu", "rms beispielstadt"]));
    expect(new Set(aliases).size).toBe(aliases.length);
  });

  it("ein eigener an der Stelle eines mitgelieferten wird selbst zu ihm", async () => {
    const db = await getDb();
    await db.execute("delete from merchants where canonical_name = 'rewe'");
    await own("Rewe", HOUSEHOLD, ["mein rewe um die ecke"]);
    const found = await findMerchantDuplicates();
    expect(found).toMatchObject([{ target: null, name: "REWE", changesCategory: true }]);
    await mergeDuplicates(found);
    const rewe = (await merchant("REWE"))!;
    expect(rewe).toMatchObject({ is_builtin: 1, is_modified: 0, default_category_id: await categoryId(FOOD) });
    expect((await listMerchantAliases(rewe.id)).map((a) => a.match_value)).toEqual(expect.arrayContaining(["rewe", "mein rewe um die ecke"]));
    expect(await findMerchantDuplicates()).toEqual([]);
  });

  it("von Hand: Mitgeliefert schlägt eigen, ein aufgelöster mitgelieferter bleibt nach Updates aus", async () => {
    const [ownId, edeka, lidl] = [await own("Kaufmannsladen", FOOD), (await merchant("EDEKA"))!, (await merchant("Lidl"))!];
    const mine = (await listAllMerchants()).find((m) => m.id === ownId)!;
    expect(mergeDirection(edeka, mine)).toEqual({ source: mine, target: edeka });
    expect(mergeDirection(mine, edeka)).toEqual({ source: mine, target: edeka });
    await mergeByHand(lidl.id, edeka.id);
    await setSetting("merchant_list_version", "0");
    await seedDefaultMerchants();
    await applyMerchantDataRelease(
      parseMerchantDataRelease({ schema_version: 1, source_version: "neu", merchants: [{ canonical_name: "lidl", display_name: "Lidl", default_category_template_key: FOOD, status: "active", aliases: [{ type: "name_fuzzy", value: "lidl" }] }] }),
    );
    expect((await merchant("Lidl"))?.is_active).toBe(0);
    expect((await load(await book("LIDL Filiale 12"))).merchant).toBe("EDEKA");
  });
});

describe("Community-Liste", () => {
  const release = (extra: object, display_name = "Anderer Name") =>
    parseMerchantDataRelease({ schema_version: 1, source_version: "x", ...extra, merchants: [{ canonical_name: "rewe", display_name, default_category_template_key: FOOD, status: "active", aliases: [{ type: "name_fuzzy", value: "rewe" }] }] });

  it("eine ältere Fassung der mitgelieferten Liste ändert nichts", async () => {
    await applyMerchantDataRelease(release({ app_list: 4 }));
    expect(await merchant("REWE")).toBeDefined();
    await applyMerchantDataRelease(release({ app_list: 99 }));
    expect(await merchant("Anderer Name")).toBeDefined();
  });

  it("eigene Händler überschreibt nur, wer sie selbst aus einer Datei auswählt", async () => {
    await (await getDb()).execute("delete from merchants where canonical_name = 'rewe'");
    await own("Rewe", HOUSEHOLD);
    await applyMerchantDataRelease(release({}));
    expect((await merchant("Rewe"))?.default_category_id).toBe(await categoryId(HOUSEHOLD));
    await applyMerchantDataRelease(release({}), { replaceOwn: true });
    expect((await merchant("Anderer Name"))?.default_category_id).toBe(await categoryId(FOOD));
  });
});

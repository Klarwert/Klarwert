import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { listTransactions, updateTransaction } from "@/db/repositories/transactions";
import { seedDefaultMerchants } from "@/db/seedMerchants";
import { importAndRecord } from "@/lib/import/autoImport";
import { extractMerchantFromPaymentProvider, shownPayee } from "@/lib/merchant-match";
import { runPipelineForTransactions } from "@/lib/pipeline";
import { suggestCategory } from "@/lib/pipeline/suggest-category";
import { applyCashSync } from "@/lib/sync/applyCashSync";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

const PAYPAL = "PayPal (Europe) S.a.r.l. et Cie, S.C.A.";
let assetId = 0;
let counter = 0;
beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  await seedDefaultMerchants();
  assetId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", owner_ids: [] });
});

async function book(date: string, cents: number, purpose: string | null = null, counterparty = PAYPAL): Promise<number> {
  const result = await (await getDb()).execute("insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint) values ($1, $2, $3, $4, $5, 'import', $6)", [
    assetId, date, counterparty, purpose, cents, `f${(counter += 1)}`,
  ]);
  await runPipelineForTransactions([Number(result.lastInsertId)]);
  return Number(result.lastInsertId);
}
const load = async (id: number) =>
  (
    await (await getDb()).select<{ real_payee: string | null; key: string | null; source: string }[]>(
      "select t.real_payee, c.template_key as key, t.categorization_source as source from transactions t left join categories c on c.id = t.category_id where t.id = $1",
      [id],
    )
  )[0];
const categoryId = async (key: string) => (await (await getDb()).select<{ id: number }[]>("select id from categories where template_key = $1", [key]))[0].id;

const HEADER = '"Datum","Uhrzeit","Zeitzone","Name","Typ","Status","Währung","Brutto","Gebühr","Netto","Transaktionscode","Artikelbezeichnung","Zugehöriger Transaktionscode"';
const line = (date: string, name: string, amount: string, code: string, { type = "PayPal Express-Zahlung", status = "Abgeschlossen", currency = "EUR", item = "", reference = "" } = {}) =>
  `"${date}","10:00:00","CET","${name}","${type}","${status}","${currency}","${amount}","0,00","${amount}","${code}","${item}","${reference}"`;
const report = (lines: string[]) => {
  const text = [HEADER, ...lines].join("\n");
  return importAndRecord(new File([text], "paypal.csv"), { folder: "klarwert", name: "paypal.csv", size: text.length, modifiedMs: (counter += 1) });
};

describe("Laden im Verwendungszweck", () => {
  it.each([
    ["1234567890123/PP.1234.PP/. Zalando SE, Ihr Einkauf bei Zalando SE", "Zalando SE"],
    ["PP.1234.PP . UBER, Ihr Einkauf bei UBER", "UBER"],
    ["PP.1234.PP . UBER, Ihr Einkauf bei", "UBER"],
    ["Ihr Einkau f bei Netflix.com", "Netflix.com"],
    ["Ihr Einkauf beiSpotify AB", "Spotify AB"],
    ["Ihr Einkauf bei Laden Blau EREF: 1234567 MREF: X1 CRED: LU00", "Laden Blau"],
    ["Ihr Einkauf bei Laden Blau 1012345678", "Laden Blau"],
    ["Ihr Einkauf bei H&M vom 02.12.2026", "H&M"],
    ["EREF: 1 SVWZ: Booking.com, Ihr Einkauf bei Booking.com", "Booking.com"],
    ["Lidl sagt Danke", "Lidl"],
    ["PP.1234.PP . , Ihr Einkauf bei ,", null],
    ["Abbuchung vom PayPal-Konto", null],
  ])("%s", (purpose, shop) => {
    expect(extractMerchantFromPaymentProvider({ counterparty: PAYPAL, purpose }).merchantName).toBe(shop);
  });

  it("die Liste zeigt den Laden und den Weg", () => {
    expect(shownPayee({ counterparty: PAYPAL, purpose: "Ihr Einkauf bei Zalando SE" })).toEqual({ name: "Zalando SE", via: "PayPal" });
    expect(shownPayee({ counterparty: PAYPAL, purpose: null, real_payee: "Laden Blau" })).toEqual({ name: "Laden Blau", via: "PayPal" });
    expect(shownPayee({ counterparty: PAYPAL, purpose: "Abbuchung" })).toEqual({ name: PAYPAL, via: null });
    expect(shownPayee({ counterparty: "REWE Markt", purpose: "Einkauf bei Freunden" })).toEqual({ name: "REWE Markt", via: null });
  });

  it("auch allgemeine Muster finden den Laden", async () => {
    expect((await load(await book("2026-12-01", -2000, "Ihr Einkauf bei Pizzeria Beispiel"))).key).toBe("freizeit_hobbies_soziales.restaurant_cafe_bar");
  });
});

describe("Aktivitätsbericht von PayPal", () => {
  it("nennt den Buchungen der Bank ihren Händler, ohne neue Buchungen anzulegen", async () => {
    const [shoes, unknown] = [await book("2026-12-04", -4999), await book("2026-12-04", -700)];
    const result = await report([
      line("02.12.2026", "Zalando SE", "-49,99", "A1", { item: "Schuhe" }),
      line("02.12.2026", "", "49,99", "A2", { type: "Bankgutschrift auf PayPal-Konto" }),
      line("03.12.2026", "Laden Blau", "-7,00", "A3"),
      line("03.12.2026", "Nie bezahlt", "-7,00", "A4", { status: "Ausstehend" }),
    ]);
    expect(result).toMatchObject({ status: "imported", reason: "paypal", rowsNew: 0, rowsKnown: 2, assetId: null });
    expect(await load(shoes)).toMatchObject({ real_payee: "Zalando SE", key: "shopping_unterhaltung.bekleidung_schuhe_accessoires" });
    expect(await load(unknown)).toMatchObject({ real_payee: "Laden Blau", key: null });
    expect(await listTransactions()).toHaveLength(2);
    expect((await listTransactions({ search: "laden blau" })).map((t) => t.id)).toEqual([unknown]);
    // Dieselbe Datei noch einmal ändert nichts.
    expect(await report([line("02.12.2026", "Zalando SE", "-49,99", "A1")])).toMatchObject({ reason: "paypal", rowsKnown: 0 });
  });

  it("wartet auf die Bank, wenn der Bericht zuerst da ist", async () => {
    await book("2026-11-01", -100);
    await report([line("20.12.2026", "Zalando SE", "-49,99", "B1")]);
    await applyCashSync(assetId, [{ syncId: "s1", bookingDate: "2026-12-22", valueDate: null, amountCents: -4999, counterparty: PAYPAL, purpose: null, counterpartyIban: null }] as Parameters<typeof applyCashSync>[1], null);
    const [booking] = await listTransactions({ search: "zalando" });
    expect(booking).toMatchObject({ amount_cents: -4999, real_payee: "Zalando SE", categorization_source: "merchant" });
  });

  it("gleiche Beträge gehen der Reihe nach, der Name im Verwendungszweck geht vor", async () => {
    const [first, second, named] = [await book("2026-12-03", -999), await book("2026-12-05", -999), await book("2026-12-05", -999, "Ihr Einkauf bei Laden Rot")];
    await report([line("01.12.2026", "Laden Blau", "-9,99", "C1"), line("02.12.2026", "Laden Rot", "-9,99", "C2"), line("03.12.2026", "Laden Grün", "-9,99", "C3")]);
    expect([await load(first), await load(second), await load(named)].map((t) => t.real_payee)).toEqual(["Laden Blau", "Laden Grün", "Laden Rot"]);
  });

  it("rechnet fremde Währungen um und kennt Erstattungen", async () => {
    const [dollars, refund, friend] = [await book("2026-12-04", -2050), await book("2026-12-06", 1500), await book("2026-12-06", 3000)];
    await report([
      line("02.12.2026", "Shop Übersee", "-22,00", "D1", { currency: "USD" }),
      line("02.12.2026", "", "-20,50", "D2", { type: "Allgemeine Währungsumrechnung", reference: "D1" }),
      line("02.12.2026", "", "22,00", "D3", { type: "Allgemeine Währungsumrechnung", currency: "USD", reference: "D1" }),
      line("05.12.2026", "Laden Blau", "15,00", "D4", { type: "Rückzahlung" }),
      line("05.12.2026", "Freundin", "30,00", "D5", { type: "Handyzahlung" }),
    ]);
    expect([await load(dollars), await load(refund), await load(friend)].map((t) => t.real_payee)).toEqual(["Shop Übersee", "Laden Blau", null]);
  });

  it("lässt deine eigene Zuordnung stehen", async () => {
    const id = await book("2026-12-04", -4999);
    await updateTransaction(id, { category_id: await categoryId("lebenshaltung.haushaltsbedarf"), categorization_source: "manual" });
    await report([line("02.12.2026", "Zalando SE", "-49,99", "E1")]);
    expect(await load(id)).toMatchObject({ real_payee: "Zalando SE", key: "lebenshaltung.haushaltsbedarf", source: "manual" });
  });

  it("bleibt ein Kontoauszug, wenn die Bank keine PayPal-Buchungen hat", async () => {
    expect(await report([line("02.12.2026", "Zalando SE", "-49,99", "F1")])).toMatchObject({ status: "waiting", reason: "account" });
  });
});

describe("nur „PayPal“ auf dem Auszug", () => {
  it("fragt nach dem Konto, wenn PayPal selbst als Konto geführt wird und nicht klar ist, welches", async () => {
    await book("2026-12-03", -4999);
    const [first, second] = [await createAsset({ name: "Mein PayPal", kind: "account", account_type: "giro", owner_ids: [] }), await createAsset({ name: "PayPal Shop", kind: "account", account_type: "giro", owner_ids: [] })];
    expect(await report([line("02.12.2026", "Laden Blau", "-49,99", "A1")])).toMatchObject({ status: "waiting", reason: "account" });
    // Ohne „PayPal“ im Namen verraten es frühere Dateien.
    await (await getDb()).execute("update assets set name = 'Online' where id in ($1, $2)", [first, second]);
    const { signature } = await report([line("02.12.2026", "Laden Blau", "-49,99", "A1")]);
    for (const id of [first, second]) {
      await (await getDb()).execute("insert into import_files (folder, name, size, modified_ms, signature, status, kind, asset_id) values ('klarwert', $1, 1, 1, $2, 'imported', 'account', $3)", [`alt${id}`, signature, id]);
    }
    expect(await report([line("04.12.2026", "Laden Rot", "-9,99", "A2")])).toMatchObject({ status: "waiting", reason: "account" });
  });

  it("übernimmt die Kategorie desselben Betrags aus einem früheren Monat", async () => {
    const [category, other] = [await categoryId("shopping_unterhaltung.tv_video_musik"), await categoryId("lebenshaltung.haushaltsbedarf")].map(Number);
    const january = await book("2026-01-05", -1299);
    await updateTransaction(january, { category_id: category, categorization_source: "manual" });
    expect(await load(await book("2026-02-06", -1299))).toMatchObject({ key: "shopping_unterhaltung.tv_video_musik", source: "similarity" });
    expect((await load(await book("2026-01-20", -1299))).key).toBeNull();
    expect((await load(await book("2026-02-05", -1300))).key).toBeNull();
    // Widersprechen sich zwei Zuordnungen, rät Klarwert nicht.
    await updateTransaction(await book("2026-03-05", -1299), { category_id: other, categorization_source: "manual" });
    expect((await load(await book("2026-04-05", -1299))).key).toBeNull();
  });

  it("schlägt beim Aufräumen nicht die Kategorie des letzten PayPal-Einkaufs vor", async () => {
    await updateTransaction(await book("2026-12-01", -500), { category_id: await categoryId("lebenshaltung.haushaltsbedarf"), categorization_source: "manual" });
    expect(await suggestCategory({ asset_id: assetId, counterparty: PAYPAL, purpose: null, amount_cents: -900 })).toBeNull();
  });
});

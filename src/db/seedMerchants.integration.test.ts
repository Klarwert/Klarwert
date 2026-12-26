import { beforeAll, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createAsset } from "@/db/repositories/assets";
import { isRegexPatternSafe } from "@/db/repositories/merchants";
import { setSetting } from "@/db/repositories/settings";
import { defaultMerchants, seedDefaultMerchants } from "@/db/seedMerchants";
import { runPipelineForTransactions } from "@/lib/pipeline";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

let assetId = 0;
beforeAll(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
  assetId = await createAsset({ name: "Giro", kind: "account", account_type: "giro", owner_ids: [] });
});

let counter = 0;
async function insert(counterparty: string, purpose: string | null, amountCents: number, manualKey?: string): Promise<number> {
  const db = await getDb();
  const result = await db.execute(
    `insert into transactions (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint, category_id, categorization_source)
     values ($1, '2026-12-01', $2, $3, $4, 'import', $5, (select id from categories where template_key = $6), $7)`,
    [assetId, counterparty, purpose, amountCents, `t${(counter += 1)}`, manualKey ?? null, manualKey ? "manual" : "none"],
  );
  return Number(result.lastInsertId);
}
async function categoryOf(counterparty: string, purpose: string | null = null, amountCents = -1234): Promise<string | null> {
  const id = await insert(counterparty, purpose, amountCents);
  await runPipelineForTransactions([id]);
  const rows = await (await getDb()).select<{ template_key: string | null }[]>("select c.template_key from transactions t left join categories c on c.id = t.category_id where t.id = $1", [id]);
  return rows[0].template_key;
}

describe("mitgelieferte Händler", () => {
  it("sind eindeutig, kennen ihre Kategorie und nutzen nur sichere Suchmuster", async () => {
    const list = defaultMerchants();
    const keys = new Set((await (await getDb()).select<{ template_key: string }[]>("select template_key from categories")).map((c) => c.template_key));
    expect(list.filter((m) => m.categoryKey !== null && !keys.has(m.categoryKey)).map((m) => m.display)).toEqual([]);
    expect(list.filter((m) => !/^[a-z0-9_]{2,64}$/.test(m.canonical)).map((m) => m.display)).toEqual([]);
    expect(list.flatMap((m) => m.aliases).filter((a) => a.type === "regex" && !isRegexPatternSafe(a.value))).toEqual([]);
    const spellings = list.flatMap((m) => m.aliases.map((a) => a.value));
    expect(spellings.filter((s, i) => spellings.indexOf(s) !== i)).toEqual([]);
  });

  it.each([
    ["REWE SAGT DANKE 12345678//Berlin/DE", "lebenshaltung.lebensmittel_getraenke"],
    ["Netto Marken-Discount AG & Co. KG", "lebenshaltung.lebensmittel_getraenke"],
    ["DM-Drogerie Markt GmbH + Co. KG", "lebenshaltung.drogerie"],
    ["OBI Bau- und Heimwerkermarkt GmbH", "wohnen.heimwerken_garten"],
    ["H&M", "shopping_unterhaltung.bekleidung_schuhe_accessoires"],
    ["Otto (GmbH & Co KG)", "shopping_unterhaltung"],
    ["AMZNPrime DE", "shopping_unterhaltung.tv_video_musik"],
    ["Rundfunk ARD, ZDF, DRadio", "shopping_unterhaltung.tv_video_musik"],
    ["TOTAL STATION 0815", "mobilitaet.tanken"],
    ["DB Vertrieb GmbH", "mobilitaet.taxi_oepnv_sharing"],
    ["UBER *EATS", "freizeit_hobbies_soziales.restaurant_cafe_bar"],
    ["Löwenapotheke Köln", "gesundheit_wellness.arznei_heilmittel"],
    ["Augenarzt Dr. Muster", "gesundheit_wellness.arztbesuch_krankenhaus"],
    ["Eisdiele Venezia", "freizeit_hobbies_soziales.restaurant_cafe_bar"],
    ["Bioladen am Markt", "lebenshaltung.lebensmittel_getraenke"],
    ["Möbelhaus Muster", "wohnen.moebel_haushaltsgeraete"],
    ["Stadtwerke Musterstadt", "wohnen.wohnnebenkosten"],
    ["Mueller Handels GmbH", "lebenshaltung.drogerie"],
    // Der kurze Name meint den Laden, nicht den längeren Namen, der genauso anfängt.
    ["ALDI", "lebenshaltung.lebensmittel_getraenke"],
    ["Lidl", "lebenshaltung.lebensmittel_getraenke"],
    ["Amazon", "shopping_unterhaltung"],
    ["Uber", "mobilitaet.taxi_oepnv_sharing"],
    ["ADAC", "mobilitaet.kfz_sonstige"],
    ["ALDI TALK", "lebenshaltung.handy"],
    ["Amazon Prime", "shopping_unterhaltung.tv_video_musik"],
    // Ein bekannter Name geht vor Sammelbegriffen wie „Restaurant“, ein bloßer Namensanfang nicht.
    ["IKEA Restaurant Köln", "wohnen.moebel_haushaltsgeraete"],
    // So stehen Händler wirklich auf dem Auszug: mit Filiale, Ort, Kartenzusatz oder Zahlungsdienst.
    ["SumUp *Zeit fuer Brot GmbH", "lebenshaltung.lebensmittel_getraenke"],
    ["NESPRESSO DEUTSCHLAND GMBH//DUESSELDORF/DE", "lebenshaltung.lebensmittel_getraenke"],
    ["Hetzner Online GmbH", "shopping_unterhaltung.unterhaltungselektronik_software"],
    ["VISA EUROPCAR AUTOVERMIETUNG MUENCHEN", "mobilitaet.taxi_oepnv_sharing"],
    ["Hauptzollamt Dresden", "mobilitaet.kfz_sonstige"],
    ["enviaM Mitteldeutsche Energie AG", "wohnen.strom"],
    ["Berliner Wasserbetriebe AoeR", "wohnen.wohnnebenkosten"],
    ["Vonovia SE", "wohnen.miete_wohngeld"],
    ["PAYPAL *STEAM GAMES", "shopping_unterhaltung.unterhaltungselektronik_software"],
    ["DEUTSCHE POST AG FILIALE 512", "lebenshaltung"],
    ["TURKISH AIRLINES 2351234567890", "reisen.transport"],
    ["Praxis Dr. med. Beispiel", "gesundheit_wellness.arztbesuch_krankenhaus"],
    ["Pizzaservice Napoli", "freizeit_hobbies_soziales.restaurant_cafe_bar"],
    ["Wohnungsbaugenossenschaft Nord eG", "wohnen.miete_wohngeld"],
    ["Reisebuero Sonnenschein", "reisen.pauschalreise"],
    ["Abfallwirtschaftsbetrieb Musterkreis", "wohnen.wohnnebenkosten"],
    ["Fitness", "freizeit_hobbies_soziales.sport_fitness"],
    ["Techniker", "versicherung.krankenversicherung"],
  ])("ordnet „%s“ zu", async (counterparty, key) => {
    expect(await categoryOf(counterparty)).toBe(key);
  });

  it.each(["Mobilfunk Nord", "Stern Verlag", "Müller, Sabine", "Otto Schneider", "Karl Globus", "Ferienhaus Nordlicht", "Michaela Shellhorn", "Sabine Heine", "Jens Hammer", "Paul Bauer", "Bauer", "Schäfer, Tom", "La Dolce Vita", "WEG Demmlerstraße 5", "Service Center Nord", "Depot", "Miete", "Oma", "Papa", "Urlaub", "Bar", "Rate", "Verein", "Sport", "Berlin"])("hält „%s“ nicht für einen Laden", async (counterparty) => {
    expect(await categoryOf(counterparty)).toBeNull();
  });

  it("findet den Händler hinter PayPal, aber rät nicht, wenn er fehlt", async () => {
    expect(await categoryOf("PayPal Europe S.a.r.l. et Cie S.C.A", "1023456789/. Zalando SE, Ihr Einkauf bei Zalando SE")).toBe("shopping_unterhaltung.bekleidung_schuhe_accessoires");
    expect(await categoryOf("PayPal Europe S.a.r.l. et Cie S.C.A", "Abbuchung vom PayPal-Konto")).toBeNull();
  });

  it("erkennt Gehalt, auch vom Supermarkt, und ordnet Erstattungen richtig zu", async () => {
    expect(await categoryOf("REWE Markt GmbH", "Lohn/Gehalt 12/2026", 245_000)).toBe("einnahmen.gehalt");
    expect(await categoryOf("Allianz Deutschland AG", "Dezember", 312_000)).toBeNull();
    expect(await categoryOf("Zalando SE", "Erstattung", 4_995)).toBe("shopping_unterhaltung.bekleidung_schuhe_accessoires");
  });

  it("achtet die eigene Zuordnung und eigene Änderungen", async () => {
    await insert("Fressnapf Köln", null, -2000, "freizeit_hobbies_soziales");
    expect(await categoryOf("Fressnapf Köln")).toBe("freizeit_hobbies_soziales");
    expect(await categoryOf("Fressnapf Bonn-Beuel Filiale 12")).toBe("lebenshaltung.haustier_bedarf");

    const db = await getDb();
    await db.execute("update merchants set is_modified = 1, display_name = 'Mein Aldi' where canonical_name = 'aldi'");
    await setSetting("merchant_list_version", "0");
    await seedDefaultMerchants();
    const rows = await db.select<{ display_name: string; aliases: number }[]>(
      "select display_name, (select count(*) from merchant_aliases a where a.merchant_id = m.id) as aliases from merchants m where canonical_name in ('aldi', 'lidl') order by canonical_name",
    );
    expect(rows).toEqual([{ display_name: "Mein Aldi", aliases: 1 }, { display_name: "Lidl", aliases: 1 }]);
  });
});

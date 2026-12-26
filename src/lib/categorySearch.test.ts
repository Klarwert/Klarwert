import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import categories from "@/locales/de/categories.json";
import { matchCategory } from "./categorySearch";

const names = categories as Record<string, string>;

/** Alle Treffer einer Suche als `template_key`, der beste zuerst */
function search(query: string): string[] {
  return Object.entries(names)
    .map(([key, name]) => {
      const parent = key.includes(".") ? names[key.split(".")[0]] : null;
      return { key, score: matchCategory({ template_key: key, aliases: [] }, name, parent ? `${parent} · ${name}` : name, query)?.score ?? 0 };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.key);
}

describe("Kategorien suchen", () => {
  it.each([
    ["Dividende", "einnahmen.kapitaleinkommen"],
    ["essen", "lebenshaltung.lebensmittel_getraenke"],
    ["essen", "freizeit_hobbies_soziales.restaurant_cafe_bar"],
    ["essen gehen", "freizeit_hobbies_soziales.restaurant_cafe_bar"],
    ["lohn", "einnahmen.gehalt"],
    ["Benzin", "mobilitaet.tanken"],
    ["friseur", "gesundheit_wellness.wellness_beauty"],
    ["bafog", "einnahmen.staatliche_leistung_foerderung"],
    ["Zinsen", "einnahmen.kapitaleinkommen"],
    ["Netflix", "shopping_unterhaltung.tv_video_musik"],
  ])("„%s“ findet %s", (query, key) => expect(search(query)).toContain(key));

  it.each(["aktien", "Aktienkauf", "etf", "krypto", "Derivate", "depot"])("„%s“ führt zuerst zur Wertpapieranlage", (query) => expect(search(query)[0]).toBe("sparen_anlegen.wertpapieranlage"));

  it("der Name geht vor, dann die Hauptkategorie, dann Synonyme", () => {
    expect(search("gas")[0]).toBe("wohnen.gas");
    expect(search("strom")[0]).toBe("wohnen.strom");
    expect(search("wohnen").slice(0, 1)).toEqual(["wohnen"]);
    expect(search("wohnen")).toContain("wohnen.strom");
  });

  it("findet eigene Wörter und nennt das passende", () => {
    expect(matchCategory({ template_key: null, aliases: ["Schwimmverein"] }, "Hobby", "Hobby", "schwimm")).toMatchObject({ synonym: "Schwimmverein" });
    expect(matchCategory({ template_key: null, aliases: [] }, "Hobby", "Hobby", "schwimm")).toBeNull();
  });

  it("jede mitgelieferte Kategorie hat Synonyme in beiden Sprachen", () => {
    for (const lng of ["de", "en"]) for (const key of Object.keys(names)) expect(i18n.t(`synonyms:${key}` as "synonyms:wohnen", { lng, defaultValue: "" }), `${lng} ${key}`).not.toBe("");
  });
});

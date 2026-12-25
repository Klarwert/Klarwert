import { describe, expect, it } from "vitest";
import { parseMerchantDataRelease } from "@/db/repositories/merchants";
import { buildSuggestionFile, buildSuggestionIssue, merchantFileUrl, type SuggestedMerchant } from "./communitySuggestion";

const merchant = (name: string): SuggestedMerchant => ({
  canonicalName: name,
  displayName: name.toUpperCase(),
  categoryName: "Lebensmittel",
  categoryTemplateKey: "lebenshaltung.lebensmittel_getraenke",
  aliases: [
    { match_type: "name_exact", match_field: "counterparty", match_value: `${name} markt` },
    { match_type: "regex", match_field: "purpose", match_value: `bei ${name}` },
    { match_type: "iban", match_field: "counterparty", match_value: "DE02120300000000202051" },
    { match_type: "account_identifier", match_field: "counterparty", match_value: "202051" },
  ],
});

describe("Händler-Vorschläge", () => {
  it("gibt nie Kontokennzeichen weiter", () => {
    const { url } = buildSuggestionIssue([merchant("rewe")]);
    const shared = decodeURIComponent(url) + JSON.stringify(buildSuggestionFile([merchant("rewe")]));
    expect(shared).not.toContain("202051");
    expect(shared).toContain("rewe markt");
  });

  it("erzeugt eine Datei, die sich wieder einlesen lässt", () => {
    const file = JSON.parse(JSON.stringify(buildSuggestionFile([merchant("rewe")])));
    const [entry] = parseMerchantDataRelease(file).merchants;
    expect(entry.canonical_name).toBe("rewe");
    expect(entry.aliases.map((a) => a.field)).toEqual([undefined, "purpose"]);
  });

  it("öffnet einen neuen Händler als fertige Datei, aber nur mit bekannter Kategorie", () => {
    const url = merchantFileUrl(merchant("rewe"))!;
    expect(url).toContain("/new/main/merchants?filename=rewe.json");
    expect(decodeURIComponent(url)).not.toContain("202051");
    expect(merchantFileUrl({ ...merchant("rewe"), categoryTemplateKey: null })).toBeNull();
  });

  it("weicht bei vielen Händlern auf eine Datei aus", () => {
    const many = Array.from({ length: 200 }, (_, i) => merchant(`haendler_${i}`));
    const { url, needsFile } = buildSuggestionIssue(many);
    expect(needsFile).toBe(true);
    expect(url.length).toBeLessThan(1000);
  });
});

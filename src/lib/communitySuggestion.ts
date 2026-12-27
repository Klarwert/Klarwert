import type { MerchantAlias } from "@/db/types";
import { MERCHANT_RELEASE_SCHEMA_VERSION } from "@/db/repositories/merchants";
import { MAX_URL_LENGTH, rulesFileUrl, rulesIssueUrl } from "@/lib/contribute";
import { todayIso } from "@/lib/dates";

/** Baut aus eigenen Händlern einen Vorschlag für Thesarium-Community-Rules. */

export interface SuggestedMerchant {
  canonicalName: string;
  displayName: string;
  categoryName: string;
  categoryTemplateKey: string | null;
  aliases: Pick<MerchantAlias, "match_type" | "match_field" | "match_value">[];
}

/**
 * Nur Namensmuster dürfen geteilt werden. 'iban' und 'account_identifier' gehören zu einem konkreten
 * Bankkonto und werden hier entfernt, bevor irgendetwas angezeigt, gespeichert oder verschickt wird.
 */
export function shareableAliases(aliases: SuggestedMerchant["aliases"]): SuggestedMerchant["aliases"] {
  return aliases.filter((a) => a.match_type === "name_exact" || a.match_type === "name_fuzzy" || a.match_type === "regex");
}

const toEntry = (m: SuggestedMerchant) => ({
  canonical_name: m.canonicalName,
  display_name: m.displayName,
  default_category_template_key: m.categoryTemplateKey,
  status: "active" as const,
  aliases: shareableAliases(m.aliases).map((a) => ({
    type: a.match_type,
    // Der Empfänger ist der Normalfall und steht deshalb nicht dabei.
    ...(a.match_field === "counterparty" ? {} : { field: a.match_field }),
    value: a.match_value,
  })),
});

/** Dateiformat, das `parseMerchantDataRelease` wieder einliest. */
export function buildSuggestionFile(merchants: SuggestedMerchant[]) {
  return { schema_version: MERCHANT_RELEASE_SCHEMA_VERSION, source_version: todayIso(), merchants: merchants.map(toEntry) };
}

/**
 * Für alle, die es selbst eintragen wollen: ein neuer Händler als fertige Datei auf GitHub. Geht nur,
 * wenn die Prüfung im Community-Repo sie annimmt, sonst null.
 */
export function merchantFileUrl(merchant: SuggestedMerchant): string | null {
  const entry = toEntry(merchant);
  if (!entry.default_category_template_key || entry.aliases.length === 0 || !/^[a-z0-9_]{2,64}$/.test(entry.canonical_name)) return null;
  return rulesFileUrl("merchants", entry.canonical_name, entry);
}

/**
 * Adresse eines vorausgefüllten GitHub-Issues. `needsFile`: Der Vorschlag ist zu lang für eine Adresse,
 * die Datei muss angehängt werden. Der Text ist deutsch, weil das Community-Repo deutsch geführt wird.
 */
export function buildSuggestionIssue(merchants: SuggestedMerchant[]): { url: string; needsFile: boolean } {
  const title = merchants.length === 1 ? `Händler: ${merchants[0].displayName}` : `${merchants.length} Händler-Vorschläge`;
  const list = merchants
    .map((m) => {
      const names = shareableAliases(m.aliases).map((a) => a.match_value).join(", ");
      return `- **${m.displayName}** → ${m.categoryName}${names ? ` (Schreibweisen: ${names})` : ""}`;
    })
    .join("\n");
  const json = JSON.stringify(buildSuggestionFile(merchants).merchants);
  const full = rulesIssueUrl(title, `${list}\n\nZum Übernehmen:\n\n\`\`\`json\n${json}\n\`\`\`\n\nErstellt mit Thesarium.`);
  if (full.length <= MAX_URL_LENGTH) return { url: full, needsFile: false };
  return {
    url: rulesIssueUrl(title, "Bitte zieh die eben gespeicherte Datei `thesarium-haendler-vorschlaege.json` hier hinein.\n\nErstellt mit Thesarium."),
    needsFile: true,
  };
}

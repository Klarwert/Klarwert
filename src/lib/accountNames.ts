import type { AccountType } from "@/db/types";
import i18n from "@/i18n";

/** Vorschläge für Kontonamen: kurzer Anbietername und Kontoart, zum Beispiel „C24 Giro“ oder „TR Verrechnung“. */

const SHORT_NAMES: Record<string, string> = {
  "trade republic": "TR",
  "scalable capital": "Scalable",
  "american express": "Amex",
  "interactive brokers": "IBKR",
  hypovereinsbank: "HVB",
  "volksbank/gls": "Volksbank",
  "finanzen invest": "ZERO",
  "finanzfluss copilot": "Finanzfluss",
  "portfolio performance": "",
};

export function shortProviderName(name: string): string {
  // „Openbank (früher Santander)“ und „Volksbank / Raiffeisenbank“: Der erste Teil genügt.
  const short = name.replace(/\s*\(.*\)\s*$/, "").split(" / ")[0].trim();
  return SHORT_NAMES[short.toLowerCase()] ?? short;
}

/** „settlement“ ist das Verrechnungskonto zu einem Depot. In der Datenbank ist es ein Girokonto. */
export type NameableType = AccountType | "settlement";

export const typeLabel = (type: NameableType): string => i18n.t(`vermoegen:shortType.${type}`);

export function suggestAccountName(provider: string, type: NameableType, taken: string[] = []): string {
  const short = shortProviderName(provider);
  const label = typeLabel(type);
  // „Tagesgeld DKB“ oder „Mein Depot“ sagt schon, was es ist.
  const base = short.toLowerCase().includes(label.toLowerCase()) ? short : [short, label].filter(Boolean).join(" ");
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i += 1) name = `${base} ${i}`;
  return name;
}

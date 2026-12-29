import type { SyncProviderId } from "@/db/types";
import type { FintsBank } from "@/lib/sync/providers/fints";
import type { Provider } from "./guides";

/**
 * Auf welchen Wegen kommen die Daten eines Anbieters in die App, und welcher passt am besten?
 *
 * Reine Funktionen ohne Datenbank und Oberfläche. Wer die Empfehlung ändern will, ändert nur `recommendWay`.
 */

export type WayId = SyncProviderId | "file";

export interface Way {
  id: WayId;
  /** Name der Bank bei Enable Banking, null = der Nutzer wählt sie dort aus der Liste */
  bankName: string | null;
  /** Ob die Bank dabei ist, zeigt sich erst in dieser Liste. */
  uncertain?: boolean;
  /** Mit eigenem Konto noch nicht ausprobiert */
  unproven?: boolean;
}

/** Was dem Nutzer wichtig ist. Gilt für alle Banken, je Bank kann er trotzdem etwas anderes nehmen. */
export const WAY_PREFERENCES = ["recommended", "automatic", "direct", "file"] as const;
export type WayPreference = (typeof WAY_PREFERENCES)[number];

const PREFERRED: Record<Exclude<WayPreference, "recommended">, WayId[]> = {
  automatic: ["scalable", "enable_banking"],
  direct: ["comdirect", "scalable", "fints"],
  file: ["file"],
};

/** Banken, die der Anbieter über FinTS erreicht. `"any"` steht für „Andere Bank“. */
export const fintsBanksOf = (provider: Pick<Provider, "fints">, banks: FintsBank[]): FintsBank[] =>
  provider.fints === "any" ? banks : provider.fints ? banks.filter((b) => b.group === provider.fints) : [];

export function waysFor(provider: Provider, banks: FintsBank[]): Way[] {
  const ways: Way[] = [];
  if (provider.connect) ways.push({ id: provider.connect.provider, bankName: provider.connect.bankName });
  // Enable Banking kennt die meisten Banken.
  else if (provider.group === "bank") ways.push({ id: "enable_banking", bankName: null, uncertain: true });
  if (fintsBanksOf(provider, banks).length > 0) ways.push({ id: "fints", bankName: provider.name, unproven: !provider.fintsProven });
  if (provider.file !== "none") ways.push({ id: "file", bankName: null });
  return ways;
}

/**
 * 1. Eine eigene Schnittstelle des Anbieters bringt am meisten, etwa alle Käufe im Depot.
 * 2. Ist Enable Banking schon eingerichtet, kostet jede weitere Bank nur noch zwei Anmeldungen und läuft dann von selbst.
 * 3. FinTS steht in einer Minute und braucht keinen Dienst dazwischen. Empfohlen wird es erst, wenn es mit dieser Bank
 *    nachweislich klappt.
 */
export function recommendWay(ways: Way[], { enableBankingReady }: { enableBankingReady: boolean }): Way | null {
  const find = (id: WayId) => ways.find((w) => w.id === id);
  const fints = find("fints");
  return (
    find("comdirect") ?? find("scalable") ?? (enableBankingReady ? find("enable_banking") : undefined) ?? (fints?.unproven ? undefined : fints) ?? find("enable_banking") ?? fints ?? find("file") ?? null
  );
}

/** Der Weg, der oben steht: was der Nutzer bevorzugt, sonst die Empfehlung. */
export function firstWay(ways: Way[], recommended: Way | null, preference: WayPreference): Way | null {
  if (preference === "recommended") return recommended;
  return PREFERRED[preference].map((id) => ways.find((w) => w.id === id)).find((w) => w !== undefined) ?? recommended;
}

/** Findet die Bank zu einer IBAN oder Bankleitzahl. `null`: unvollständig oder nicht dabei. */
export function findFintsBank(input: string, banks: FintsBank[]): FintsBank | null {
  const code = bankCodeOf(input);
  return (code && banks.find((b) => b.code === code)) || null;
}

/** Die Bankleitzahl in einer deutschen IBAN steht hinter Land und Prüfziffer. `null`, solange die Eingabe unvollständig ist. */
export function bankCodeOf(input: string): string | null {
  const text = input.replace(/\s+/g, "").toUpperCase();
  return /^\d{8}$/.exec(text)?.[0] ?? /^DE\d{2}(\d{8})\d{10}$/.exec(text)?.[1] ?? null;
}

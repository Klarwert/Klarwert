import { getSetting, setSetting } from "@/db/repositories/settings";
import { applyMerchantDataRelease, parseMerchantDataRelease, type MerchantDataRelease } from "@/db/repositories/merchants";
import { reevaluateAllRuleBasedTransactions } from "@/lib/pipeline";
import { daysBetween } from "@/lib/portfolio/performance";
import { todayIso } from "@/lib/dates";
import { applyBankProfileRelease, parseBankProfileRelease, type BankProfileRelease } from "@/lib/import/bankProfileRelease";

/**
 * Händler und Bankformate aus Thesarium-Community-Rules (docs/adr/009-community-daten-aus-tag.md).
 * `stable` zeigt immer auf den zuletzt freigegebenen Stand, nie auf `main`: Ein fehlerhafter Beitrag
 * kommt so bei niemandem an, und zurücknehmen heißt, `stable` zurückzusetzen. Gibt es `stable` nicht,
 * ist nichts neuer als die Listen, die Thesarium selbst mitbringt.
 */
const SOURCE = "https://raw.githubusercontent.com/Thesarium/Thesarium-Community-Rules/stable/dist";

const CHECK_EVERY_DAYS = 7;

export interface CommunityData {
  merchants: MerchantDataRelease;
  banks: BankProfileRelease;
}

async function loadJson(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: "no-cache", credentials: "omit", referrerPolicy: "no-referrer" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Lädt und prüft beide Dateien. null = es ist nichts freigegeben. */
export async function loadCommunityData(): Promise<CommunityData | null> {
  const [merchants, banks] = await Promise.all([loadJson(`${SOURCE}/haendler.json`), loadJson(`${SOURCE}/bankprofile.json`)]);
  if (merchants === null || banks === null) return null;
  return { merchants: parseMerchantDataRelease(merchants), banks: parseBankProfileRelease(banks) };
}

/** Übernimmt Neues. Eigene Änderungen an Händlern und Bankformaten bleiben bestehen. */
export async function applyCommunityData(data: CommunityData): Promise<void> {
  await applyMerchantDataRelease(data.merchants);
  await applyBankProfileRelease(data.banks);
  await setSetting("community_version", versionOf(data));
  // Neue Händler helfen auch den Buchungen, die bisher niemand zuordnen konnte.
  await reevaluateAllRuleBasedTransactions();
}

const versionOf = (data: CommunityData) => `${data.merchants.source_version}|${data.banks.source_version}`;

/** Höchstens einmal pro Woche und nur, wenn der Nutzer die Suche nach Updates eingeschaltet hat. */
export async function updateCommunityDataIfDue(): Promise<boolean> {
  if ((await getSetting("check_updates_on_startup")) !== "1") return false;
  const last = await getSetting("community_last_check");
  if (last && daysBetween(last, todayIso()) < CHECK_EVERY_DAYS) return false;
  const data = await loadCommunityData();
  await setSetting("community_last_check", todayIso());
  if (data === null || versionOf(data) === (await getSetting("community_version"))) return false;
  await applyCommunityData(data);
  return true;
}

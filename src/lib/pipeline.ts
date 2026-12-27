import { getDb, runInTransaction } from "@/db/client";
import { listRules, type RuleWithConditions } from "@/db/repositories/rules";
import type { DepotKind, MerchantAlias } from "@/db/types";
import Database from "@tauri-apps/plugin-sql";


interface PipelineTx {
  id: number;
  asset_id: number;
  booking_date: string;
  counterparty: string;
  purpose: string | null;
  amount_cents: number;
  category_id: number | null;
  categorization_source: string;
  is_transfer: 0 | 1;
  transfer_pair_id: number | null;
  depot_kind: DepotKind | null;
  extra_fields_json?: string | null;
  real_payee?: string | null;
}

const PIPELINE_COLUMNS =
  "id, asset_id, booking_date, counterparty, purpose, amount_cents, category_id, categorization_source, is_transfer, transfer_pair_id, depot_kind, extra_fields_json, real_payee";

/** Baut aus einer PipelineTx die für conditionMatches/findMatchingRule benötigte SuggestTx. */
function buildSuggestTx(tx: PipelineTx): SuggestTx {
  let extraFields: Record<string, string> | undefined;
  if (tx.extra_fields_json) {
    try {
      extraFields = JSON.parse(tx.extra_fields_json);
    } catch {
      extraFields = undefined;
    }
  }
  return {
    asset_id: tx.asset_id,
    counterparty: tx.counterparty,
    purpose: tx.purpose,
    amount_cents: tx.amount_cents,
    extraFields,
  };
}

export interface PipelineResult {
  categorized: number;
  transfersFound: number;
}

/**
 * Händler, Verträge, Personen und Regeln ändern sich während eines Laufs nicht. Jede dieser Abfragen
 * läuft deshalb nur einmal je Lauf statt einmal je Buchung.
 */
class Lookups {
  private readonly results = new Map<string, Promise<unknown>>();

  constructor(readonly db: Database) {}

  select<T>(sql: string, params: unknown[] = []): Promise<T> {
    return this.once(`${sql}|${params.join("|")}`, () => this.db.select<T>(sql, params));
  }

  once<T>(key: string, load: () => Promise<T>): Promise<T> {
    let result = this.results.get(key);
    if (!result) {
      result = load();
      this.results.set(key, result);
    }
    return result as Promise<T>;
  }
}

async function getKontentransferCategoryId(db: Database): Promise<number | null> {
  const rows = await db.select<{ id: number }[]>(
    `select id from categories where name = 'Kontentransfer' and parent_id in
       (select id from categories where name = 'Bank und Kredit') limit 1`,
  );
  return rows[0]?.id ?? null;
}

import { findMatchingRule, evaluateConditionGroups, type SuggestTx } from "./pipeline/suggest-category";
import { isCapitalIncome, isSalary, keywordCategory } from "./pipeline/keywords";
import {
  normalizeCounterparty,
  calculateSimilarity,
  couldBeSimilar,
  isPaymentProvider,
  matchesAny,
  patternScore,
  preparePattern,
  prepareTarget,
  realCounterparty,
  similarityScore,
  type PreparedPattern,
} from "./merchant-match";
import { logCategorization } from "@/db/repositories/merchants";
import { OWN_ALIAS_PRIORITY } from "@/db/seedMerchants";
import { normalizeFingerprint } from "@/db/repositories/transactions";
import { removeWrongContracts } from "@/lib/contractDetection";
import { loadOpenContracts, matchContract, type OpenContract } from "@/lib/contractMatching";
import { listOwnNames } from "@/lib/ownAccountDetection";
import { isValidIban, saveOwnIban } from "@/lib/ownIban";
import { splitTransferText } from "@/lib/payeeName";
import { addDays, daysBetween } from "@/lib/portfolio/performance";
import {
  detectInvestment,
  isOwnName,
  isSavingAccount,
  judgeTransfer,
  MAX_GAP_DAYS,
  type InvestmentKind,
  type OwnAccount,
  type TransferJudgement,
  type TransferSide,
} from "@/lib/ownTransfers";

// Architektur-Entscheidung: Zwei Händler-Lookup-Pfade sind bewusst getrennt (ADR-intern).
// - pipeline.ts (findMerchantMatch): vollständiger Multi-Pass-Match (IBAN → Alias → Fuzzy-Similarity) für den
//   Import-Zeitpunkt. Kann logCategorization schreiben und Benachrichtigungen auslösen.
// - suggest-category.ts (suggestCategory): leichtgewichtiger Einzel-Lookup für den interaktiven
//   Aufräum-Modus. Kein Side-Effect-Schema, kein Fuzzy-Fallback – absichtlich schlanker.
// Eine Zusammenführung würde die Trennlinie zwischen "Hintergrund-Pipeline" und "interaktivem Helfer"
// aufheben. Das gemeinsame Kern-Matching (conditionMatches/evaluateConditionGroups/findMatchingRule)
// ist bereits in suggest-category.ts zentralisiert und wird von pipeline.ts importiert (Zeilen oben).

interface MerchantMatchResult {
  merchant_id: number;
  category_id: number | null;
  matched_by: "merchant_iban" | "merchant_alias";
  confidence: number;
  /** Mitgeliefert und nicht angepasst */
  is_default: 0 | 1;
  /** Rang des Musters, entscheidet bei Gleichstand */
  rank: number;
}

interface MerchantMatchWithAlternatives {
  best: MerchantMatchResult;
  alternatives: MerchantMatchResult[];
}

interface PreparedAlias {
  merchant_id: number;
  default_category_id: number | null;
  is_default: 0 | 1;
  pattern: PreparedPattern;
  rank: number;
}

function loadAliases(lookups: Lookups): Promise<PreparedAlias[]> {
  return lookups.once("aliases", async () => {
    const rows = await lookups.select<(Omit<PreparedAlias, "pattern" | "rank"> & Pick<MerchantAlias, "match_type" | "match_field" | "match_value">)[]>(
      `select m.id as merchant_id, m.default_category_id, ma.match_type, ma.match_field, ma.match_value,
         case when m.is_builtin = 1 and m.is_modified = 0 and ma.priority != ${OWN_ALIAS_PRIORITY} then 1 else 0 end as is_default
       from merchant_aliases ma
       join merchants m on m.id = ma.merchant_id
       where m.is_active = 1
         and m.id not in (select merchant_id from merchant_suppressions)
       order by
         case ma.match_type when 'iban' then 1 when 'name_exact' then 2 when 'regex' then 3 else 4 end,
         case ma.match_field when 'counterparty' then 1 when 'purpose' then 2 else 3 end,
         ma.priority, length(ma.match_value) desc, ma.id`,
    );
    return rows.map(({ match_type, match_field, match_value, ...row }, rank) => ({ ...row, rank, pattern: preparePattern({ match_type, match_field, match_value }) }));
  });
}

/** Viele Buchungen haben denselben Empfänger, gesucht wird je Empfänger und Zweck nur einmal. */
function findMerchantMatch(tx: PipelineTx, lookups: Lookups): Promise<MerchantMatchWithAlternatives | null> {
  const iban = extractCounterpartyIban(tx)?.toLowerCase() ?? "";
  return lookups.once(`merchant|${iban}|${tx.counterparty}|${tx.purpose ?? ""}|${tx.real_payee ?? ""}`, () => searchMerchant(tx, iban, lookups));
}

async function searchMerchant(tx: PipelineTx, iban: string, lookups: Lookups): Promise<MerchantMatchWithAlternatives | null> {
  const target = prepareTarget(tx);
  const aliases = await loadAliases(lookups);
  const passes = {
    exact: (a: PreparedAlias) => (a.pattern.type === "iban" ? Number(iban !== "" && a.pattern.value === iban) : patternScore(a.pattern, target, a.is_default === 0)),
    similar: (a: PreparedAlias) => similarityScore(a.pattern, target, a.is_default === 0),
  };
  // Fast alle Muster schauen nur auf den Empfänger. Ihr Ergebnis gilt für jeden Verwendungszweck.
  const onlyName = (a: PreparedAlias) => a.pattern.type !== "iban" && a.pattern.field === "counterparty";
  const { raw, normalized } = target.counterparty;
  for (const [pass, score] of Object.entries(passes)) {
    const search = (candidates: PreparedAlias[]) =>
      candidates.flatMap<MerchantMatchResult>((a) => {
        const confidence = Math.round(score(a) * 100) / 100;
        if (confidence < 0.8) return [];
        return { merchant_id: a.merchant_id, category_id: a.default_category_id, matched_by: a.pattern.type === "iban" ? "merchant_iban" : "merchant_alias", confidence, is_default: a.is_default, rank: a.rank };
      });
    const byName = await lookups.once(`${pass}|${raw}|${normalized}`, () => Promise.resolve(search(aliases.filter(onlyName))));
    const matches = [...search(aliases.filter((a) => !onlyName(a))), ...byName].sort((a, b) => a.rank - b.rank);
    if (matches.length > 0) {
      const [best, ...rest] = dedupeByMerchant(matches);
      return { best, alternatives: rest.slice(0, 2) };
    }
  }
  return null;
}

interface MerchantRuleRow {
  id: number;
  priority: number;
  category_id: number | null;
}

/**
 * Nach einem Alias-Treffer (Ebene A): die verknüpften `rules` dieses Händlers in Prioritätsreihenfolge
 * prüfen, erste treffende gewinnt (siehe thesarium-haendler-regel-konzept-v2.md). Eine Regel ohne
 * Bedingungen gilt als Default-Treffer (deckt den einfachen Fall "ein Alias, eine Kategorie" ab).
 * Hat der Händler keine einzige verknüpfte Regel (z. B. noch nicht migrierter/älterer Datensatz),
 * fällt die Funktion auf `fallbackCategoryId` (merchants.default_category_id) zurück.
 */
async function resolveMerchantCategory(
  merchantId: number,
  tx: PipelineTx,
  lookups: Lookups,
  fallbackCategoryId: number | null,
): Promise<{ categoryId: number | null; ruleId: number | null }> {
  const rules = await lookups.select<MerchantRuleRow[]>(
    "select id, priority, category_id from rules where merchant_id = $1 and is_deleted = 0 order by priority asc",
    [merchantId],
  );
  if (rules.length === 0) return { categoryId: fallbackCategoryId, ruleId: null };

  const suggestTx = buildSuggestTx(tx);
  for (const rule of rules) {
    const groupRows = await lookups.select<{ id: number }[]>(
      "select id from rule_condition_groups where rule_id = $1 order by group_order asc",
      [rule.id],
    );
    const groups = await Promise.all(
      groupRows.map(async (g) => ({
        conditions: await lookups.select<import("@/db/types").RuleCondition[]>(
          "select * from rule_conditions where group_id = $1",
          [g.id],
        ),
      })),
    );
    if (evaluateConditionGroups(groups, suggestTx)) {
      return { categoryId: rule.category_id ?? fallbackCategoryId, ruleId: rule.id };
    }
  }
  return { categoryId: fallbackCategoryId, ruleId: null };
}

/** Mitgeliefert, nicht angepasst und ohne eigene Regel */
async function isUntouchedMerchant(match: MerchantMatchResult, lookups: Lookups): Promise<boolean> {
  if (match.is_default === 0) return false;
  const rules = await lookups.select<{ id: number }[]>("select id from rules where merchant_id = $1 and is_deleted = 0 limit 1", [match.merchant_id]);
  return rules.length === 0;
}

/** So viel Geld vom Supermarkt ist keine Erstattung, sondern eher das Gehalt. Das ordnet besser ein Mensch zu. */
const LARGE_INCOME_CENTS = 50_000;

/** Was Händler oder Ähnlichkeit geraten haben, weicht dem, was sicher ist: Eine Dividende von Apple ist kein Einkauf bei Apple. */
const CERTAIN_CATEGORY = `category_id = case when categorization_source = 'none' then coalesce(category_id, (select id from categories where template_key = $1))
    else (select id from categories where template_key = $1) end,
  merchant_id = null, categorization_source = 'none', categorization_confidence = null`;

/** Je Händler zählt sein bester Treffer. Eigene und angepasste Händler gehen vor den mitgelieferten. */
function dedupeByMerchant(candidates: MerchantMatchResult[]): MerchantMatchResult[] {
  const byMerchant = new Map<number, MerchantMatchResult>();
  for (const c of candidates) {
    const existing = byMerchant.get(c.merchant_id);
    if (!existing || c.confidence > existing.confidence) byMerchant.set(c.merchant_id, c);
  }
  return [...byMerchant.values()].sort((a, b) => a.is_default - b.is_default || b.confidence - a.confidence);
}

interface SimilarityMatch {
  category_id: number;
  confidence: number;
  alternatives: { category_id: number; confidence: number }[];
}

interface ManualRow {
  counterparty: string;
  purpose: string | null;
  real_payee: string | null;
  category_id: number;
  amount_cents: number;
  booking_date: string;
}

const loadManual = (lookups: Lookups): Promise<ManualRow[]> =>
  lookups.once("manual-rows", () =>
    lookups.select<ManualRow[]>(
      `select counterparty, purpose, real_payee, category_id, amount_cents, booking_date from transactions
       where is_deleted = 0 and categorization_source = 'manual' and category_id is not null`,
    ),
  );

const MONTH_DAYS = 365.25 / 12;

/** Liegen ganze Monate dazwischen? Wochenenden und kurze Monate verschieben eine Abbuchung um ein paar Tage. */
function isMonthsApart(a: string, b: string): boolean {
  const days = Math.abs(daysBetween(a, b));
  const months = Math.round(days / MONTH_DAYS);
  return months >= 1 && Math.abs(days - months * MONTH_DAYS) <= 4;
}

/**
 * Ein Abo über PayPal, bei dem die Bank den Laden nicht nennt: Hast du denselben Betrag in einem früheren Monat
 * schon selbst eingeordnet, gilt das auch hier. Waren es verschiedene Kategorien, bleibt es offen.
 */
async function findRepeatedPayment(tx: PipelineTx, lookups: Lookups): Promise<SimilarityMatch | null> {
  if (tx.amount_cents >= 0) return null;
  const sender = normalizeCounterparty(tx.counterparty);
  const rows = (await loadManual(lookups)).filter(
    (row) => row.amount_cents === tx.amount_cents && normalizeCounterparty(row.counterparty) === sender && isPaymentProvider(realCounterparty(row)) && isMonthsApart(row.booking_date, tx.booking_date),
  );
  const categories = new Set(rows.map((row) => row.category_id));
  return categories.size === 1 ? { category_id: rows[0].category_id, confidence: 0.85, alternatives: [] } : null;
}

/** Hast du einen ähnlichen Empfänger schon selbst eingeordnet, gilt das auch hier. */
async function findSimilarityMatch(tx: PipelineTx, lookups: Lookups): Promise<SimilarityMatch | null> {
  const name = realCounterparty(tx);
  // „PayPal“ allein sagt nicht, was gekauft wurde. Kommt derselbe Betrag jeden Monat, ist es trotzdem dasselbe.
  if (isPaymentProvider(name)) return findRepeatedPayment(tx, lookups);
  const target = normalizeCounterparty(name);
  if (!target) return null;
  return lookups.once(`similar|${target}`, async () => {
    const known = await lookups.once("manual", async () => {
      const rows = await loadManual(lookups);
      const unique = new Map<string, { category_id: number; normalized: string }>();
      for (const row of rows) {
        const merchant = realCounterparty(row);
        const normalized = normalizeCounterparty(merchant);
        if (normalized && !isPaymentProvider(merchant)) unique.set(`${row.category_id}|${normalized}`, { category_id: row.category_id, normalized });
      }
      return [...unique.values()];
    });

    // Je Kategorie zählt nur der beste Treffer. Die knapp unterlegenen zeigt die Buchung als Alternativen.
    const byCategory = new Map<number, number>();
    for (const m of known) {
      if (!couldBeSimilar(target, m.normalized, 0.6)) continue;
      const score = Math.round(calculateSimilarity(target, m.normalized) * 100) / 100;
      if (score >= 0.6 && score > (byCategory.get(m.category_id) ?? 0)) byCategory.set(m.category_id, score);
    }
    const [best, ...rest] = [...byCategory.entries()].map(([category_id, confidence]) => ({ category_id, confidence })).sort((a, b) => b.confidence - a.confidence);
    return best && best.confidence >= 0.85 ? { ...best, alternatives: rest.slice(0, 2) } : null;
  });
}

/** Unbestätigte Verträge ordnet erst die Vertragserkennung zu, sie sollen keine Kategorie bestimmen. */
async function findMatchingContract(tx: PipelineTx, lookups: Lookups): Promise<OpenContract | null> {
  const contracts = await lookups.once("contracts", async () => (await loadOpenContracts(lookups.db)).filter((c) => c.status === "confirmed" || c.status === "price_changed"));
  return matchContract(contracts, tx);
}

/** Der Händler ist bekannt, der Verwendungszweck weiß es aber genauer: „Allianz“ mit „Hausrat“ ist die Hausratversicherung. */
async function refineByPurpose(categoryId: number | null, tx: PipelineTx, lookups: Lookups): Promise<number | null> {
  const key = keywordCategory(tx);
  if (!key) return categoryId;
  const rows = await lookups.select<{ id: number; parent_id: number | null }[]>("select id, parent_id from categories where template_key = $1 and is_deleted = 0", [key]);
  return rows[0] && (categoryId === null || rows[0].parent_id === categoryId) ? rows[0].id : categoryId;
}

interface OwnContext {
  accounts: Map<number, OwnAccount>;
  names: string[];
}

function loadOwnContext(lookups: Lookups): Promise<OwnContext> {
  return lookups.once("own", async () => {
    const accounts = await lookups.select<(Omit<OwnAccount, "identifier"> & { iban: string | null; account_identifier: string | null })[]>(
      "select id, name, account_type, default_sparzweck_id, is_settlement, iban, account_identifier from assets where is_deleted = 0 and kind = 'account'",
    );
    return {
      accounts: new Map(accounts.map(({ iban, account_identifier, ...a }) => [a.id, { ...a, identifier: cleanIban(account_identifier ?? iban) }])),
      names: await listOwnNames(lookups.db),
    };
  });
}

const cleanIban = (raw: unknown) => (typeof raw === "string" && raw ? raw.toUpperCase().replace(/\s+/g, "") : null);

function toSide(tx: PipelineTx, own: OwnContext): TransferSide | null {
  const account = own.accounts.get(tx.asset_id);
  return account ? { ...tx, account, counterpartyIban: extractCounterpartyIban(tx) } : null;
}

/** Beste Gegenbuchung auf einem anderen eigenen Konto, samt Urteil, wie sicher sie dazugehört. */
async function findTransferPartner(
  tx: PipelineTx,
  db: Database,
  lookups: Lookups,
): Promise<{ partner: PipelineTx; judgement: Exclude<TransferJudgement, "no"> } | null> {
  const own = await loadOwnContext(lookups);
  const side = toSide(tx, own);
  // 0,00 € ist eine Mitteilung der Bank, keine Umbuchung.
  if (!side || tx.amount_cents === 0) return null;
  const dismissed = await lookups.select<{ asset_id_a: number; asset_id_b: number; amount_cents: number }[]>(
    "select asset_id_a, asset_id_b, amount_cents from dismissed_transfer_patterns",
  );
  // Auch schon einseitig erkannte Umbuchungen: Ihre Gegenbuchung kommt oft erst mit dem nächsten Import.
  const candidates = await db.select<PipelineTx[]>(
    `select ${PIPELINE_COLUMNS} from transactions
     where is_deleted = 0 and asset_id != $1 and transfer_pair_id is null and amount_cents = $2
       and (depot_kind is null or depot_kind in ('deposit', 'withdrawal'))
       and booking_date between $3 and $4
     order by id`,
    [tx.asset_id, -tx.amount_cents, addDays(tx.booking_date, -MAX_GAP_DAYS), addDays(tx.booking_date, MAX_GAP_DAYS)],
  );

  let best: { partner: PipelineTx; judgement: Exclude<TransferJudgement, "no">; rank: number } | null = null;
  for (const partner of candidates) {
    const other = toSide(partner, own);
    const judgement = other ? judgeTransfer(side, other, own.names) : "no";
    if (judgement === "no") continue;
    const rejected = dismissed.some(
      (d) =>
        Math.abs(d.amount_cents) === Math.abs(tx.amount_cents) &&
        ((d.asset_id_a === tx.asset_id && d.asset_id_b === partner.asset_id) || (d.asset_id_b === tx.asset_id && d.asset_id_a === partner.asset_id)),
    );
    if (rejected && judgement !== "sure") continue;
    // Nur Betrag und Datum: Eine Seite, die schon einen anderen Zweck hat, ist Zufall.
    if (judgement === "weak" && (partner.category_id !== null || partner.categorization_source !== "none")) continue;
    const rank = { sure: 0, likely: 10, weak: 20 }[judgement] + Math.abs(daysBetween(tx.booking_date, partner.booking_date));
    if (!best || rank < best.rank) best = { partner, judgement, rank };
  }
  return best;
}

function extractCounterpartyIban(tx: { extra_fields_json?: string | null }): string | null {
  if (!tx.extra_fields_json) return null;
  try {
    return cleanIban((JSON.parse(tx.extra_fields_json) as { recipient_iban?: unknown })?.recipient_iban);
  } catch {
    return null;
  }
}

/**
 * Stufe 1 (höchste Konfidenz): Gegenpartei-IBAN gegen assets.iban aller eigenen Konten. Funktioniert
 * auch OHNE Gegenbuchung (z. B. Depot ohne CSV-Export) und ignoriert dismissed_transfer_patterns
 * bewusst – ein IBAN-Treffer ist ein stärkeres Signal als das unterdrückte Betragsmuster.
 */
async function findTransferPartnerByIban(tx: PipelineTx, lookups: Lookups): Promise<{ assetId: number } | null> {
  const counterpartyIban = extractCounterpartyIban(tx);
  if (!counterpartyIban) return null;
  const rows = await lookups.select<{ id: number }[]>(
    "select id from assets where is_deleted = 0 and iban is not null and upper(replace(iban, ' ', '')) = $1 and id != $2",
    [counterpartyIban, tx.asset_id],
  );
  return rows[0] ? { assetId: rows[0].id } : null;
}

interface SavingTarget {
  account_type: string | null;
  default_sparzweck_id: number | null;
  is_settlement: 0 | 1;
}

/** Wendet Transfer+Sparen-Markierung auf EINE Transaktion an (Stufe 1 – Gegenbuchung ggf. nicht vorhanden). */
async function applySingleSidedTransfer(
  tx: PipelineTx,
  destinationAssetId: number,
  categoryId: number | null,
  db: Database,
): Promise<void> {
  await db.execute(
    "update transactions set is_transfer = 1, transfer_status = 'confirmed', category_id = coalesce(category_id, $1) where id = $2",
    [categoryId, tx.id],
  );
  // Bewusst KEIN Vorzeichen-Filter mehr hier: destinationAssetId ist per IBAN-Match immer das gleiche
  // eigene Konto, unabhängig von der Buchungsrichtung. Eine Einzahlung (tx negativ) UND eine Entnahme
  // (tx positiv, Geld kommt von diesem Konto zurück) müssen beide erfasst werden – sonst verringert
  // eine Entnahme vom Sparkonto den ausgewiesenen Sparstand nie (siehe Bugfix-Runde 3, Punkt 4:
  // getCumulativeSaving() summiert -amount_cents, das Vorzeichen der markierten Zeile allein
  // entscheidet, ob es sich um Zu- oder Abgang handelt).
  const destination = await db.select<SavingTarget[]>(
    "select account_type, default_sparzweck_id, is_settlement from assets where id = $1",
    [destinationAssetId],
  );
  const dest = destination[0];
  if (dest && isSavingAccount(dest)) {
    await db.execute("update transactions set is_saving = 1, sparzweck_id = coalesce(sparzweck_id, $1) where id = $2", [
      dest.default_sparzweck_id,
      tx.id,
    ]);
  }
}

async function applyTransferPair(txA: PipelineTx, txB: PipelineTx, confirmed: boolean, categoryId: number | null, db: Database): Promise<void> {
  const status = confirmed ? "confirmed" : "suggested";
  for (const [own, other] of [[txA, txB], [txB, txA]]) {
    await db.execute(
      `update transactions set is_transfer = 1, transfer_pair_id = $1, transfer_status = case when transfer_status = 'confirmed' then 'confirmed' else $2 end,
         category_id = coalesce(category_id, $3) where id = $4`,
      [other.id, status, categoryId, own.id],
    );
  }

  const [assetA, assetB] = await db.select<({ id: number } & SavingTarget)[]>(
    "select id, account_type, default_sparzweck_id, is_settlement from assets where id in ($1, $2)",
    [txA.asset_id, txB.asset_id],
  );
  const assetByAssetId = (assetId: number) => (assetA?.id === assetId ? assetA : assetB?.id === assetId ? assetB : undefined);
  const assetTxA = assetByAssetId(txA.asset_id);
  const assetTxB = assetByAssetId(txB.asset_id);

  // Wichtig: die Sparen-Markierung (is_saving/sparzweck_id) läuft immer auf der NICHT-Spar-Seite des
  // Paares (typischerweise das Girokonto) – ihr Vorzeichen encodiert bereits korrekt Zu- (negativ,
  // Geld verlässt das Girokonto) vs. Abgang (positiv, Geld kommt vom Sparkonto zurück). Die Spar-Seite
  // selbst bekommt keine Sparzweck-Zuordnung (sonst würde getCumulativeSaving beide Seiten zählen).
  let savingLeg: PipelineTx | null = null;
  let savingAsset: { default_sparzweck_id: number | null } | undefined;
  if (isSavingAccount(assetTxA) && !isSavingAccount(assetTxB)) {
    savingLeg = txB;
    savingAsset = assetTxA;
  } else if (isSavingAccount(assetTxB) && !isSavingAccount(assetTxA)) {
    savingLeg = txA;
    savingAsset = assetTxB;
  }
  if (savingLeg && savingAsset) {
    await db.execute("update transactions set is_saving = 1, sparzweck_id = coalesce(sparzweck_id, $1) where id = $2", [
      savingAsset.default_sparzweck_id,
      savingLeg.id,
    ]);
  }
}

/** Ohne Gegenkonto bleibt es ein Vorschlag. Kommt das Geld auf einem Sparkonto an, ist es gespart. */
async function applyOwnNameTransfer(tx: PipelineTx, account: OwnAccount | undefined, categoryId: number | null, db: Database): Promise<void> {
  const known = await db.select<{ id: number }[]>(
    `select id from transactions
     where is_deleted = 0 and transfer_status = 'confirmed' and transfer_pair_id is null and lower(counterparty) = lower($1) limit 1`,
    [tx.counterparty],
  );
  await db.execute(
    `update transactions set is_transfer = 1, transfer_status = $1, category_id = coalesce(category_id, $2),
       is_saving = $3, sparzweck_id = coalesce(sparzweck_id, $4) where id = $5`,
    [known.length > 0 ? "confirmed" : "suggested", categoryId, isSavingAccount(account) ? 1 : 0, account?.default_sparzweck_id ?? null, tx.id],
  );
}

async function isDismissedName(counterparty: string, lookups: Lookups): Promise<boolean> {
  const rows = await lookups.select<{ name: string }[]>("select name from dismissed_transfer_names");
  const key = normalizeCounterparty(counterparty);
  return rows.some((r) => r.name === key);
}

/** Auf einem Sparkonto wechselt das Geld nur die Form, gespart war es schon beim Eingang. */
async function applyInvestment(tx: PipelineTx, kind: InvestmentKind, account: OwnAccount | undefined, db: Database): Promise<void> {
  const internal = isSavingAccount(account);
  await db.execute(
    `update transactions set category_id = coalesce(category_id, (select id from categories where template_key = $1)),
       is_saving = $2, is_transfer = $3, transfer_status = $4 where id = $5`,
    [`sparen_anlegen.${kind}`, internal ? 0 : 1, internal ? 1 : 0, internal ? "confirmed" : null, tx.id],
  );
}

const DEPOT_CATEGORY: Record<DepotKind, string> = {
  buy: "sparen_anlegen.wertpapieranlage",
  sell: "sparen_anlegen.wertpapieranlage",
  dividend: "einnahmen.kapitaleinkommen",
  interest: "einnahmen.kapitaleinkommen",
  // Steuern auf Erträge mindern die Erträge.
  tax: "einnahmen.kapitaleinkommen",
  fee: "bank_kredit.bankgebuehren",
  deposit: "bank_kredit.kontentransfer",
  withdrawal: "bank_kredit.kontentransfer",
};

/**
 * Buchungen rund ums Depot. Auf dem Verrechnungskonto wechselt das Geld beim Kauf nur die Form,
 * gespart war es schon bei der Einzahlung. Kauft jemand direkt vom Alltagskonto, zählt erst der Kauf.
 */
async function applyDepotKind(tx: PipelineTx, kind: DepotKind, own: OwnContext, db: Database): Promise<void> {
  const account = own.accounts.get(tx.asset_id);
  const settlement = isSavingAccount(account);
  const isTrade = kind === "buy" || kind === "sell";
  const isMovement = kind === "deposit" || kind === "withdrawal";
  // Gibt es das Konto, von dem das Geld kam, in Thesarium, zählt das Sparen dort.
  const elsewhere = [...own.accounts.values()].some((a) => !isSavingAccount(a) && a.account_type === "giro");
  const saving = (isTrade && !settlement) || (isMovement && settlement && !elsewhere);
  const transfer = (isTrade && settlement) || isMovement;
  await db.execute(
    `update transactions set ${CERTAIN_CATEGORY},
       is_saving = $2, is_transfer = $3, transfer_status = $4, exclude_from_stats = $5,
       sparzweck_id = case when $2 = 1 then coalesce(sparzweck_id, $6) else sparzweck_id end where id = $7`,
    [DEPOT_CATEGORY[kind], saving ? 1 : 0, transfer ? 1 : 0, transfer ? "confirmed" : null, isTrade && settlement ? 1 : 0, account?.default_sparzweck_id ?? null, tx.id],
  );
}

/**
 * Manche Broker zahlen eine Dividende aus und kaufen davon sofort dasselbe Papier nach. Dann ist sie Einnahme
 * und im selben Zug gespart. Sonst bliebe sie als „übrig“ stehen, obwohl das Geld längst angelegt ist.
 */
async function markReinvestments(db: Database): Promise<void> {
  await db.execute(
    `update transactions set is_saving = 1, is_transfer = 0, transfer_status = null, exclude_from_stats = 0
     where depot_kind = 'buy' and exclude_from_stats = 1 and is_deleted = 0 and categorization_source != 'manual'
       and exists (select 1 from transactions d where d.depot_kind = 'dividend' and d.is_deleted = 0 and d.asset_id = transactions.asset_id
         and d.amount_cents = -transactions.amount_cents and lower(d.counterparty) = lower(transactions.counterparty)
         and abs(julianday(d.booking_date) - julianday(transactions.booking_date)) <= 3)`,
  );
}

/** Alles unter „Sparen und Anlegen“ ist gespart, egal wie die Kategorie zustande kam. */
export async function markSavingByCategory(ids: number[], db: Database): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    await db.execute(
      `update transactions set is_saving = 1
       where is_saving = 0 and is_transfer = 0 and id in (${chunk.map((_, k) => `$${k + 1}`).join(", ")})
         and category_id in (
           select c.id from categories c left join categories p on p.id = c.parent_id
           where c.template_key = 'sparen_anlegen' or p.template_key = 'sparen_anlegen')`,
      chunk,
    );
  }
}

async function applyRule(tx: PipelineTx, rule: RuleWithConditions, db: Database): Promise<boolean> {
  const categoryId = rule.category_id ?? tx.category_id;
  await db.execute(
    `update transactions set
       category_id = coalesce($1, category_id),
       categorization_source = case when $1 is not null then 'rule' else categorization_source end,
       applied_rule_id = $2,
       is_transfer = case when $3 = 1 then 1 else is_transfer end,
       transfer_status = case when $3 = 1 then 'confirmed' else transfer_status end,
       is_saving = case when $4 = 1 then 1 else is_saving end,
       sparzweck_id = coalesce($5, sparzweck_id)
     where id = $6`,
    [categoryId, rule.id, rule.mark_as_transfer, rule.mark_as_saving, rule.sparzweck_id, tx.id],
  );
  if (rule.tag_id) {
    await db.execute(
      "insert or ignore into transaction_tags (transaction_id, tag_id) values ($1, $2)",
      [tx.id, rule.tag_id],
    );
  }
  return !!rule.category_id;
}

/**
 * Kategorisierungs-Pipeline (Product Spec Kap. 3):
 * Manuell > sichere Umbuchung > Vertrag > Umbuchung nach Betrag > Benutzerregeln > eigener Name >
 * Geldanlage > Gehalt > Kapitalerträge > Händler-DB > Ähnlichkeit > Wörter im Verwendungszweck > unkategorisiert.
 * Läuft nach jedem Import sowie bei manueller Transaktionsanlage. Überschreibt nie manuelle Zuweisungen.
 *
 * Die frühere separate "Regel-Vorlagen"-Stufe (Text-Suchbegriff -> Kategorie) ist entfallen und in
 * die Händler-Erkennung aufgegangen – jede Vorlage ist jetzt ein Händler mit einer verknüpften
 * `rules`-Zeile (siehe thesarium-haendler-regel-konzept-v2.md, migrateRuleTemplatesToMerchants()).
 *
 * @param transactionIds  IDs der zu bewertenden Transaktionen.
 * @param dbOrNull        Optionale offene DB-Connection (z. B. aus Import-Transaktion).
 *                        Wenn übergeben, wird diese verwendet – kein eigenes BEGIN/COMMIT!
 */
export async function runPipelineForTransactions(
  transactionIds: number[],
  dbOrNull?: Database,
): Promise<PipelineResult> {
  if (transactionIds.length === 0) return { categorized: 0, transfersFound: 0 };
  const db = dbOrNull ?? (await getDb());
  const lookups = new Lookups(db);
  const rules = await listRules();
  const kontentransferCategoryId = await getKontentransferCategoryId(db);

  let categorized = 0;
  let transfersFound = 0;

  const pending = await loadTransactions(transactionIds, db);

  for (const id of transactionIds) {
    const tx = pending.get(id);
    if (!tx || tx.categorization_source === "manual") continue;

    const rule = findMatchingRule(rules, buildSuggestTx(tx));
    const isMovement = tx.depot_kind === "deposit" || tx.depot_kind === "withdrawal";
    if (tx.depot_kind && !isMovement && (tx.depot_kind === "buy" || tx.depot_kind === "sell" || !rule)) {
      await applyDepotKind(tx, tx.depot_kind, await loadOwnContext(lookups), db);
      categorized += 1;
      continue;
    }
    // Ein verbundenes Paar ist geklärt. Nur eine eigene Regel darf es noch ergänzen.
    if (tx.transfer_pair_id !== null) {
      if (rule) await applyRule(tx, rule, db);
      continue;
    }
    const logTransfer = (confidence: number) => logCategorization({ transaction_id: id, matched_by: "transfer", confidence }, db);
    const linkPair = async (partner: PipelineTx, judgement: TransferJudgement) => {
      await applyTransferPair(tx, partner, judgement === "sure", kontentransferCategoryId, db);
      // Die Gegenbuchung kommt oft im selben Lauf noch dran und muss den neuen Stand kennen.
      const counterpart = pending.get(partner.id);
      if (counterpart) {
        counterpart.is_transfer = 1;
        counterpart.transfer_pair_id = tx.id;
        counterpart.category_id ??= kontentransferCategoryId;
      }
      await logTransfer({ sure: 1, likely: 0.9, weak: 0.7, no: 0 }[judgement]);
      transfersFound += 1;
    };

    // 1. Sichere Umbuchung. Sie geht vor dem Vertrag: Ein Dauerauftrag aufs eigene Tagesgeld ist keiner.
    const pair = await findTransferPartner(tx, db, lookups);
    if (pair && pair.judgement !== "weak") {
      await linkPair(pair.partner, pair.judgement);
      continue;
    }
    if (!tx.is_transfer) {
      const ibanMatch = await findTransferPartnerByIban(tx, lookups);
      if (ibanMatch) {
        await applySingleSidedTransfer(tx, ibanMatch.assetId, kontentransferCategoryId, db);
        await logTransfer(1);
        transfersFound += 1;
        continue;
      }
      if (rule?.mark_as_transfer) {
        await applyRule(tx, rule, db);
        await logCategorization({ transaction_id: id, matched_by: "user_rule", rule_id: rule.id, confidence: 1 }, db);
        transfersFound += 1;
        continue;
      }
    }

    if (isMovement && tx.depot_kind) {
      await applyDepotKind(tx, tx.depot_kind, await loadOwnContext(lookups), db);
      await logTransfer(1);
      transfersFound += 1;
      continue;
    }

    // 2. Vertrag. Eine Zahlung an sich selbst ist nur einer, wenn du ihn selbst bestätigt hast.
    const toOneself = !tx.is_transfer && !rule && isOwnName(tx.counterparty, (await loadOwnContext(lookups)).names) && !(await isDismissedName(tx.counterparty, lookups));
    const contractMatch = await findMatchingContract(tx, lookups);
    if (contractMatch && !(toOneself && contractMatch.status !== "confirmed")) {
      await db.execute(
        "update transactions set contract_id = $1, category_id = coalesce(category_id, $2), categorization_source = 'contract' where id = $3",
        [contractMatch.id, contractMatch.category_id, id],
      );
      await logCategorization({
        transaction_id: id,
        matched_by: "contract",
        confidence: 1.0,
      }, db);
      categorized += 1;
      continue;
    }

    // Nur Betrag und Datum passen: Ist der Empfänger ein bekannter Händler, war es Zufall.
    const merchantMatch = await findMerchantMatch(tx, lookups);
    if (pair && !rule && !merchantMatch && !(await findMerchantMatch(pair.partner, lookups))) {
      await linkPair(pair.partner, "weak");
      continue;
    }

    // 3. Benutzerregeln
    if (rule) {
      const didCategorize = await applyRule(tx, rule, db);
      if (didCategorize) {
        await logCategorization({
          transaction_id: id,
          matched_by: "user_rule",
          rule_id: rule.id,
          confidence: 1.0,
        }, db);
        categorized += 1;
      }
      continue;
    }

    // 4. Eigener Name als Empfänger, aber keine Gegenbuchung: vermutlich ein Konto, das hier nicht geführt wird.
    if (!tx.is_transfer) {
      const own = await loadOwnContext(lookups);
      if (toOneself && !isCapitalIncome(tx)) {
        await applyOwnNameTransfer(tx, own.accounts.get(tx.asset_id), kontentransferCategoryId, db);
        await logTransfer(0.8);
        transfersFound += 1;
        continue;
      }
    }

    // 5. Wertpapiere, Bausparen, Vorsorge
    const investment = isCapitalIncome(tx) ? null : detectInvestment(tx);
    if (investment) {
      await applyInvestment(tx, investment, (await loadOwnContext(lookups)).accounts.get(tx.asset_id), db);
      await logTransfer(0.9);
      categorized += 1;
      continue;
    }

    const similarityMatch = await findSimilarityMatch(tx, lookups);
    // Denselben Empfänger hast du schon einmal selbst eingeordnet: Das wiegt mehr als jede Voreinstellung.
    const isOwnChoice = similarityMatch?.confidence === 1 && similarityMatch.alternatives[0]?.confidence !== 1;

    if (!isOwnChoice && isSalary(tx)) {
      await db.execute("update transactions set category_id = coalesce(category_id, (select id from categories where template_key = 'einnahmen.gehalt')) where id = $1", [id]);
      categorized += 1;
      continue;
    }

    if (!isOwnChoice && isCapitalIncome(tx)) {
      await db.execute(`update transactions set ${CERTAIN_CATEGORY} where id = $2`, ["einnahmen.kapitaleinkommen", id]);
      categorized += 1;
      continue;
    }

    // 6. Händler-DB (Ebene A) – inkl. der zum Händler verknüpften Regeln (siehe resolveMerchantCategory)
    const isDefault = merchantMatch !== null && (await isUntouchedMerchant(merchantMatch.best, lookups));
    if (merchantMatch && !(isDefault && (isOwnChoice || tx.amount_cents >= LARGE_INCOME_CENTS))) {
      const { best, alternatives } = merchantMatch;
      const resolved = await resolveMerchantCategory(best.merchant_id, tx, lookups, best.category_id);
      const categoryId = isDefault || resolved.categoryId === null ? await refineByPurpose(resolved.categoryId, tx, lookups) : resolved.categoryId;
      // „PayPal“ ist ein Händler ohne Kategorie. Dann hilft vielleicht eine ähnliche Buchung.
      if (categoryId !== null || !similarityMatch) {
        await db.execute(
          `update transactions set
             merchant_id = $1,
             category_id = coalesce($2, category_id),
             categorization_source = 'merchant',
             categorization_confidence = $3,
             applied_rule_id = coalesce($4, applied_rule_id)
           where id = $5`,
          [best.merchant_id, categoryId, best.confidence, resolved.ruleId, id],
        );
        await logCategorization({
          transaction_id: id,
          matched_by: best.matched_by,
          merchant_id: best.merchant_id,
          rule_id: resolved.ruleId,
          confidence: best.confidence,
          alternatives: alternatives.map((a) => ({
            matched_by: a.matched_by,
            merchant_id: a.merchant_id,
            category_id: a.category_id,
            confidence: a.confidence,
          })),
        }, db);
        if (categoryId !== null) categorized += 1;
        continue;
      }
    }

    // 7. Ähnlichkeits-Fallback (Ebene A Ähnlichkeit)
    if (similarityMatch) {
      await db.execute(
        `update transactions set
           category_id = $1,
           categorization_source = 'similarity',
           categorization_confidence = $2,
           is_reviewed = 0
         where id = $3`,
        [similarityMatch.category_id, similarityMatch.confidence, id],
      );
      await logCategorization({
        transaction_id: id,
        matched_by: "similarity",
        confidence: similarityMatch.confidence,
        alternatives: similarityMatch.alternatives.map((a) => ({
          matched_by: "similarity" as const,
          category_id: a.category_id,
          confidence: a.confidence,
        })),
      }, db);
      categorized += 1;
      continue;
    }

    // 8. Der Empfänger ist unbekannt, aber der Verwendungszweck sagt, worum es geht: „Kindergeld“, „Abschlag Strom“
    const categoryId = tx.category_id ?? (await refineByPurpose(null, tx, lookups));
    if (categoryId !== null && tx.category_id === null) {
      await db.execute("update transactions set category_id = $1 where id = $2", [categoryId, id]);
      categorized += 1;
    }
  }

  await markSavingByCategory(transactionIds, db);
  await markReinvestments(db);
  return { categorized, transfersFound };
}

export interface RescanResult extends PipelineResult {
  /** Verträge und wiederkehrende Zahlungen, die in Wahrheit Umbuchungen oder Wertpapierkäufe waren */
  contractsRemoved: number;
  /** Konten, deren IBAN sich aus erkannten Umbuchungen ergab */
  ibansLearned: number;
}

/** Wertet ältere Buchungen neu aus, wenn die Erkennung besser geworden ist oder sich eigene Konten und Namen geändert haben. */
export async function rescanTransfersAndSavings(): Promise<RescanResult> {
  return runInTransaction(async (db) => {
    const before = await countTransfers(db);
    await splitTransferTexts(db);
    let categorized = 0;
    let ibansLearned = await learnIbans(db);
    // Eine neu gelernte IBAN verrät oft weitere Umbuchungen, deshalb höchstens ein zweiter Durchgang.
    for (let pass = 0; pass < 2; pass += 1) {
      const rows = await db.select<{ id: number }[]>(
        `select id from transactions
         where is_deleted = 0 and categorization_source != 'manual' and transfer_pair_id is null
           and (is_transfer = 0 or transfer_status = 'suggested' or depot_kind is not null)
         order by booking_date, id`,
      );
      const lookups = new Lookups(db);
      const own = await loadOwnContext(lookups);
      const ids: number[] = [];
      for (const tx of (await loadTransactions(rows.map((r) => r.id), db)).values()) {
        const iban = extractCounterpartyIban(tx);
        const knownIban = iban !== null && [...own.accounts.values()].some((a) => a.identifier === iban && a.id !== tx.asset_id);
        if (tx.depot_kind || knownIban || isOwnName(tx.counterparty, own.names) || isCapitalIncome(tx) || detectInvestment(tx)) ids.push(tx.id);
        else if ((await findTransferPartner(tx, db, lookups).then((p) => p && p.judgement !== "weak")) ?? false) ids.push(tx.id);
      }
      categorized += (await runPipelineForTransactions(ids, db)).categorized;
      await markSavingByCategory(rows.map((r) => r.id), db);
      const learned = await learnIbans(db);
      ibansLearned += learned;
      if (learned === 0) break;
    }
    const contractsRemoved = await removeWrongContracts(db);
    return { categorized, transfersFound: Math.max(0, (await countTransfers(db)) - before), contractsRemoved, ibansLearned };
  });
}

/** Ältere Importe von Trade Republic: Aus „Outgoing transfer for Max Mustermann (DE89…)“ werden Name und IBAN. */
async function splitTransferTexts(db: Database): Promise<void> {
  const rows = await db.select<{ id: number; booking_date: string; amount_cents: number; counterparty: string; purpose: string | null; extra_fields_json: string | null }[]>(
    "select id, booking_date, amount_cents, counterparty, purpose, extra_fields_json from transactions where source = 'import' and is_deleted = 0 and (counterparty like '% transfer for %' or counterparty like '% transfer from %' or counterparty like '% transfer to %')",
  );
  for (const row of rows) {
    const parts = splitTransferText(row.counterparty);
    if (!parts) continue;
    const extra = parts.iban && !extractCounterpartyIban(row) ? JSON.stringify({ ...(row.extra_fields_json ? (JSON.parse(row.extra_fields_json) as object) : {}), recipient_iban: parts.iban }) : row.extra_fields_json;
    await db.execute("update transactions set counterparty = $1, purpose = coalesce(purpose, $2), extra_fields_json = $3, fingerprint = $4 where id = $5", [
      parts.name,
      row.counterparty,
      extra,
      normalizeFingerprint(row.booking_date, row.amount_cents, parts.name),
      row.id,
    ]);
  }
}

async function countTransfers(db: Database): Promise<number> {
  const rows = await db.select<{ n: number }[]>(
    "select count(*) as n from transactions where is_deleted = 0 and is_transfer = 1 and (depot_kind is null or depot_kind in ('deposit', 'withdrawal'))",
  );
  return rows[0].n;
}

/**
 * Merkt sich die IBAN eigener Konten aus bestätigten Umbuchungen: Steht bei der Überweisung aufs
 * Tagesgeld mehrmals dieselbe IBAN, ist es die des Tagesgeldkontos.
 */
export async function learnIbans(db: Database): Promise<number> {
  const rows = await db.select<{ asset_id: number; extra_fields_json: string }[]>(
    `select p.asset_id, t.extra_fields_json from transactions t
     join transactions p on p.id = t.transfer_pair_id and p.is_deleted = 0
     join assets a on a.id = p.asset_id and a.is_deleted = 0 and coalesce(a.iban, '') = '' and coalesce(a.account_identifier, '') = ''
     where t.is_deleted = 0 and t.transfer_status = 'confirmed' and t.extra_fields_json like '%recipient_iban%'`,
  );
  const byAsset = new Map<number, Map<string, number>>();
  for (const row of rows) {
    const iban = extractCounterpartyIban(row);
    if (!iban || !isValidIban(iban)) continue;
    const counts = byAsset.get(row.asset_id) ?? new Map<string, number>();
    byAsset.set(row.asset_id, counts.set(iban, (counts.get(iban) ?? 0) + 1));
  }
  let learned = 0;
  for (const [assetId, counts] of byAsset) {
    const [[iban, count]] = counts;
    if (counts.size === 1 && count >= 2 && (await saveOwnIban(db, assetId, iban))) learned += 1;
  }
  return learned;
}

/** Nach dem Umschalten von „Verrechnungskonto“: Was ist auf diesem Konto gespart, was nur umgebucht? */
export async function reapplySettlement(assetId: number, db: Database): Promise<void> {
  const own = await loadOwnContext(new Lookups(db));
  const saving = isSavingAccount(own.accounts.get(assetId));
  const rows = await db.select<{ id: number }[]>("select id from transactions where asset_id = $1 and is_deleted = 0 and depot_kind is not null and transfer_pair_id is null", [assetId]);
  for (const tx of (await loadTransactions(rows.map((r) => r.id), db)).values()) if (tx.depot_kind) await applyDepotKind(tx, tx.depot_kind, own, db);
  const partners = await db.select<{ id: number; asset_id: number }[]>(
    "select p.id, p.asset_id from transactions t join transactions p on p.id = t.transfer_pair_id where t.asset_id = $1 and t.is_deleted = 0",
    [assetId],
  );
  for (const partner of partners) {
    const counts = saving && !isSavingAccount(own.accounts.get(partner.asset_id));
    await db.execute("update transactions set is_saving = $1 where id = $2", [counts ? 1 : 0, partner.id]);
  }
}

/**
 * Bewertet alle Transaktionen mit categorization_source IN ('none', 'rule') neu, dazu die mit bekanntem
 * Händler, aber ohne oder nur mit grober Kategorie: Dort weiß der Verwendungszweck oft mehr.
 * Wird nach jeder Regel-Änderung (Anlegen/Bearbeiten/Löschen/Umsortieren) aufgerufen.
 */
export async function reevaluateAllRuleBasedTransactions(): Promise<PipelineResult> {
  return runInTransaction(async (db) => {
    const rows = await db.select<{ id: number }[]>(
      `select id from transactions where is_deleted = 0 and (categorization_source in ('none', 'rule')
         or (categorization_source = 'merchant' and (category_id is null or category_id in (select id from categories where parent_id is null))))`,
    );
    return runPipelineForTransactions(rows.map((r) => r.id), db);
  });
}

/** Nach einer Änderung an einem Händler: seine Buchungen, alles, was seine Schreibweisen treffen, und alles ohne Zuordnung. */
export async function reapplyMerchant(merchantId: number): Promise<PipelineResult> {
  return runInTransaction(async (db) => {
    const aliases = await db.select<Pick<MerchantAlias, "match_type" | "match_field" | "match_value">[]>(
      "select match_type, match_field, match_value from merchant_aliases where merchant_id = $1",
      [merchantId],
    );
    const patterns = aliases.map(preparePattern);
    const rows = await db.select<{ id: number; counterparty: string; purpose: string | null; real_payee: string | null; merchant_id: number | null; categorization_source: string }[]>(
      "select id, counterparty, purpose, real_payee, merchant_id, categorization_source from transactions where is_deleted = 0 and categorization_source in ('none', 'merchant', 'similarity')",
    );
    const concerned = rows.filter((row) => row.categorization_source === "none" || row.merchant_id === merchantId || matchesAny(patterns, row));
    return runPipelineForTransactions(concerned.map((r) => r.id), db);
  });
}

async function loadTransactions(ids: number[], db: Database): Promise<Map<number, PipelineTx>> {
  const CHUNK = 500;
  const result = new Map<number, PipelineTx>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const rows = await db.select<PipelineTx[]>(
      `select ${PIPELINE_COLUMNS} from transactions where is_deleted = 0 and id in (${chunk.map((_, k) => `$${k + 1}`).join(", ")})`,
      chunk,
    );
    for (const row of rows) result.set(row.id, row);
  }
  return result;
}

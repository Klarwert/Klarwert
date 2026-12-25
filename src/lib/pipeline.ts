import { getDb, runInTransaction } from "@/db/client";
import { listRules, type RuleWithConditions } from "@/db/repositories/rules";
import type { AccountType, MerchantAlias } from "@/db/types";
import i18n from "@/i18n";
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
  extra_fields_json?: string | null;
}

const PIPELINE_COLUMNS =
  "id, asset_id, booking_date, counterparty, purpose, amount_cents, category_id, categorization_source, is_transfer, extra_fields_json";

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

  constructor(private readonly db: Database) {}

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

import { normalize, findMatchingRule, evaluateConditionGroups, type SuggestTx } from "./pipeline/suggest-category";
import {
  normalizeCounterparty,
  calculateSimilarity,
  couldBeSimilar,
  isPaymentProvider,
  patternScore,
  preparePattern,
  prepareTarget,
  realCounterparty,
  similarityScore,
  type PreparedPattern,
} from "./merchant-match";
import { logCategorization } from "@/db/repositories/merchants";
import { createOrUpdateNotification } from "@/db/repositories/notifications";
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
         case when m.is_builtin = 1 and m.is_modified = 0 then 1 else 0 end as is_default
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
  return lookups.once(`merchant|${iban}|${tx.counterparty}|${tx.purpose ?? ""}`, () => searchMerchant(tx, iban, lookups));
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
 * prüfen, erste treffende gewinnt (siehe klarwert-haendler-regel-konzept-v2.md). Eine Regel ohne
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

const SALARY = /\b(lohn|gehalt|lohn[- ]?(?:und )?gehalt\w*|gehaltszahlung|bezuege|dienstbezuege|besoldung|arbeitsentgelt|monatslohn|monatsgehalt|salary|payroll)\b/;

const isSalary = (tx: PipelineTx) => tx.amount_cents > 0 && SALARY.test(`${normalizeCounterparty(tx.purpose)} ${normalizeCounterparty(tx.counterparty)}`);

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

/** Hast du einen ähnlichen Empfänger schon selbst eingeordnet, gilt das auch hier. */
async function findSimilarityMatch(tx: PipelineTx, lookups: Lookups): Promise<SimilarityMatch | null> {
  const name = realCounterparty(tx);
  // „PayPal“ allein sagt nicht, was gekauft wurde.
  if (isPaymentProvider(name)) return null;
  const target = normalizeCounterparty(name);
  if (!target) return null;
  return lookups.once(`similar|${target}`, async () => {
    const known = await lookups.once("manual", async () => {
      const rows = await lookups.select<{ counterparty: string; purpose: string | null; category_id: number }[]>(
        `select counterparty, purpose, category_id from transactions
         where is_deleted = 0 and categorization_source = 'manual' and category_id is not null`,
      );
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

async function findMatchingContract(tx: PipelineTx, lookups: Lookups): Promise<{ id: number; category_id: number | null } | null> {
  const contracts = await lookups.select<
    { id: number; name: string; current_amount_cents: number; category_id: number | null }[]
  >(
    "select id, name, current_amount_cents, category_id from contracts where is_deleted = 0 and current_amount_cents != 0 and status in ('confirmed', 'price_changed')",
  );
  for (const c of contracts) {
    const nameNormalized = normalize(c.name);
    const counterpartyNormalized = normalize(tx.counterparty);
    const namesMatch =
      counterpartyNormalized.includes(nameNormalized) || nameNormalized.includes(counterpartyNormalized);
    const amountMatches = Math.abs(tx.amount_cents - c.current_amount_cents) <= Math.abs(c.current_amount_cents) * 0.05;
    if (namesMatch && amountMatches) return { id: c.id, category_id: c.category_id };
  }
  return null;
}

interface OwnContext {
  accounts: Map<number, OwnAccount>;
  names: string[];
}

function loadOwnContext(lookups: Lookups): Promise<OwnContext> {
  return lookups.once("own", async () => {
    const accounts = await lookups.select<(Omit<OwnAccount, "identifier"> & { iban: string | null; account_identifier: string | null })[]>(
      "select id, name, account_type, default_sparzweck_id, iban, account_identifier from assets where is_deleted = 0 and kind = 'account'",
    );
    const names = await lookups.select<{ name: string }[]>(
      "select name from persons where is_active = 1 union select pa.alias from person_aliases pa join persons p on p.id = pa.person_id where p.is_active = 1",
    );
    return {
      accounts: new Map(accounts.map(({ iban, account_identifier, ...a }) => [a.id, { ...a, identifier: cleanIban(account_identifier ?? iban) }])),
      names: names.map((n) => n.name),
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
  if (!side) return null;
  const dismissed = await lookups.select<{ asset_id_a: number; asset_id_b: number; amount_cents: number }[]>(
    "select asset_id_a, asset_id_b, amount_cents from dismissed_transfer_patterns",
  );
  // Auch schon einseitig erkannte Umbuchungen: Ihre Gegenbuchung kommt oft erst mit dem nächsten Import.
  const candidates = await db.select<PipelineTx[]>(
    `select ${PIPELINE_COLUMNS} from transactions
     where is_deleted = 0 and asset_id != $1 and transfer_pair_id is null and amount_cents = $2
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

function extractCounterpartyIban(tx: PipelineTx): string | null {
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

/**
 * Stufe 3 (niedrigste Konfidenz, nur Hinweis): normalisierter Empfängername gegen person_aliases
 * UND den eigentlichen Personennamen selbst (persons.name) – eine Person ist damit sofort nutzbar,
 * auch bevor eine zusätzliche Namensvariante hinterlegt wurde. Case-insensitiv über
 * normalizeCounterparty (lowercased). Erzeugt bewusst KEINE automatische Transfer-Markierung
 * (Namensgleichheit allein ist zu unsicher), sondern nur eine Benachrichtigung mit dem Hinweis,
 * die IBAN zu ergänzen.
 */
async function findTransferPartnerByName(
  tx: PipelineTx,
  lookups: Lookups,
): Promise<{ personId: number; personName: string } | null> {
  const normCounterparty = normalizeCounterparty(tx.counterparty);
  if (!normCounterparty) return null;
  const persons = await lookups.select<{ id: number; name: string }[]>("select id, name from persons where is_active = 1");
  const aliases = await lookups.select<{ person_id: number; alias: string; person_name: string }[]>(
    `select pa.person_id, pa.alias, p.name as person_name
     from person_aliases pa join persons p on p.id = pa.person_id`,
  );
  const candidates = [
    ...persons.map((p) => ({ person_id: p.id, alias: p.name, person_name: p.name })),
    ...aliases,
  ];
  for (const a of candidates) {
    const normAlias = normalizeCounterparty(a.alias);
    if (!normAlias) continue;
    if (normCounterparty === normAlias || normCounterparty.includes(normAlias) || normAlias.includes(normCounterparty)) {
      return { personId: a.person_id, personName: a.person_name };
    }
  }
  return null;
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
  const destination = await db.select<{ account_type: string | null; default_sparzweck_id: number | null }[]>(
    "select account_type, default_sparzweck_id from assets where id = $1",
    [destinationAssetId],
  );
  const dest = destination[0];
  if (dest && isSavingAccount(dest.account_type as AccountType | null)) {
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

  const [assetA, assetB] = await db.select<{ id: number; account_type: string | null; default_sparzweck_id: number | null }[]>(
    "select id, account_type, default_sparzweck_id from assets where id in ($1, $2)",
    [txA.asset_id, txB.asset_id],
  );
  const isSavingType = (accountType: string | null) => isSavingAccount(accountType as AccountType | null);
  const assetByAssetId = (assetId: number) => (assetA?.id === assetId ? assetA : assetB?.id === assetId ? assetB : undefined);
  const assetTxA = assetByAssetId(txA.asset_id);
  const assetTxB = assetByAssetId(txB.asset_id);

  // Wichtig: die Sparen-Markierung (is_saving/sparzweck_id) läuft immer auf der NICHT-Spar-Seite des
  // Paares (typischerweise das Girokonto) – ihr Vorzeichen encodiert bereits korrekt Zu- (negativ,
  // Geld verlässt das Girokonto) vs. Abgang (positiv, Geld kommt vom Sparkonto zurück). Die Spar-Seite
  // selbst bekommt keine Sparzweck-Zuordnung (sonst würde getCumulativeSaving beide Seiten zählen).
  let savingLeg: PipelineTx | null = null;
  let savingAsset: { default_sparzweck_id: number | null } | undefined;
  if (isSavingType(assetTxA?.account_type ?? null) && !isSavingType(assetTxB?.account_type ?? null)) {
    savingLeg = txB;
    savingAsset = assetTxA;
  } else if (isSavingType(assetTxB?.account_type ?? null) && !isSavingType(assetTxA?.account_type ?? null)) {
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
    [known.length > 0 ? "confirmed" : "suggested", categoryId, isSavingAccount(account?.account_type) ? 1 : 0, account?.default_sparzweck_id ?? null, tx.id],
  );
}

async function isDismissedName(counterparty: string, lookups: Lookups): Promise<boolean> {
  const rows = await lookups.select<{ name: string }[]>("select name from dismissed_transfer_names");
  const key = normalizeCounterparty(counterparty);
  return rows.some((r) => r.name === key);
}

/** Auf einem Sparkonto wechselt das Geld nur die Form, gespart war es schon beim Eingang. */
async function applyInvestment(tx: PipelineTx, kind: InvestmentKind, account: OwnAccount | undefined, db: Database): Promise<void> {
  const internal = isSavingAccount(account?.account_type);
  await db.execute(
    `update transactions set category_id = coalesce(category_id, (select id from categories where template_key = $1)),
       is_saving = $2, is_transfer = $3, transfer_status = $4 where id = $5`,
    [`sparen_anlegen.${kind}`, internal ? 0 : 1, internal ? 1 : 0, internal ? "confirmed" : null, tx.id],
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
 * Geldanlage > Händler-DB > Ähnlichkeit > unkategorisiert.
 * Läuft nach jedem Import sowie bei manueller Transaktionsanlage. Überschreibt nie manuelle Zuweisungen.
 *
 * Die frühere separate "Regel-Vorlagen"-Stufe (Text-Suchbegriff -> Kategorie) ist entfallen und in
 * die Händler-Erkennung aufgegangen – jede Vorlage ist jetzt ein Händler mit einer verknüpften
 * `rules`-Zeile (siehe klarwert-haendler-regel-konzept-v2.md, migrateRuleTemplatesToMerchants()).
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
    const logTransfer = (confidence: number) => logCategorization({ transaction_id: id, matched_by: "transfer", confidence }, db);
    const linkPair = async (partner: PipelineTx, judgement: TransferJudgement) => {
      await applyTransferPair(tx, partner, judgement === "sure", kontentransferCategoryId, db);
      // Die Gegenbuchung kommt oft im selben Lauf noch dran und muss den neuen Stand kennen.
      const counterpart = pending.get(partner.id);
      if (counterpart) {
        counterpart.is_transfer = 1;
        counterpart.category_id ??= kontentransferCategoryId;
      }
      await logTransfer({ sure: 1, likely: 0.9, weak: 0.7, no: 0 }[judgement]);
      transfersFound += 1;
    };

    // 1. Sichere Umbuchung. Sie geht vor dem Vertrag: Ein Dauerauftrag aufs eigene Tagesgeld ist keiner.
    const pair = tx.is_transfer ? null : await findTransferPartner(tx, db, lookups);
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

    // 2. Vertrag
    const contractMatch = await findMatchingContract(tx, lookups);
    if (contractMatch) {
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
      if (isOwnName(tx.counterparty, own.names) && !(await isDismissedName(tx.counterparty, lookups))) {
        await applyOwnNameTransfer(tx, own.accounts.get(tx.asset_id), kontentransferCategoryId, db);
        await logTransfer(0.8);
        transfersFound += 1;
        continue;
      }
      const nameHint = await findTransferPartnerByName(tx, lookups);
      if (nameHint) {
        // Ein Hinweis je Person, sonst stünde jeder Dauerauftrag einzeln in den Meldungen.
        await createOrUpdateNotification({
          type: "own_account_suggestion",
          ref_table: "transfer_name_hint",
          ref_id: nameHint.personId,
          message: i18n.t("benachrichtigungen:messages.nameHint", { name: nameHint.personName }),
          priority: "info",
        });
      }
    }

    // 5. Wertpapiere, Bausparen, Vorsorge
    const investment = detectInvestment(tx);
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

    // 6. Händler-DB (Ebene A) – inkl. der zum Händler verknüpften Regeln (siehe resolveMerchantCategory)
    const isDefault = merchantMatch !== null && (await isUntouchedMerchant(merchantMatch.best, lookups));
    if (merchantMatch && !(isDefault && (isOwnChoice || tx.amount_cents >= LARGE_INCOME_CENTS))) {
      const { best, alternatives } = merchantMatch;
      const resolved = await resolveMerchantCategory(best.merchant_id, tx, lookups, best.category_id);
      await db.execute(
        `update transactions set
           merchant_id = $1,
           category_id = coalesce($2, category_id),
           categorization_source = 'merchant',
           categorization_confidence = $3,
           applied_rule_id = coalesce($4, applied_rule_id)
         where id = $5`,
        [best.merchant_id, resolved.categoryId, best.confidence, resolved.ruleId, id],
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
      if (best.category_id !== null) categorized += 1;
      continue;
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
  }

  await markSavingByCategory(transactionIds, db);
  return { categorized, transfersFound };
}

/** Wertet ältere Buchungen neu aus, wenn die Erkennung besser geworden ist oder ein Konto eine IBAN bekommen hat. */
export async function rescanTransfersAndSavings(): Promise<PipelineResult> {
  return runInTransaction(async (db) => {
    const rows = await db.select<{ id: number }[]>(
      `select id from transactions
       where is_deleted = 0 and is_transfer = 0 and is_saving = 0 and categorization_source != 'manual'
       order by booking_date, id`,
    );
    const lookups = new Lookups(db);
    const own = await loadOwnContext(lookups);
    const ids: number[] = [];
    for (const tx of (await loadTransactions(rows.map((r) => r.id), db)).values()) {
      const iban = extractCounterpartyIban(tx);
      const knownIban = iban !== null && [...own.accounts.values()].some((a) => a.identifier === iban && a.id !== tx.asset_id);
      if (knownIban || isOwnName(tx.counterparty, own.names) || detectInvestment(tx)) ids.push(tx.id);
      else if ((await findTransferPartner(tx, db, lookups).then((p) => p && p.judgement !== "weak")) ?? false) ids.push(tx.id);
    }
    const result = await runPipelineForTransactions(ids, db);
    await markSavingByCategory(rows.map((r) => r.id), db);
    return result;
  });
}

/**
 * Bewertet alle Transaktionen mit categorization_source IN ('none', 'rule') neu.
 * Wird nach jeder Regel-Änderung (Anlegen/Bearbeiten/Löschen/Umsortieren) aufgerufen.
 */
export async function reevaluateAllRuleBasedTransactions(): Promise<PipelineResult> {
  return runInTransaction(async (db) => {
    const rows = await db.select<{ id: number }[]>(
      "select id from transactions where is_deleted = 0 and categorization_source in ('none', 'rule')",
    );
    return runPipelineForTransactions(rows.map((r) => r.id), db);
  });
}

/** Nach einer Änderung an einem Händler: seine Buchungen und alles, was bisher niemand zuordnen konnte. */
export async function reapplyMerchant(merchantId: number): Promise<PipelineResult> {
  return runInTransaction(async (db) => {
    const rows = await db.select<{ id: number }[]>(
      "select id from transactions where is_deleted = 0 and (categorization_source = 'none' or (categorization_source = 'merchant' and merchant_id = $1))",
      [merchantId],
    );
    return runPipelineForTransactions(rows.map((r) => r.id), db);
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

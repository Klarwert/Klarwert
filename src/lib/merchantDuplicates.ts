import type Database from "@tauri-apps/plugin-sql";
import { getDb, runInTransaction } from "@/db/client";
import { aliasKey, getMerchantUsage } from "@/db/repositories/merchants";
import { logOperation } from "@/db/repositories/operations";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { MERCHANT_LIST_VERSION, OWN_ALIAS_PRIORITY, defaultMerchants } from "@/db/seedMerchants";
import type { Merchant, MerchantAlias } from "@/db/types";
import { isPaymentProvider, normalizeCounterparty, patternScore, preparePattern, prepareTarget, suggestMerchantName, toWords, type PreparedPattern } from "@/lib/merchant-match";
import { reapplyMerchant } from "@/lib/pipeline";

/** Doppelte Händler finden und zusammenführen. Der mitgelieferte behält Namen und Kategorie und bekommt alles andere dazu. */

export interface MerchantDuplicate {
  source: Merchant;
  /** null: Der eigene steht an der Stelle des mitgelieferten und wird selbst zu ihm. */
  target: Merchant | null;
  name: string;
  categoryId: number | null;
  /** So viele Buchungen bekommen den anderen Händler. */
  bookings: number;
  /** Die Kategorie dieser Buchungen ändert sich. */
  changesCategory: boolean;
}

interface Candidate {
  merchant: Merchant;
  pattern: PreparedPattern;
}

const KEPT_KEY = "merchant_duplicates_kept";
const pairKey = (d: MerchantDuplicate) => `${d.source.canonical_name}|${d.target?.canonical_name ?? ""}`;
const loadKept = async () => new Set(((await getSetting(KEPT_KEY)) || "").split("\n").filter(Boolean));

/** Der mitgelieferte Händler, der in diesem Namen steckt: „REWE Markt Süd“ gehört zu REWE. */
function findBuiltin(name: string, candidates: Candidate[]): Merchant | null {
  const target = prepareTarget({ counterparty: name });
  const [best] = candidates
    // Nur ganze Wörter. Fängt der bekannte Name bloß so an, ist „Aldi“ noch lange nicht ALDI TALK.
    .filter(({ pattern }) => patternScore(pattern, target, false) >= 0.9)
    .sort((a, b) => b.pattern.words.length - a.pattern.words.length);
  return best?.merchant ?? null;
}

/** Wer den Namen eines Händlers neu eintippt, meint meist den, den es schon gibt. */
export async function findBuiltinByName(name: string): Promise<Merchant | null> {
  const db = await getDb();
  return findBuiltin(name, await loadCandidates(db));
}

async function loadCandidates(db: Pick<Database, "select">): Promise<Candidate[]> {
  const merchants = await db.select<Merchant[]>("select * from merchants where is_active = 1 and is_builtin = 1 and id not in (select merchant_id from merchant_suppressions)");
  // Hinter einem Bezahldienst steckt jeder Laden, das macht noch keine Dublette.
  const byId = new Map(merchants.filter((m) => !isPaymentProvider(m.display_name)).map((m) => [m.id, m]));
  const aliases = await db.select<MerchantAlias[]>("select * from merchant_aliases where match_type in ('name_exact', 'name_fuzzy') and match_field = 'counterparty'");
  return aliases.flatMap((alias) => {
    const merchant = byId.get(alias.merchant_id);
    return merchant ? [{ merchant, pattern: preparePattern(alias) }] : [];
  });
}

export async function findMerchantDuplicates(): Promise<MerchantDuplicate[]> {
  const db = await getDb();
  const own = await db.select<Merchant[]>("select * from merchants where is_active = 1 and is_builtin = 0 order by id");
  if (own.length === 0) return [];
  const [candidates, usage, kept] = [await loadCandidates(db), await getMerchantUsage(), await loadKept()];
  const defaults = new Map(defaultMerchants().map((m) => [m.canonical, m]));
  const categories = new Map((await db.select<{ id: number; template_key: string }[]>("select id, template_key from categories where template_key is not null and is_deleted = 0")).map((c) => [c.template_key, c.id]));
  const spellings = new Map<number, MerchantAlias[]>();
  for (const alias of await db.select<MerchantAlias[]>("select * from merchant_aliases")) spellings.set(alias.merchant_id, [...(spellings.get(alias.merchant_id) ?? []), alias]);

  const describe = (source: Merchant, target: Merchant | null, name: string, categoryId: number | null): MerchantDuplicate => {
    const winning = categoryId ?? source.default_category_id;
    return { source, target, name, categoryId: winning, bookings: usage.get(source.id) ?? 0, changesCategory: winning !== source.default_category_id };
  };

  const found: MerchantDuplicate[] = [];
  const byName = new Map<string, Merchant[]>();
  for (const merchant of own) {
    const builtin = defaults.get(merchant.canonical_name);
    if (builtin && builtin.aliases.every((alias) => alias.type !== "regex")) {
      found.push(describe(merchant, null, builtin.display, (builtin.categoryKey && categories.get(builtin.categoryKey)) || null));
      continue;
    }
    const aliases = spellings.get(merchant.id) ?? [];
    // Wer im Verwendungszweck oder mit einem Muster sucht, will bewusst einen eigenen Händler („Amazon“ mit „Prime“).
    if (aliases.some((a) => a.match_field !== "counterparty" || a.match_type === "regex")) continue;
    const inName = findBuiltin(merchant.display_name, candidates);
    const inSpellings = aliases.filter((a) => a.match_type === "name_exact" || a.match_type === "name_fuzzy").map((a) => findBuiltin(a.match_value, candidates));
    const targets = new Map([inName, ...inSpellings].flatMap((m) => (m ? [[m.id, m] as const] : [])));
    const [target] = targets.values();
    // „Supermärkte“ mit REWE, Edeka und Lidl darin ist eine eigene Sammlung.
    if (targets.size === 1 && (inName || inSpellings.every(Boolean))) {
      found.push(describe(merchant, target, target.display_name, target.default_category_id));
      continue;
    }
    if (targets.size > 0) continue;
    const key = toWords(normalizeCounterparty(suggestMerchantName({ counterparty: merchant.display_name })));
    if (key) byName.set(key, [...(byName.get(key) ?? []), merchant]);
  }
  for (const same of byName.values()) {
    const [target, ...others] = same.sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0));
    for (const other of others) found.push(describe(other, target, target.display_name, target.default_category_id));
  }
  return found.filter((d) => !kept.has(pairKey(d))).sort((a, b) => b.bookings - a.bookings);
}

/** „Das sind zwei verschiedene“: Danach fragt Thesarium nicht noch einmal. */
export async function keepBoth(duplicate: MerchantDuplicate): Promise<void> {
  await setSetting(KEPT_KEY, [...(await loadKept()).add(pairKey(duplicate))].join("\n"));
}

/** Löst alle gefundenen Dubletten auf. Liefert, wie viele es waren. */
export async function mergeDuplicates(duplicates: MerchantDuplicate[]): Promise<number> {
  const changed = new Set<number>();
  for (const { source, target } of duplicates) {
    if (target) await mergeMerchants(source.id, target.id);
    else await becomeBuiltin(source);
    changed.add(target?.id ?? source.id);
  }
  for (const id of changed) await reapplyMerchant(id);
  return duplicates.length;
}

/** Mitgeliefert schlägt eigen. Sonst bleibt der zweite. */
export function mergeDirection(a: Merchant, b: Merchant): { source: Merchant; target: Merchant } {
  return a.is_builtin === 1 && b.is_builtin === 0 ? { source: b, target: a } : { source: a, target: b };
}

/** Führt zwei Händler von Hand zusammen und ordnet die Buchungen neu ein. */
export async function mergeByHand(sourceId: number, targetId: number): Promise<void> {
  await mergeMerchants(sourceId, targetId);
  await reapplyMerchant(targetId);
}

async function mergeMerchants(sourceId: number, targetId: number): Promise<void> {
  if (sourceId === targetId) return;
  await runInTransaction(async (db) => {
    const load = async (id: number) => (await db.select<Merchant[]>("select * from merchants where id = $1", [id]))[0];
    const [source, target] = [await load(sourceId), await load(targetId)];
    if (!source || !target) return;

    const aliasesOf = (id: number) => db.select<MerchantAlias[]>("select * from merchant_aliases where merchant_id = $1", [id]);
    const known = new Set((await aliasesOf(targetId)).map(aliasKey));
    for (const alias of await aliasesOf(sourceId)) {
      if (known.has(aliasKey(alias))) continue;
      known.add(aliasKey(alias));
      const { lastInsertId } = await db.execute("insert into merchant_aliases (merchant_id, match_type, match_field, match_value, priority) values ($1, $2, $3, $4, $5)", [
        targetId, alias.match_type, alias.match_field, alias.match_value, OWN_ALIAS_PRIORITY,
      ]);
      await logOperation(db, "insert", "merchant_aliases", Number(lastInsertId), { merchant_id: targetId, match_type: alias.match_type, match_field: alias.match_field, match_value: alias.match_value, priority: OWN_ALIAS_PRIORITY }, null);
    }

    // Eine Ausnahme ohne Bedingung gilt immer. Sie würde die Kategorie des anderen verdrängen.
    await db.execute("update rules set is_deleted = 1 where merchant_id = $1 and id not in (select rule_id from rule_condition_groups)", [sourceId]);
    await db.execute("update rules set merchant_id = $1 where merchant_id = $2 and is_deleted = 0", [targetId, sourceId]);
    await db.execute("update transactions set merchant_id = $1 where merchant_id = $2", [targetId, sourceId]);
    await db.execute("update categorization_log set merchant_id = $1 where merchant_id = $2", [targetId, sourceId]);

    const takesCategory = target.default_category_id === null && source.default_category_id !== null;
    if (takesCategory || target.is_active === 0) {
      const update = { default_category_id: target.default_category_id ?? source.default_category_id, is_active: 1, is_modified: takesCategory && target.is_builtin === 1 ? 1 : target.is_modified };
      await db.execute("update merchants set default_category_id = $1, is_active = $2, is_modified = $3 where id = $4", [update.default_category_id, update.is_active, update.is_modified, targetId]);
      await logOperation(db, "update", "merchants", targetId, update, target);
    }

    if (source.is_builtin === 1) {
      // Als angepasst vermerkt, damit ihn kein Update wieder einschaltet.
      await db.execute("update merchants set is_active = 0, is_modified = 1 where id = $1", [sourceId]);
      await logOperation(db, "update", "merchants", sourceId, { is_active: 0, is_modified: 1 }, source);
    } else {
      await db.execute("delete from merchant_aliases where merchant_id = $1", [sourceId]);
      await db.execute("delete from merchants where id = $1", [sourceId]);
      await logOperation(db, "delete", "merchants", sourceId, {}, source);
    }
  });
}

/** Der eigene Händler heißt genau wie ein mitgelieferter. Er übernimmt dessen Namen, Kategorie und Schreibweisen und behält seine. */
async function becomeBuiltin(own: Merchant): Promise<void> {
  const builtin = defaultMerchants().find((m) => m.canonical === own.canonical_name);
  if (!builtin) return;
  await runInTransaction(async (db) => {
    const [category] = await db.select<{ id: number }[]>("select id from categories where template_key = $1 and is_deleted = 0", [builtin.categoryKey ?? ""]);
    const update = { display_name: builtin.display, default_category_id: category?.id ?? own.default_category_id };
    // Ohne eigene Kategorie des mitgelieferten gilt die des Nutzers. Dann ist er angepasst.
    await db.execute("update merchants set display_name = $1, default_category_id = $2, is_builtin = 1, is_modified = $3, source = 'system', source_version = $4 where id = $5", [
      update.display_name, update.default_category_id, category || own.default_category_id === null ? 0 : 1, MERCHANT_LIST_VERSION, own.id,
    ]);
    await logOperation(db, "update", "merchants", own.id, update, own);
    await db.execute("update rules set is_deleted = 1 where merchant_id = $1 and id not in (select rule_id from rule_condition_groups)", [own.id]);
    for (const alias of builtin.aliases) {
      await db.execute("delete from merchant_aliases where merchant_id = $1 and match_type = $2 and match_field = 'counterparty' and match_value = $3", [own.id, alias.type, alias.value.toLowerCase()]);
      await db.execute("insert into merchant_aliases (merchant_id, match_type, match_field, match_value, priority) values ($1, $2, 'counterparty', $3, $4)", [own.id, alias.type, alias.value.toLowerCase(), alias.priority]);
    }
  });
}

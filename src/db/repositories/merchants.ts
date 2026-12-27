import { z } from "zod";
import { getDb, runInTransaction } from "@/db/client";
import type { Merchant, MerchantAlias, MerchantSuppression, CategorizationLog, CategorizationAlternative } from "@/db/types";
import { MERCHANT_LIST_VERSION, OWN_ALIAS_PRIORITY, defaultMerchants } from "@/db/seedMerchants";
import { logOperation } from "./operations";
import { parseSqliteError } from "@/lib/errors";
import { calculateSimilarity, isPaymentProvider, matchesAny, normalizeCounterparty, preparePattern, shownPayee, suggestMerchantName } from "@/lib/merchant-match";

export async function listMerchants(): Promise<Merchant[]> {
  const db = await getDb();
  return db.select<Merchant[]>(
    "select * from merchants where is_active = 1 order by display_name asc",
  );
}

/** Für die Verwaltungs-Ansicht: auch inaktive Händler, damit sie wieder aktiviert werden können. */
export async function listAllMerchants(): Promise<Merchant[]> {
  const db = await getDb();
  return db.select<Merchant[]>("select * from merchants order by display_name asc");
}

export async function getMerchant(id: number): Promise<Merchant | null> {
  const db = await getDb();
  const rows = await db.select<Merchant[]>(
    "select * from merchants where id = $1",
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Erzeugt aus einem freien Anzeigenamen einen für das Community-Rules-Schema gültigen Slug
 * (`^[a-z0-9_]{2,64}$`) - ohne das wäre ein lokal neu angelegter Händler (z.B. "Bio Company XY")
 * nie über ShareSuggestionsDialog teilbar, da sein canonical_name Leer-/Sonderzeichen enthielte.
 */
function slugifyCanonicalName(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug.slice(0, 64) || "haendler";
}

export async function createMerchant(input: {
  canonical_name: string;
  display_name: string;
  default_category_id?: number | null;
  source_version?: string | null;
  is_builtin?: number;
}): Promise<number> {
  const db = await getDb();
  try {
    const res = await db.execute(
      `insert into merchants (canonical_name, display_name, default_category_id, source_version, is_builtin, is_active, source)
       values ($1, $2, $3, $4, $5, 1, $6)`,
      [
        slugifyCanonicalName(input.canonical_name),
        input.display_name.trim(),
        input.default_category_id ?? null,
        input.source_version ?? null,
        input.is_builtin ?? 0,
        input.is_builtin ? "system" : "user",
      ],
    );
    const id = res.lastInsertId as number;
    await logOperation(db, "insert", "merchants", id, { ...input, is_active: 1 }, null);
    return id;
  } catch (e) {
    throw parseSqliteError(e, "Fehler beim Erstellen des Händlers.");
  }
}

export async function updateMerchant(
  id: number,
  updates: Partial<Pick<Merchant, "display_name" | "default_category_id" | "is_active" | "is_modified">>,
): Promise<void> {
  const db = await getDb();
  const sets: string[] = [];
  const args: any[] = [];
  let i = 1;
  for (const [key, val] of Object.entries(updates)) {
    sets.push(`${key} = $${i}`);
    args.push(val);
    i += 1;
  }
  if (sets.length === 0) return;
  const oldRows = await db.select<Merchant[]>("select * from merchants where id = $1", [id]);
  args.push(id);
  await db.execute(`update merchants set ${sets.join(", ")} where id = $${i}`, args);
  if (oldRows[0]) await logOperation(db, "update", "merchants", id, updates, oldRows[0]);
}

/**
 * Bearbeitet einen Händler unabhängig von seiner Herkunft (kuratiert oder eigen) – kuratierte
 * Händler waren bisher gesperrt, jetzt erzeugt eine Bearbeitung eine lokale Überschreibung
 * (`is_modified = 1`), das Original bleibt für künftige "Regel-Update prüfen"-Diffs erhalten
 * (siehe thesarium-haendler-regel-konzept-v2.md, Abschnitt 3).
 */
export async function updateMerchantContent(
  id: number,
  updates: { display_name: string; default_category_id: number | null },
): Promise<void> {
  const merchant = await getMerchant(id);
  await updateMerchant(id, {
    ...updates,
    is_modified: merchant?.is_builtin === 1 ? 1 : merchant?.is_modified,
  });
}

/** Vorschläge ähnlicher, bereits vorkommender Empfänger-Rohtexte für die Alias-Auswahl bei Neuanlage. */
export async function suggestCounterpartiesFor(displayName: string, limit = 8): Promise<string[]> {
  const db = await getDb();
  const rows = await db.select<{ counterparty: string }[]>(
    "select distinct counterparty from transactions where is_deleted = 0",
  );
  const target = normalizeCounterparty(displayName);
  if (!target) return [];
  // Derselbe Ort am Ende macht zwei Namen ähnlich, gemeint ist aber das erste Wort.
  const [firstWord] = target.split(" ");
  return rows
    .map((r) => ({ raw: r.counterparty, score: calculateSimilarity(target, r.counterparty) }))
    .filter((r) => r.score >= 0.75 || (r.score >= 0.5 && firstWord.length > 2 && normalizeCounterparty(r.raw).includes(firstWord)))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.raw);
}

export async function deleteMerchant(id: number): Promise<void> {
  const db = await getDb();
  // Safe soft delete / suppression for builtin merchants, hard delete for non-builtin
  const m = await getMerchant(id);
  if (!m) return;
  
  if (m.is_builtin === 1) {
    // Als angepasst vermerkt, damit ihn kein Update wieder einschaltet.
    await db.execute("update merchants set is_active = 0, is_modified = 1 where id = $1", [id]);
    await logOperation(db, "update", "merchants", id, { is_active: 0, is_modified: 1 }, m);
  } else {
    await db.execute("delete from merchants where id = $1 and is_builtin = 0", [id]);
    await logOperation(db, "delete", "merchants", id, {}, m);
  }
}

export async function listMerchantAliases(merchantId?: number): Promise<MerchantAlias[]> {
  const db = await getDb();
  if (merchantId !== undefined) {
    return db.select<MerchantAlias[]>(
      "select * from merchant_aliases where merchant_id = $1 order by priority asc",
      [merchantId],
    );
  }
  return db.select<MerchantAlias[]>(
    "select * from merchant_aliases order by priority asc",
  );
}

export type AliasDraft = Pick<MerchantAlias, "match_type" | "match_field" | "match_value">;

/** Zwei Schreibweisen mit demselben Schlüssel treffen dasselbe. */
export const aliasKey = (a: AliasDraft): string => `${a.match_type}|${a.match_field}|${storedValue(a.match_type, a.match_value)}`;

/** Bei Suchmustern ist Groß- und Kleinschreibung Teil der Bedeutung (\\S ist nicht \\s). */
const storedValue = (type: MerchantAlias["match_type"], value: string) => (type === "regex" ? value.trim() : value.trim().toLowerCase());

export async function addMerchantAlias(input: {
  merchant_id: number;
  match_type: MerchantAlias["match_type"];
  match_field?: MerchantAlias["match_field"];
  match_value: string;
  priority?: number;
}): Promise<number> {
  const db = await getDb();
  const res = await db.execute(
    `insert into merchant_aliases (merchant_id, match_type, match_field, match_value, priority)
     values ($1, $2, $3, $4, $5)`,
    [
      input.merchant_id,
      input.match_type,
      input.match_field ?? "counterparty",
      storedValue(input.match_type, input.match_value),
      input.priority ?? OWN_ALIAS_PRIORITY,
    ],
  );
  const id = res.lastInsertId as number;
  await logOperation(db, "insert", "merchant_aliases", id, { 
    ...input,
    match_field: input.match_field ?? "counterparty",
    match_value: storedValue(input.match_type, input.match_value),
    priority: input.priority ?? OWN_ALIAS_PRIORITY,
  }, null);
  return id;
}

export async function removeMerchantAlias(aliasId: number): Promise<void> {
  const db = await getDb();
  const oldRows = await db.select<MerchantAlias[]>("select * from merchant_aliases where id = $1", [aliasId]);
  if (!oldRows[0]) return;
  await db.execute("delete from merchant_aliases where id = $1", [aliasId]);
  await logOperation(db, "delete", "merchant_aliases", aliasId, {}, oldRows[0]);
}

export async function listMerchantSuppressions(): Promise<MerchantSuppression[]> {
  const db = await getDb();
  return db.select<MerchantSuppression[]>("select * from merchant_suppressions");
}

export async function suppressMerchant(merchantId: number): Promise<void> {
  const db = await getDb();
  const res = await db.execute(
    "insert or ignore into merchant_suppressions (merchant_id) values ($1)",
    [merchantId],
  );
  if (res.rowsAffected > 0) {
    const id = res.lastInsertId as number;
    await logOperation(db, "insert", "merchant_suppressions", id, { merchant_id: merchantId }, null);
  }
}

export async function unsuppressMerchant(merchantId: number): Promise<void> {
  const db = await getDb();
  const oldRows = await db.select<MerchantSuppression[]>("select * from merchant_suppressions where merchant_id = $1", [merchantId]);
  if (!oldRows[0]) return;
  await db.execute("delete from merchant_suppressions where merchant_id = $1", [merchantId]);
  await logOperation(db, "delete", "merchant_suppressions", oldRows[0].id, {}, oldRows[0]);
}

export async function logCategorization(entry: {
  transaction_id: number;
  matched_by: CategorizationLog["matched_by"];
  rule_id?: number | null;
  merchant_id?: number | null;
  confidence: number;
  alternatives?: CategorizationAlternative[];
}, dbOrNull?: any): Promise<void> {
  const db = dbOrNull ?? (await getDb());
  await db.execute(
    `insert into categorization_log (transaction_id, matched_by, rule_id, merchant_id, confidence, alternatives_json)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      entry.transaction_id,
      entry.matched_by,
      entry.rule_id ?? null,
      entry.merchant_id ?? null,
      entry.confidence,
      entry.alternatives && entry.alternatives.length > 0 ? JSON.stringify(entry.alternatives) : null,
    ],
  );
}

export async function getCategorizationLogForTransaction(
  transactionId: number,
): Promise<CategorizationLog | null> {
  const db = await getDb();
  const rows = await db.select<CategorizationLog[]>(
    "select * from categorization_log where transaction_id = $1 order by id desc limit 1",
    [transactionId],
  );
  return rows[0] ?? null;
}

/**
 * Aktuell unterstützte Formversion von `dist/haendler.json` im Community-Rules-Repo
 * (https://github.com/Thesarium/Thesarium-Community-Rules). Bei einer inkompatiblen künftigen Änderung
 * dieser Form wird der Wert dort erhöht - `parseMerchantDataRelease()` lehnt dann eine unbekannte
 * Version kontrolliert ab, statt eine möglicherweise anders strukturierte Datei blind zu verarbeiten.
 */
export const MERCHANT_RELEASE_SCHEMA_VERSION = 1;

/**
 * Lässt nur reguläre Ausdrücke zu, die sicher schnell sind. JavaScript kann einen laufenden Ausdruck
 * nicht abbrechen, ein bösartiger würde die App also einfrieren. Darum gilt für Community-Daten:
 * keine Wiederholung ganzer Gruppen (`(a|a)*`, `((a)+)+`), keine Rückverweise und höchstens zwei
 * offene Wiederholungen (`+`, `*`, `{n,}`).
 */
export function isRegexPatternSafe(pattern: string): boolean {
  if (pattern.length > 200) return false;
  try {
    new RegExp(pattern, "i");
  } catch {
    return false;
  }
  // Maskierte Zeichen und Zeichenklassen durch ein Zeichen ersetzen, übrig bleibt der Aufbau.
  if (/\\[1-9k]/.test(pattern)) return false;
  const structure = pattern.replace(/\\./g, "x").replace(/\[[^\]]*\]/g, "x");
  if (/\)(?:[*+]|\{)/.test(structure)) return false;
  if ((structure.match(/[*+]|\{\d+,\}/g) ?? []).length > 2) return false;
  const limits = [...structure.matchAll(/\{(\d+)(?:,(\d+))?\}/g)].map((m) => Number(m[2] ?? m[1]));
  return limits.length <= 4 && limits.every((n) => n <= 50);
}

// Nur die drei rein namensbasierten Alias-Typen sind aus einer Community-Quelle zulässig.
// 'iban'/'account_identifier' identifizieren ein konkretes Bankkonto - das hat in einer öffentlich
// geteilten, für alle Nutzer identischen Datei nichts zu suchen (im Unterschied zu lokal vom Nutzer
// selbst angelegten Aliasen, wo das weiterhin erlaubt bleibt).
const MerchantAliasReleaseSchema = z
  .object({
    type: z.enum(["name_exact", "name_fuzzy", "regex"]),
    field: z.enum(["counterparty", "purpose", "any"]).optional(),
    value: z.string().min(1).max(200),
  })
  .refine((a) => a.type !== "regex" || isRegexPatternSafe(a.value), {
    message: "Regex-Alias abgelehnt: sieht nach einem potenziell gefährlichen (ReDoS-anfälligen) Muster aus.",
  });

const MerchantReleaseEntrySchema = z.object({
  canonical_name: z.string().min(1).max(64),
  display_name: z.string().min(1).max(80),
  default_category_template_key: z.string().max(100).nullable(),
  status: z.enum(["active", "deprecated"]).default("active"),
  aliases: z.array(MerchantAliasReleaseSchema).max(30),
});

export const MerchantDataReleaseSchema = z.object({
  schema_version: z.number().int(),
  source_version: z.string().min(1).max(100),
  /** Welcher Stand der mitgelieferten Liste darin steckt (`MERCHANT_LIST_VERSION`) */
  app_list: z.number().int().optional(),
  merchants: z.array(MerchantReleaseEntrySchema),
});

export type MerchantDataReleaseMerchant = z.infer<typeof MerchantReleaseEntrySchema>;
export type MerchantDataRelease = z.infer<typeof MerchantDataReleaseSchema>;

/**
 * Einziger Einstiegspunkt, über den eine heruntergeladene/importierte Community-Datei ins
 * typisierte `MerchantDataRelease`-Format überführt wird - TypeScript-Typen allein sichern nur die
 * Kompilierzeit ab, nicht die tatsächliche Form der Netzwerk-/Dateiantwort zur Laufzeit. Wirft eine
 * verständliche Fehlermeldung statt eines rohen Zod-Fehlers; UI-Code fängt diese bereits ab
 * (siehe MerchantUpdateCheckDialog.tsx, ShareSuggestionsDialog.tsx).
 */
export function parseMerchantDataRelease(raw: unknown): MerchantDataRelease {
  const parsed = MerchantDataReleaseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Die Händler-Datenbank-Datei hat ein ungültiges Format (${parsed.error.issues[0]?.message ?? "unbekannter Fehler"}).`,
    );
  }
  if (parsed.data.schema_version !== MERCHANT_RELEASE_SCHEMA_VERSION) {
    throw new Error(
      `Diese Datei nutzt Schema-Version ${parsed.data.schema_version}, diese App-Version unterstützt nur ` +
        `Version ${MERCHANT_RELEASE_SCHEMA_VERSION}. Bitte Thesarium aktualisieren.`,
    );
  }
  return parsed.data;
}

/**
 * Übernimmt eine kuratierte Daten-Datei aus dem Community-Rules-Repo (schema_version bereits über
 * parseMerchantDataRelease() geprüft). Kategorie-Referenz läuft über den stabilen `template_key`,
 * nicht über eine lokale ID. Legt neue Händler an, aktualisiert mitgelieferte und deaktiviert, was die
 * Community als `status: "deprecated"` zurückzieht. Eigene und angepasste Händler bleiben, wie sie sind,
 * ebenso Schreibweisen, die der Nutzer zu einem mitgelieferten dazugenommen hat. Läuft vollständig in
 * einer Transaktion: entweder wird die gesamte Datei übernommen, oder gar nichts.
 *
 * `replaceOwn`: Der Nutzer hat diese Händler gerade selbst aus einer Datei ausgewählt.
 */
export async function applyMerchantDataRelease(release: MerchantDataRelease, { replaceOwn = false } = {}): Promise<void> {
  // Steckt in der Datei eine ältere Fassung der mitgelieferten Liste, ist die in der App die bessere.
  const newerHere = new Set(release.app_list !== undefined && release.app_list < Number(MERCHANT_LIST_VERSION) ? defaultMerchants().map((m) => m.canonical) : []);
  await runInTransaction(async (db) => {
    const categories = new Map((await db.select<{ id: number; template_key: string }[]>("select id, template_key from categories where template_key is not null")).map((c) => [c.template_key, c.id]));
    const known = new Map((await db.select<Merchant[]>("select * from merchants")).map((m) => [m.canonical_name, m]));
    const spellings = new Map<number, string[]>();
    for (const alias of await db.select<MerchantAlias[]>("select merchant_id, match_type, match_field, match_value, priority from merchant_aliases where priority != $1", [OWN_ALIAS_PRIORITY])) {
      spellings.set(alias.merchant_id, [...(spellings.get(alias.merchant_id) ?? []), aliasKey(alias)]);
    }

    for (const m of release.merchants) {
      const categoryId = (m.default_category_template_key && categories.get(m.default_category_template_key)) || null;
      const existing = known.get(m.canonical_name);
      if (!existing) {
        if (m.status === "deprecated") continue; // nie zurückgezogene Einträge neu anlegen
        const res = await db.execute(
          `insert into merchants (canonical_name, display_name, default_category_id, source_version, is_builtin, is_active, source)
           values ($1, $2, $3, $4, 1, 1, 'community')`,
          [m.canonical_name, m.display_name, categoryId, release.source_version],
        );
        await writeMerchantAliases(db, res.lastInsertId as number, m.aliases);
        continue;
      }

      // Eigenes geht vor, auch vor einem Rückzug. Nur der Referenzstand zieht mit.
      if (existing.is_modified === 1) {
        await db.execute("update merchants set source_version = $1 where id = $2", [release.source_version, existing.id]);
        continue;
      }
      if (existing.is_builtin === 0 && !replaceOwn) continue;

      if (m.status === "deprecated") {
        // Nie hart löschen, damit nachvollziehbar bleibt, woher eine Zuordnung kam.
        if (existing.is_active === 1) await db.execute("update merchants set is_active = 0, source_version = $1 where id = $2", [release.source_version, existing.id]);
        continue;
      }

      if (newerHere.has(m.canonical_name)) continue;
      const wanted = m.aliases.map((alias) => aliasKey({ match_type: alias.type, match_field: alias.field ?? "counterparty", match_value: alias.value }));
      const current = spellings.get(existing.id) ?? [];
      const sameContent = existing.is_builtin === 1 && existing.is_active === 1 && existing.display_name === m.display_name && existing.default_category_id === categoryId;
      const sameAliases = wanted.length === current.length && wanted.every((key) => current.includes(key));
      // Fast alles ist gleich geblieben. Nur das Geänderte zu schreiben, spart tausende Abfragen.
      if (sameContent && sameAliases) continue;
      await db.execute(
        "update merchants set display_name = $1, default_category_id = $2, source_version = $3, is_builtin = 1, source = 'community', is_active = 1 where id = $4",
        [m.display_name, categoryId, release.source_version, existing.id],
      );
      if (sameAliases) continue;
      await db.execute("delete from merchant_aliases where merchant_id = $1 and priority != $2", [existing.id, OWN_ALIAS_PRIORITY]);
      await writeMerchantAliases(db, existing.id, m.aliases);
    }
  });
}

async function writeMerchantAliases(
  db: Awaited<ReturnType<typeof getDb>>,
  merchantId: number,
  aliases: MerchantDataReleaseMerchant["aliases"],
): Promise<void> {
  for (const alias of aliases) {
    await db.execute(
      "insert into merchant_aliases (merchant_id, match_type, match_field, match_value, priority) values ($1, $2, $3, $4, $5)",
      [
        merchantId,
        alias.type,
        alias.field ?? "counterparty",
        // Bei regulären Ausdrücken ist Groß- und Kleinschreibung Teil der Bedeutung (\\S ist nicht \\s).
        alias.type === "regex" ? alias.value.trim() : alias.value.trim().toLowerCase(),
        // Derselbe Rang wie bei mitgelieferten Händlern. Bei Gleichstand gewinnt der längere Name.
        10,
      ],
    );
  }
}

/**
 * Prüft, ob ein neuer Alias-Wert bereits einem anderen Händler zugeordnet ist.
 * Gibt alle konfliktierenden Händler (name + alias) zurück.
 */
export async function checkAliasCollisions(
  matchValue: string,
  matchField: "counterparty" | "purpose" | "any",
  excludeMerchantId?: number,
): Promise<{ merchantId: number; merchantName: string; aliasValue: string; aliasField: string }[]> {
  const db = await getDb();
  const normalized = matchValue.trim().toLowerCase();
  if (!normalized) return [];
  const rows = await db.select<{ merchant_id: number; display_name: string; match_value: string; match_field: string }[]>(
    `select m.id as merchant_id, m.display_name, ma.match_value, ma.match_field
     from merchant_aliases ma
     join merchants m on m.id = ma.merchant_id
     where lower(trim(ma.match_value)) = $1
       and (ma.match_field = $2 or $2 = 'any' or ma.match_field = 'any')
       and m.is_active = 1
       and ($3 = 0 or m.id != $3)`,
    [normalized, matchField, excludeMerchantId ?? 0],
  );
  return rows.map((r) => ({
    merchantId: r.merchant_id,
    merchantName: r.display_name,
    aliasValue: r.match_value,
    aliasField: r.match_field,
  }));
}

export interface AliasPreview {
  count: number;
  /** Die häufigsten Texte, auf die das Muster passt */
  examples: { text: string; count: number }[];
}

/** Welche eigenen Buchungen treffen diese Schreibweisen? Rechnet genauso wie die Zuordnung beim Import. */
export async function previewAliasMatches(aliases: AliasDraft[]): Promise<AliasPreview> {
  const db = await getDb();
  const rows = await db.select<{ counterparty: string; purpose: string | null; real_payee: string | null; n: number }[]>("select counterparty, purpose, real_payee, count(*) as n from transactions where is_deleted = 0 group by 1, 2, 3");
  const patterns = aliases.map(preparePattern);
  const needsPurpose = aliases.some((a) => a.match_field !== "counterparty");
  const byText = new Map<string, number>();
  const seen = new Map<string, boolean>();
  for (const row of rows) {
    // Fast alle Schreibweisen schauen nur auf den Empfänger, der sich oft wiederholt.
    const key = needsPurpose || isPaymentProvider(row.counterparty) ? `${row.counterparty}|${row.purpose ?? ""}|${row.real_payee ?? ""}` : row.counterparty;
    let hit = seen.get(key);
    if (hit === undefined) seen.set(key, (hit = matchesAny(patterns, row)));
    if (!hit) continue;
    const { name, via } = shownPayee(row);
    const text = needsPurpose && row.purpose ? `${name} · ${row.purpose}` : via ? `${name} (${via})` : name;
    byText.set(text, (byText.get(text) ?? 0) + row.n);
  }
  const examples = [...byText].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count);
  return { count: examples.reduce((sum, e) => sum + e.count, 0), examples: examples.slice(0, 5) };
}

/** Wie viele eigene Buchungen zu welchem Händler gehören */
export async function getMerchantUsage(): Promise<Map<number, number>> {
  const db = await getDb();
  const rows = await db.select<{ merchant_id: number; n: number }[]>("select merchant_id, count(*) as n from transactions where is_deleted = 0 and merchant_id is not null group by merchant_id");
  return new Map(rows.map((row) => [row.merchant_id, row.n]));
}

export interface UnknownPayee {
  counterparty: string;
  purpose: string | null;
  real_payee: string | null;
  name: string;
  count: number;
}

/** Empfänger, die öfter vorkommen und noch in keiner Kategorie stehen, die häufigsten zuerst */
export async function listUnknownPayees(limit = 6): Promise<UnknownPayee[]> {
  const db = await getDb();
  const rows = await db.select<{ counterparty: string; purpose: string | null; real_payee: string | null; n: number }[]>(
    `select counterparty, purpose, real_payee, count(*) as n from transactions
     where is_deleted = 0 and category_id is null and is_transfer = 0 and depot_kind is null
       and (merchant_id is null or merchant_id in (select id from merchants where default_category_id is null)) group by 1, 2, 3`,
  );
  const byName = new Map<string, UnknownPayee>();
  for (const { counterparty, purpose, real_payee, n } of rows) {
    const name = suggestMerchantName({ counterparty, purpose, real_payee });
    if (name.length < 2 || isPaymentProvider(name)) continue;
    const key = normalizeCounterparty(name);
    const known = byName.get(key);
    if (known) known.count += n;
    else byName.set(key, { counterparty, purpose, real_payee, name, count: n });
  }
  return [...byName.values()].filter((payee) => payee.count > 1).sort((a, b) => b.count - a.count).slice(0, limit);
}

/** Speichert Name, Kategorie und Schreibweisen in einem Schritt. Ein mitgelieferter Händler gilt danach als angepasst. */
export async function saveMerchant(id: number | null, input: { display_name: string; default_category_id: number | null; aliases: AliasDraft[]; active?: boolean }): Promise<number> {
  const { aliases, active = true, ...content } = input;
  const db = await getDb();
  // Wer „Rewe“ neu anlegt, meint den Händler, den es schon gibt.
  const sameName = id === null ? await db.select<{ id: number }[]>("select id from merchants where canonical_name = $1", [slugifyCanonicalName(content.display_name)]) : [];
  const existingId = id ?? sameName[0]?.id ?? null;
  const current = existingId === null ? [] : await listMerchantAliases(existingId);
  // Ohne Schreibweise würde der Händler nie erkannt, also gilt sein Name.
  const wanted = aliases.length > 0 || current.length > 0 ? aliases : [{ match_type: "name_fuzzy" as const, match_field: "counterparty" as const, match_value: input.display_name }];

  const merchantId = existingId ?? (await createMerchant({ canonical_name: content.display_name, ...content, is_builtin: 0 }));
  if (existingId !== null) {
    await updateMerchantContent(existingId, content);
    await updateMerchant(existingId, { is_active: active ? 1 : 0 });
  }
  if (id !== null) for (const alias of current) if (!wanted.some((a) => aliasKey(a) === aliasKey(alias))) await removeMerchantAlias(alias.id);
  for (const alias of wanted) if (!current.some((a) => aliasKey(a) === aliasKey(alias))) await addMerchantAlias({ merchant_id: merchantId, ...alias });
  return merchantId;
}

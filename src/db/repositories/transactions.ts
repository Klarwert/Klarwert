import { getDb, runInTransaction } from "@/db/client";
import type { Transaction, TransactionSource } from "@/db/types";
import { normalizeCounterparty } from "@/lib/stringNormalization";
import type Database from "@tauri-apps/plugin-sql";
import { FLOW_SQL, type Flow } from "./flows";
import { logOperation } from "./operations";

export interface TransactionWithTags extends Transaction {
  tag_ids: number[];
}

export type Tristate = "all" | "only" | "without";

/** Fester Ausschnitt, den ein Diagramm vorgibt. Suche, Filter und Sortierung wirken zusätzlich. */
export interface TransactionScope {
  flow?: Flow;
  /** Kategorien samt ihren Unterkategorien, null steht für Buchungen ohne Kategorie. */
  categoryIds?: (number | null)[];
  /** Nur genau diese Kategorien, Unterkategorien zählen nicht mit */
  exactCategory?: boolean;
  /** null: gespart ohne Sparzweck */
  savingPurposeId?: number | null;
  /** Nur Umbuchungen, die noch bestätigt werden wollen */
  suggestedTransfers?: boolean;
  /** Seit diesem Zeitpunkt (UTC) in Klarwert */
  addedSince?: string;
  contractId?: number;
  recurringPaymentId?: number;
  accountId?: number;
  tagId?: number;
  /** Buchungstag von und bis, jeweils einschließlich */
  from?: string;
  to?: string;
  ownerId?: number;
  /** Freitext aus der Schnellsuche, sucht wie das Suchfeld */
  text?: string;
  /** Genau dieser Empfänger, Groß- und Kleinschreibung egal */
  counterparty?: string;
  /** Kontonummer der Gegenseite, ohne Leerzeichen */
  counterpartyIban?: string;
}

export interface TransactionFilter {
  scope?: TransactionScope;
  assetId?: number | null;
  personId?: number | null;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  categoryId?: number | null;
  tagId?: number | null;
  sparzweckId?: number | null;
  amountMin?: number;
  amountMax?: number;
  contract?: Tristate;
  transfer?: Tristate;
  saving?: Tristate;
  reviewed?: Tristate;
  excludedFromStats?: Tristate;
  uncategorized?: Tristate;
  /** Käufe, Dividenden und Einzahlungen auf dem Verrechnungskonto */
  depot?: Tristate;
  quickUnkategorisiert?: boolean;
  quickUngeprueft?: boolean;
  quickTransfers?: boolean;
  quickSparen?: boolean;
  sortBy?: "booking_date" | "counterparty" | "category_id" | "amount_cents";
  sortDir?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

function tristateClause(column: string, value: Tristate | undefined): string | null {
  if (!value || value === "all") return null;
  if (value === "only") return `${column} = 1`;
  return `(${column} = 0 or ${column} is null)`;
}

/** „12,50“ und „24.12.2026“ sollen treffen, obwohl die Datenbank Cent und ISO-Datum speichert. */
export function searchTerms(search: string): { text: string; amount: string; date: string } {
  const amount = /^[-+]?[\d.]+,\d{1,2}(\s*€)?$/.test(search) ? search.replace(/[^\d]/g, "") : search;
  const day = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/.exec(search);
  const date = day ? `${day[3] ?? ""}-${day[2].padStart(2, "0")}-${day[1].padStart(2, "0")}` : search;
  return { text: `%${search}%`, amount: `%${amount}%`, date: `%${date}%` };
}

/** Ohne Kategorie. Wer früher ausdrücklich „Unkategorisiert“ gewählt hat, meinte dasselbe. */
const UNCATEGORIZED = "(t.category_id is null or t.category_id in (select id from categories where is_system = 1))";

function buildWhere(filter: TransactionFilter): { where: string; params: unknown[] } {
  const clauses: string[] = ["t.is_deleted = 0"];
  const params: unknown[] = [];
  let i = 1;

  if (filter.assetId) {
    clauses.push(`t.asset_id = $${i++}`);
    params.push(filter.assetId);
  }
  if (filter.personId) {
    clauses.push(
      `t.asset_id in (select asset_id from asset_owners where person_id = $${i++})`,
    );
    params.push(filter.personId);
  }
  if (filter.dateFrom) {
    clauses.push(`t.booking_date >= $${i++}`);
    params.push(filter.dateFrom);
  }
  if (filter.dateTo) {
    clauses.push(`t.booking_date <= $${i++}`);
    params.push(filter.dateTo);
  }
  for (const search of [filter.search, filter.scope?.text]) {
    if (!search) continue;
    const terms = searchTerms(search);
    clauses.push(
      `(t.counterparty like $${i} or t.purpose like $${i} or t.real_payee like $${i} or t.category_id in (select id from categories where name like $${i})
        or cast(t.amount_cents as text) like $${i + 1} or t.booking_date like $${i + 2})`,
    );
    params.push(terms.text, terms.amount, terms.date);
    i += 3;
  }
  if (filter.categoryId) {
    clauses.push(`t.category_id in (select id from categories where id = $${i} or parent_id = $${i})`);
    params.push(filter.categoryId);
    i += 1;
  }
  const scope = filter.scope ?? {};
  if (scope.flow) clauses.push(FLOW_SQL[scope.flow]);
  if (scope.categoryIds) {
    const ids = scope.categoryIds.filter((id) => id !== null);
    const parts = scope.categoryIds.includes(null) ? [UNCATEGORIZED] : [];
    if (ids.length > 0) {
      const list = ids.map(() => `$${i++}`).join(", ");
      parts.push(scope.exactCategory ? `t.category_id in (${list})` : `t.category_id in (select id from categories where id in (${list}) or parent_id in (${list}))`);
      params.push(...ids);
    }
    clauses.push(`(${parts.join(" or ") || "0"})`);
  }
  if (scope.savingPurposeId === null) clauses.push("t.sparzweck_id is null");
  if (scope.suggestedTransfers) clauses.push("t.is_transfer = 1 and t.transfer_status = 'suggested'");
  for (const [clause, value] of [
    ["t.sparzweck_id = ", scope.savingPurposeId],
    ["t.contract_id = ", scope.contractId],
    ["t.recurring_payment_id = ", scope.recurringPaymentId],
    ["t.asset_id = ", scope.accountId],
    ["t.created_at >= ", scope.addedSince],
  ] as const) {
    if (value === undefined || value === null) continue;
    clauses.push(`${clause}$${i++}`);
    params.push(value);
  }
  if (scope.ownerId !== undefined) {
    clauses.push(`t.asset_id in (select asset_id from asset_owners where person_id = $${i++})`);
    params.push(scope.ownerId);
  }
  if (scope.from !== undefined) {
    clauses.push(`t.booking_date >= $${i++}`);
    params.push(scope.from);
  }
  if (scope.to !== undefined) {
    clauses.push(`t.booking_date <= $${i++}`);
    params.push(scope.to);
  }
  if (scope.counterparty !== undefined) {
    clauses.push(`lower(t.counterparty) = lower($${i++})`);
    params.push(scope.counterparty);
  }
  if (scope.counterpartyIban !== undefined) {
    clauses.push(`replace(upper(json_extract(t.extra_fields_json, '$.recipient_iban')), ' ', '') = $${i++}`);
    params.push(scope.counterpartyIban);
  }
  for (const tagId of [filter.tagId, scope.tagId]) {
    if (!tagId) continue;
    clauses.push(
      `t.id in (select transaction_id from transaction_tags where tag_id = $${i++})`,
    );
    params.push(tagId);
  }
  if (filter.sparzweckId) {
    clauses.push(`t.sparzweck_id = $${i++}`);
    params.push(filter.sparzweckId);
  }
  if (filter.amountMin !== undefined) {
    clauses.push(`t.amount_cents >= $${i++}`);
    params.push(filter.amountMin);
  }
  if (filter.amountMax !== undefined) {
    clauses.push(`t.amount_cents <= $${i++}`);
    params.push(filter.amountMax);
  }

  for (const [column, value] of [
    ["t.contract_id is not null", filter.contract] as const,
    ["t.is_transfer", filter.transfer] as const,
    ["t.is_saving", filter.saving] as const,
    ["t.is_reviewed", filter.reviewed] as const,
    ["t.exclude_from_stats", filter.excludedFromStats] as const,
  ]) {
    if (!value || value === "all") continue;
    if (column.includes("is not null")) {
      clauses.push(value === "only" ? column : `not (${column})`);
    } else {
      const clause = tristateClause(column, value);
      if (clause) clauses.push(clause);
    }
  }
  if (filter.uncategorized === "only") {
    clauses.push(UNCATEGORIZED);
  } else if (filter.uncategorized === "without") {
    clauses.push(`not ${UNCATEGORIZED}`);
  }

  if (filter.depot === "only") clauses.push("t.depot_kind is not null");
  else if (filter.depot === "without") clauses.push("t.depot_kind is null");

  if (filter.quickUnkategorisiert) clauses.push(UNCATEGORIZED);
  if (filter.quickUngeprueft) clauses.push("t.is_reviewed = 0");
  if (filter.quickTransfers) clauses.push("t.is_transfer = 1");
  if (filter.quickSparen) clauses.push("t.is_saving = 1");

  return { where: clauses.join(" and "), params };
}

export async function listTransactions(
  filter: TransactionFilter = {},
): Promise<TransactionWithTags[]> {
  const db = await getDb();
  const { where, params } = buildWhere(filter);
  const sortBy = filter.sortBy ?? "booking_date";
  const sortDir = filter.sortDir ?? "desc";
  const limit = filter.limit ?? -1;
  const offset = filter.offset ?? 0;

  const rows = await db.select<Transaction[]>(
    `select t.* from transactions t where ${where}
     order by t.${sortBy} ${sortDir}, t.id desc
     limit ${limit} offset ${offset}`,
    params,
  );
  if (rows.length === 0) return [];

  // Als Unterabfrage statt mit einzelnen IDs: Der Export liest alle Treffer, das wären zu viele Parameter.
  const tagRows = await db.select<{ transaction_id: number; tag_id: number }[]>(
    `select tt.transaction_id, tt.tag_id from transaction_tags tt join transactions t on t.id = tt.transaction_id where ${where}`,
    params,
  );
  const tagsByTx = new Map<number, number[]>();
  for (const r of tagRows) {
    const list = tagsByTx.get(r.transaction_id) ?? [];
    list.push(r.tag_id);
    tagsByTx.set(r.transaction_id, list);
  }
  return rows.map((r) => ({ ...r, tag_ids: tagsByTx.get(r.id) ?? [] }));
}

export async function countTransactions(filter: TransactionFilter = {}): Promise<number> {
  return (await getTransactionTotals(filter)).count;
}

export async function getTransactionTotals(filter: TransactionFilter = {}): Promise<{ count: number; sumCents: number }> {
  const db = await getDb();
  const { where, params } = buildWhere(filter);
  const rows = await db.select<{ count: number; sumCents: number }[]>(
    `select count(*) as count, coalesce(sum(t.amount_cents), 0) as sumCents from transactions t where ${where}`,
    params,
  );
  return rows[0] ?? { count: 0, sumCents: 0 };
}

export async function getTransaction(id: number): Promise<TransactionWithTags | null> {
  const db = await getDb();
  const rows = await db.select<Transaction[]>(
    "select * from transactions where id = $1 and is_deleted = 0",
    [id],
  );
  if (!rows[0]) return null;
  const tagRows = await db.select<{ tag_id: number }[]>(
    "select tag_id from transaction_tags where transaction_id = $1",
    [id],
  );
  return { ...rows[0], tag_ids: tagRows.map((r) => r.tag_id) };
}

export function normalizeFingerprint(date: string, amountCents: number, counterparty: string): string {
  return `${date}|${amountCents}|${counterparty.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

export interface CreateManualTransactionInput {
  asset_id: number;
  booking_date: string;
  counterparty: string;
  purpose?: string | null;
  amount_cents: number;
  category_id?: number | null;
}

export async function createManualTransaction(
  input: CreateManualTransactionInput,
): Promise<number> {
  const db = await getDb();
  const fingerprint = normalizeFingerprint(
    input.booking_date,
    input.amount_cents,
    input.counterparty,
  );
  const result = await db.execute(
    `insert into transactions
      (asset_id, booking_date, counterparty, purpose, amount_cents, source, fingerprint, category_id, categorization_source)
     values ($1, $2, $3, $4, $5, 'manual', $6, $7, $8)`,
    [
      input.asset_id,
      input.booking_date,
      input.counterparty,
      input.purpose ?? null,
      input.amount_cents,
      fingerprint,
      input.category_id ?? null,
      input.category_id ? "manual" : "none",
    ],
  );
  const id = result.lastInsertId as number;
  await logOperation(db, "insert", "transactions", id, { ...input, source: 'manual', fingerprint }, null);
  return id;
}

export interface UpdateTransactionInput {
  category_id?: number | null;
  categorization_source?: Transaction["categorization_source"];
  is_reviewed?: 0 | 1;
  is_transfer?: 0 | 1;
  is_saving?: 0 | 1;
  sparzweck_id?: number | null;
  exclude_from_stats?: 0 | 1;
  transfer_status?: Transaction["transfer_status"];
  transfer_pair_id?: number | null;
  booking_date?: string;
  counterparty?: string;
  purpose?: string | null;
  amount_cents?: number;
}

const UPDATABLE_FIELDS = [
  "category_id",
  "categorization_source",
  "is_reviewed",
  "is_transfer",
  "is_saving",
  "sparzweck_id",
  "exclude_from_stats",
  "transfer_status",
  "transfer_pair_id",
  "booking_date",
  "counterparty",
  "purpose",
  "amount_cents",
] as const satisfies readonly (keyof UpdateTransactionInput)[];

/**
 * Nur diese Felder kommen als Spaltennamen in die Abfrage. Der Verlauf fürs Rückgängigmachen liegt in
 * der Datenbank und kann aus einem fremden Backup stammen.
 */
function toAssignments(input: UpdateTransactionInput): { fields: string[]; values: unknown[] } {
  const used = UPDATABLE_FIELDS.filter((field) => input[field] !== undefined);
  return { fields: used.map((field, i) => `${field} = $${i + 1}`), values: used.map((field) => input[field]) };
}

/** Für manuelle Transaktionen alle Felder editierbar; importierte: nur Kategorisierung/Flags (UI erzwingt dies). */
export async function updateTransaction(
  id: number,
  input: UpdateTransactionInput,
): Promise<void> {
  const db = await getDb();
  
  const oldRows = await db.select<any[]>("select * from transactions where id = $1", [id]);
  const oldRow = oldRows[0];
  if (!oldRow) return;

  const { fields, values } = toAssignments(input);
  if (fields.length === 0) return;
  await db.execute(`update transactions set ${fields.join(", ")} where id = $${values.length + 1}`, [...values, id]);
  await logOperation(db, "update", "transactions", id, input, oldRow);
}

export async function setTransactionTags(id: number, tagIds: number[]): Promise<void> {
  const db = await getDb();
  const oldTags = await db.select<any[]>("select tag_id from transaction_tags where transaction_id = $1", [id]);
  await db.execute("delete from transaction_tags where transaction_id = $1", [id]);
  for (const tagId of tagIds) {
    await db.execute(
      "insert into transaction_tags (transaction_id, tag_id) values ($1, $2)",
      [id, tagId],
    );
  }
  await logOperation(db, "update", "transaction_tags", id, { tagIds }, { tagIds: oldTags.map((r: any) => r.tag_id) });
}

/** Ergänzt (statt ersetzt) einen Tag bei mehreren Transaktionen – für die Bulk-Action-Bar. */
export async function addTagToTransactions(ids: number[], tagId: number): Promise<void> {
  const db = await getDb();
  for (const id of ids) {
    await db.execute(
      "insert or ignore into transaction_tags (transaction_id, tag_id) values ($1, $2)",
      [id, tagId],
    );
  }
}

/** Nur manuelle Transaktionen sind löschbar. */
export async function deleteManualTransaction(id: number): Promise<void> {
  const db = await getDb();
  const oldRows = await db.select<any[]>("select * from transactions where id = $1", [id]);
  if (!oldRows[0]) return;
  await db.execute(
    "update transactions set is_deleted = 1 where id = $1 and source = 'manual'",
    [id],
  );
  await logOperation(db, "delete", "transactions", id, {}, oldRows[0]);
}

export async function bulkUpdate(
  ids: number[],
  input: UpdateTransactionInput,
): Promise<void> {
  if (ids.length === 0) return;
  await runInTransaction(async (db) => {
    const placeholdersQuery = ids.map((_, idx) => `$${idx + 1}`).join(", ");
    const oldRows = await db.select<Transaction[]>(
      `select * from transactions where id in (${placeholdersQuery})`,
      ids
    );

    const { fields, values } = toAssignments(input);
    if (fields.length === 0) return;
    const placeholders = ids.map((_, idx) => `$${values.length + 1 + idx}`).join(", ");
    await db.execute(`update transactions set ${fields.join(", ")} where id in (${placeholders})`, [...values, ...ids]);

    for (const row of oldRows) {
      await logOperation(db, "update", "transactions", row.id, input, row);
    }
  });
}

export async function countUncategorized(assetId?: number | null): Promise<number> {
  const db = await getDb();
  const where = assetId
    ? "where is_deleted = 0 and category_id is null and asset_id = $1"
    : "where is_deleted = 0 and category_id is null";
  const rows = await db.select<{ count: number }[]>(
    `select count(*) as count from transactions ${where}`,
    assetId ? [assetId] : [],
  );
  return rows[0]?.count ?? 0;
}

/** Merkt sich, dass hier keine Umbuchung vorliegt: beim Paar das Betragsmuster, sonst den Empfänger. */
export async function rememberDismissedTransfer(db: Database, id: number): Promise<void> {
  const rows = await db.select<{ asset_id: number; amount_cents: number; counterparty: string; other: number | null }[]>(
    `select t.asset_id, t.amount_cents, t.counterparty, p.asset_id as other
     from transactions t left join transactions p on p.id = t.transfer_pair_id
     where t.id = $1 and t.is_transfer = 1`,
    [id],
  );
  const tx = rows[0];
  if (!tx) return;
  if (tx.other !== null) {
    await db.execute("insert into dismissed_transfer_patterns (asset_id_a, asset_id_b, amount_cents) values ($1, $2, $3)", [tx.asset_id, tx.other, tx.amount_cents]);
  } else {
    await db.execute("insert or ignore into dismissed_transfer_names (name) values ($1)", [normalizeCounterparty(tx.counterparty)]);
  }
}

/** Bestätigt eine Umbuchung. Fehlt die Gegenbuchung, gilt das auch für die übrigen Vorschläge mit diesem Empfänger. */
export async function confirmTransferPair(id: number): Promise<void> {
  await runInTransaction(async (db) => {
    const rows = await db.select<{ transfer_pair_id: number | null }[]>(
      "select transfer_pair_id from transactions where id = $1",
      [id],
    );
    const pairId = rows[0]?.transfer_pair_id;
    const ids = pairId
      ? [id, pairId]
      : (
          await db.select<{ id: number }[]>(
            `select id from transactions
             where id = $1 or (is_deleted = 0 and transfer_status = 'suggested' and transfer_pair_id is null
               and lower(counterparty) = (select lower(counterparty) from transactions where id = $1))`,
            [id],
          )
        ).map((r) => r.id);

    const placeholdersQuery = ids.map((_, i) => `$${i + 1}`).join(", ");
    const oldRows = await db.select<Transaction[]>(
      `select * from transactions where id in (${placeholdersQuery})`,
      ids
    );

    const placeholders = ids.map((_, i) => `$${i + 1}`).join(", ");
    await db.execute(
      `update transactions set transfer_status = 'confirmed' where id in (${placeholders})`,
      ids,
    );

    for (const row of oldRows) {
      await logOperation(db, "update", "transactions", row.id, { transfer_status: 'confirmed' }, row);
    }
  });
}

/** Trennt ein Transfer-Paar und unterdrückt das Muster künftig (R5). */
export async function dismissTransferPair(id: number): Promise<void> {
  await runInTransaction(async (db) => {
    const rows = await db.select<{ transfer_pair_id: number | null; asset_id: number; amount_cents: number }[]>(
      "select transfer_pair_id, asset_id, amount_cents from transactions where id = $1",
      [id],
    );
    const tx = rows[0];
    if (!tx) return;
    const ids = tx.transfer_pair_id ? [id, tx.transfer_pair_id] : [id];

    const placeholdersQuery = ids.map((_, i) => `$${i + 1}`).join(", ");
    const oldRows = await db.select<Transaction[]>(
      `select * from transactions where id in (${placeholdersQuery})`,
      ids
    );

    await rememberDismissedTransfer(db, id);
    const placeholders = ids.map((_, i) => `$${i + 1}`).join(", ");
    // Die Kategorie „Kontentransfer“ und das Sparen kamen mit dem Vorschlag und gehen mit ihm.
    await db.execute(
      `update transactions set is_transfer = 0, transfer_pair_id = null, transfer_status = null, is_saving = 0, sparzweck_id = null,
         category_id = case when category_id = (select id from categories where template_key = 'bank_kredit.kontentransfer') then null else category_id end
       where id in (${placeholders})`,
      ids,
    );

    for (const row of oldRows) {
      await logOperation(db, "update", "transactions", row.id, { is_transfer: 0, transfer_pair_id: null, transfer_status: null }, row);
    }
  });
}

export type { TransactionSource };

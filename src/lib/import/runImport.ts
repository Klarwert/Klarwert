import { ImportError } from "@/lib/errors";
import { getDb, runInTransaction } from "@/db/client";
import type Database from "@tauri-apps/plugin-sql";
import { learnIbans, markSavingByCategory, runPipelineForTransactions } from "@/lib/pipeline";
import { detectRecurringPatterns } from "@/lib/contractDetection";
import { normalizeFingerprint } from "@/db/repositories/transactions";
import { createImportRecord } from "@/db/repositories/imports";
import { addValueHistoryEntry, getAnchor } from "@/db/repositories/valueHistory";
import { parseAmountWithFormat } from "@/lib/money";
import { isParsableDate } from "@/lib/import/detect";
import { findNotBooked } from "@/lib/import/heuristics";
import { linkPaymentDetails } from "@/lib/paymentDetails";
import { daysBetween } from "@/lib/portfolio/performance";
import { parseDateWithFormat, isoDayBefore, todayIso } from "@/lib/dates";
import { EXTRA_FIELD_ROLES, type ColumnRole } from "@/lib/import/bankProfiles";
import { reconcile, type ReconcileExisting } from "@/lib/sync/reconcile";
import type { ImportMode } from "@/db/types";

export interface RunImportInput {
  assetId: number;
  filename: string;
  profileId: number | null;
  headers: string[];
  rows: string[][];
  roleToIndex: Partial<Record<ColumnRole, number>>;
  roleByColumn?: Record<number, ColumnRole | "keep" | "ignore">;
  extractCounterpartyFromPurpose?: boolean;
  /** Ausgaben stehen ohne Minus in der Datei, z. B. bei American Express. */
  invertAmounts?: boolean;
  dateFormat: string;
  decimalFormat: "de" | "en";
  mode: ImportMode;
  /** Cents; null wenn "Weiß ich gerade nicht" bzw. bei Folge-Import nicht angegeben. */
  currentBalanceInput: number | null;
  /** Mehrkonten-Datei: nur Zeilen importieren, deren bank_account_label diesem Wert entspricht. */
  bankAccountLabelFilter?: string | null;
  /**
   * Gestufte Änderungserkennung (Import-Architektur v2, 2.4): bei gleichem external_id wird Text
   * (counterparty/purpose) immer stillschweigend aktualisiert. Ein abweichender Betrag wird nur
   * übernommen, wenn dieses Flag true ist – der Aufrufer (Wizard) fragt vorher per Sammel-Dialog
   * nach (siehe detectAmountChanges), ein reiner Textunterschied löst diese Rückfrage nie aus.
   * Default true, damit bestehende Aufrufer ohne Vorab-Check ihr bisheriges Verhalten behalten.
   */
  applyAmountChanges?: boolean;
  /**
   * Progress-Callback: wird pro Phase aufgerufen.
   * phase: 'reading' | 'saving' | 'pipeline' | 'finalizing'
   */
  onProgress?: (phase: "reading" | "saving" | "pipeline" | "finalizing", done: number, total: number) => void;
}

export interface RunImportResult {
  status: "success" | "failed";
  rowsRead: number;
  rowsNew: number;
  rowsUpdated: number;
  rowsSkipped: number;
  /** Vorgemerkt, ohne Datum oder ohne Betrag */
  rowsUnusable: number;
  rowsAutoCategorized: number;
  transfersFound: number;
  rowsIgnoredOtherAccount: number;
  lostMetadataCount: number;
  balanceUnconfirmed: boolean;
  balanceMismatchCents: number | null;
  errorMessage?: string;
}

export interface ParsedRow {
  booking_date: string;
  value_date: string | null;
  counterparty: string;
  purpose: string | null;
  amount_cents: number;
  external_id: string | null;
  fingerprint: string;
  extra_fields_json: string | null;
}

/** comdirect schreibt alles in ein Feld: „Auftraggeber: Name Buchungstext: Zweck Ref. 123“. */
const COMDIRECT_PREFIX = /(?:Auftraggeber|Empf[aä]nger):\s*(.+?)(?:\s{2,}|\s+(?=Buchungstext:|Kto\/IBAN:|BLZ\/BIC:)|$)/i;

function extractCounterparty(text: string): { counterparty: string; purpose: string } {
  const match = COMDIRECT_PREFIX.exec(text);
  if (match) {
    return { counterparty: match[1].trim(), purpose: text.replace(match[0], "").replace(/^\s*Buchungstext:\s*/i, "").trim() };
  }
  return { counterparty: text, purpose: text };
}

function buildExtraFields(
  row: string[],
  roleToIndex: Partial<Record<ColumnRole, number>>,
  roleByColumn?: Record<number, ColumnRole | "keep" | "ignore">,
  headers?: string[],
): string | null {
  const entries: [string, string][] = [];
  for (const role of EXTRA_FIELD_ROLES) {
    const idx = roleToIndex[role];
    if (idx === undefined) continue;
    const value = (row[idx] ?? "").trim();
    if (value) entries.push([role, value]);
  }

  if (roleByColumn && headers) {
    for (const [colStr, role] of Object.entries(roleByColumn)) {
      if (role === "keep") {
        const idx = Number(colStr);
        const value = (row[idx] ?? "").trim();
        const key = headers[idx] || `Spalte_${idx}`;
        if (value) entries.push([key, value]);
      }
    }
  }

  return entries.length > 0 ? JSON.stringify(Object.fromEntries(entries)) : null;
}

/** Distinkte Werte der Kontoname-Spalte, um Mehrkonten-Dateien (z. B. C24) zu erkennen. */
export function detectBankAccountLabels(
  rows: string[][],
  roleToIndex: Partial<Record<ColumnRole, number>>,
): string[] {
  const idx = roleToIndex.bank_account_label;
  if (idx === undefined) return [];
  const values = new Set<string>();
  for (const row of rows) {
    const v = (row[idx] ?? "").trim();
    if (v) values.add(v);
  }
  return [...values];
}

import { z } from "zod";

const ParsedRowSchema = z.object({
  booking_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Buchungsdatum"),
  value_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ungültiges Wertstellungsdatum").nullable(),
  counterparty: z.string().min(1, "Empfänger/Sender darf nicht leer sein"),
  purpose: z.string().nullable(),
  amount_cents: z.number().int("Betrag muss ein ganzzahliger Cents-Wert sein"),
  external_id: z.string().nullable(),
  fingerprint: z.string().min(1, "Fingerprint fehlt"),
  extra_fields_json: z.string().nullable(),
});

export function parseRows(input: RunImportInput): { parsed: ParsedRow[]; skipped: number; ignoredOtherAccount: number } {
  const { roleToIndex, rows, dateFormat, decimalFormat, extractCounterpartyFromPurpose } = input;
  const parsed: ParsedRow[] = [];
  let skipped = 0;
  let ignoredOtherAccount = 0;
  const isNotBooked = findNotBooked(input.headers);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (isNotBooked(row)) {
      skipped += 1;
      continue;
    }
    if (input.bankAccountLabelFilter && roleToIndex.bank_account_label !== undefined) {
      const label = (row[roleToIndex.bank_account_label] ?? "").trim();
      if (label !== input.bankAccountLabelFilter) {
        ignoredOtherAccount += 1;
        continue;
      }
    }
    try {
      const dateIdx = roleToIndex.date;
      const amountIdx = roleToIndex.amount;
      // Mindest-Anforderung: Datum + Betrag + (Empfänger ODER richtungsabhängige Rollen)
      if (dateIdx === undefined || amountIdx === undefined) {
        skipped += 1;
        continue;
      }

      const booking_date = parseDateWithFormat(row[dateIdx], dateFormat);
      const value_date =
        roleToIndex.value_date !== undefined && isParsableDate(row[roleToIndex.value_date])
          ? parseDateWithFormat(row[roleToIndex.value_date], dateFormat)
          : null;
      const fileAmount = parseAmountWithFormat(row[amountIdx], decimalFormat);
      const amount_cents = input.invertAmounts && fileAmount !== 0 ? -fileAmount : fileAmount;

      // Richtungsabhängige Empfänger-Spalte (Punkt 7 / Product Spec Kap. 6):
      // Betrag < 0 → counterparty_outgoing; Betrag > 0 → counterparty_incoming.
      // Wenn nur eine Rolle gesetzt ist, gilt sie unabhängig vom Vorzeichen.
      let counterparty: string;
      const outgoingIdx = roleToIndex.counterparty_outgoing;
      const incomingIdx = roleToIndex.counterparty_incoming;
      const counterpartyIdx = roleToIndex.counterparty;

      if (outgoingIdx !== undefined && incomingIdx !== undefined) {
        // Beide Rollen gesetzt → richtungsabhängig mit Fallback
        counterparty = amount_cents < 0
          ? ((row[outgoingIdx] ?? "").trim() || (row[incomingIdx] ?? "").trim())
          : ((row[incomingIdx] ?? "").trim() || (row[outgoingIdx] ?? "").trim());
      } else if (outgoingIdx !== undefined) {
        counterparty = (row[outgoingIdx] ?? "").trim();
      } else if (incomingIdx !== undefined) {
        counterparty = (row[incomingIdx] ?? "").trim();
      } else if (counterpartyIdx !== undefined) {
        counterparty = (row[counterpartyIdx] ?? "").trim();
      } else {
        counterparty = "";
      }

      let purpose =
        roleToIndex.purpose !== undefined ? (row[roleToIndex.purpose] ?? "").trim() : null;

      if (extractCounterpartyFromPurpose && purpose) {
        const extracted = extractCounterparty(purpose);
        counterparty = extracted.counterparty || counterparty;
        purpose = extracted.purpose;
      }

      // Kontogebühren und Zinsen haben keinen Empfänger. Verloren gehen dürfen sie trotzdem nicht.
      if (!counterparty) {
        const type = roleToIndex.transaction_type !== undefined ? (row[roleToIndex.transaction_type] ?? "").trim() : "";
        counterparty = type || purpose || "";
      }
      if (!counterparty) {
        skipped += 1;
        continue;
      }

      const external_id =
        roleToIndex.external_id !== undefined
          ? (row[roleToIndex.external_id] ?? "").trim() || null
          : null;

      const rawParsed = {
        booking_date,
        value_date,
        counterparty,
        purpose: purpose || null,
        amount_cents,
        external_id,
        fingerprint: normalizeFingerprint(booking_date, amount_cents, counterparty),
        extra_fields_json: buildExtraFields(row, roleToIndex, input.roleByColumn, input.headers),
      };

      const result = ParsedRowSchema.safeParse(rawParsed);
      if (!result.success) {
        const issues = result.error.issues.map(iss => `${iss.path.join('.')}: ${iss.message}`).join(', ');
        throw new Error(`Zeile ${i + 1}: Validierungsfehler - ${issues}`);
      }

      parsed.push(result.data);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Zeile ")) {
        throw e; // Zod-Fehler direkt weiterwerfen (B1 requirement)
      }
      skipped += 1;
    }
  }

  return { parsed, skipped, ignoredOtherAccount };
}

export interface AmountChange {
  external_id: string;
  booking_date: string;
  counterparty: string;
  oldAmountCents: number;
  newAmountCents: number;
}

/**
 * Read-only-Vorabprüfung (außerhalb jeder Transaktion): welche Zeilen dieser Datei würden bei
 * `mode='upsert'` denselben external_id treffen, aber mit einem abweichenden Betrag? Der Wizard
 * ruft dies vor dem eigentlichen Import auf, um bei Treffern den Sammel-Dialog zu zeigen (2.4).
 * Reine Textabweichungen lösen hier bewusst nichts aus – die Funktion prüft nur den Betrag.
 */
export async function detectAmountChanges(assetId: number, parsed: ParsedRow[]): Promise<AmountChange[]> {
  if (!parsed.some((r) => r.external_id)) return [];
  const db = await getDb();
  const existing = await db.select<{ external_id: string; booking_date: string; amount_cents: number }[]>(
    "select external_id, booking_date, amount_cents from transactions where asset_id = $1 and external_id is not null and source = 'import' order by id asc",
    [assetId],
  );
  const byExternalId = groupByExternalId(existing);
  const changes: AmountChange[] = [];
  for (const row of parsed) {
    const match = takeByExternalId(byExternalId, row);
    if (!match || match.amount_cents === row.amount_cents) continue;
    changes.push({
      external_id: row.external_id!,
      booking_date: row.booking_date,
      counterparty: row.counterparty,
      oldAmountCents: match.amount_cents,
      newAmountCents: row.amount_cents,
    });
  }
  return changes;
}

type WithExternalId = { external_id: string | null; booking_date: string; amount_cents: number };

function groupByExternalId<T extends WithExternalId>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.external_id) continue;
    const list = groups.get(row.external_id) ?? [];
    list.push(row);
    groups.set(row.external_id, list);
  }
  return groups;
}

/** So weit darf sich das Datum einer Buchung zwischen zwei Exporten verschieben. */
const MAX_DATE_SHIFT_DAYS = 5;

/**
 * Sucht die Buchung mit derselben Kennung und vergibt sie. Was Banken „Referenz“ nennen, ist oft
 * nicht eindeutig: Ein Dauerauftrag trägt jeden Monat dieselbe. Deshalb muss auch das Datum passen,
 * sonst überschriebe die neue Buchung die alte.
 */
function takeByExternalId<T extends WithExternalId>(groups: Map<string, T[]>, row: ParsedRow): T | null {
  const candidates = row.external_id ? (groups.get(row.external_id) ?? []) : [];
  let best: { index: number; distance: number } | null = null;
  for (const [index, candidate] of candidates.entries()) {
    const days = Math.abs(daysBetween(candidate.booking_date, row.booking_date));
    if (days > MAX_DATE_SHIFT_DAYS) continue;
    const distance = days * 2 + (candidate.amount_cents === row.amount_cents ? 0 : 1);
    if (!best || distance < best.distance) best = { index, distance };
  }
  return best ? candidates.splice(best.index, 1)[0] : null;
}

interface ExistingImportRow {
  id: number;
  external_id: string | null;
  booking_date: string;
  value_date: string | null;
  counterparty: string;
  purpose: string | null;
  amount_cents: number;
  extra_fields_json: string | null;
}

interface UpsertIndex {
  byExternalId: Map<string, ExistingImportRow[]>;
  /** Fingerprint -> noch nicht vergebene Bestandsbuchungen */
  byFingerprint: Map<string, number[]>;
  /** Index der Dateizeile -> Buchung, die bereits über die Synchronisierung kam */
  linkedToSync: Map<number, number>;
}

/** Liest den Bestand des Kontos einmal und ordnet die Dateizeilen zu, statt je Zeile abzufragen. */
async function buildUpsertIndex(db: Database, assetId: number, parsed: ParsedRow[]): Promise<UpsertIndex> {
  const existing = await db.select<
    (ExistingImportRow & { sync_id: string | null; fingerprint: string })[]
  >(
    `select id, booking_date, value_date, counterparty, purpose, amount_cents, extra_fields_json, external_id, sync_id, fingerprint
     from transactions where asset_id = $1 and source = 'import' order by id asc`,
    [assetId],
  );

  const index: UpsertIndex = { byExternalId: groupByExternalId(existing), byFingerprint: new Map(), linkedToSync: new Map() };
  const syncOnly: ReconcileExisting[] = [];
  for (const row of existing) {
    if (!row.external_id && row.sync_id) {
      syncOnly.push({
        id: row.id,
        sourceId: null,
        bookingDate: row.booking_date,
        valueDate: row.value_date,
        amountCents: row.amount_cents,
        counterparty: row.counterparty,
        purpose: row.purpose,
      });
      continue;
    }
    const list = index.byFingerprint.get(row.fingerprint) ?? [];
    list.push(row.id);
    index.byFingerprint.set(row.fingerprint, list);
  }

  if (syncOnly.length > 0) {
    // Zeilen, die schon über ihre Kennung oder den Fingerprint bekannt sind, zählen hier nicht mit.
    const remaining = new Map([...index.byFingerprint].map(([key, ids]) => [key, ids.length]));
    const open: number[] = [];
    const known = groupByExternalId(existing);
    parsed.forEach((row, i) => {
      if (row.external_id) {
        if (!takeByExternalId(known, row)) open.push(i);
        return;
      }
      const left = remaining.get(row.fingerprint) ?? 0;
      if (left > 0) remaining.set(row.fingerprint, left - 1);
      else open.push(i);
    });
    const { matches } = reconcile(
      open.map((i) => ({
        sourceId: null,
        bookingDate: parsed[i].booking_date,
        valueDate: parsed[i].value_date,
        amountCents: parsed[i].amount_cents,
        counterparty: parsed[i].counterparty,
        purpose: parsed[i].purpose,
      })),
      syncOnly,
    );
    for (const [position, id] of matches) index.linkedToSync.set(open[position], id);
  }

  return index;
}

/**
 * Buchungen, die älter sind als der erste Anker (z. B. eine nachgereichte ältere Datei), würden im
 * Kontostand nicht mitzählen. Der Anker wird deshalb vor die älteste Buchung verschoben und um deren
 * Summe bereinigt. Der heutige Kontostand bleibt dabei unverändert.
 */
async function moveAnchorBeforeOldestTransaction(db: Database, assetId: number): Promise<void> {
  const anchors = await db.select<{ id: number; valued_at: string; value_cents: number }[]>(
    "select id, valued_at, value_cents from value_history where asset_id = $1 and source = 'anchor' order by valued_at asc, id asc limit 1",
    [assetId],
  );
  const anchor = anchors[0];
  if (!anchor) return;
  const older = await db.select<{ oldest: string | null; total: number | null }[]>(
    "select min(booking_date) as oldest, sum(amount_cents) as total from transactions where asset_id = $1 and is_deleted = 0 and booking_date <= $2",
    [assetId, anchor.valued_at],
  );
  if (!older[0]?.oldest) return;
  await db.execute("update value_history set valued_at = $1, value_cents = $2 where id = $3", [
    isoDayBefore(older[0].oldest),
    anchor.value_cents - (older[0].total ?? 0),
    anchor.id,
  ]);
}

/** Kontostand = letzter Anker + alle Buchungen danach, dieselbe Regel wie in networth.ts. */
async function computeAccountBalance(db: Database, assetId: number): Promise<number> {
  const anchors = await db.select<{ valued_at: string; value_cents: number }[]>(
    "select valued_at, value_cents from value_history where asset_id = $1 and source = 'anchor' order by valued_at desc, id desc limit 1",
    [assetId],
  );
  const rows = await db.select<{ total: number | null }[]>(
    "select sum(amount_cents) as total from transactions where asset_id = $1 and is_deleted = 0 and booking_date > $2",
    [assetId, anchors[0]?.valued_at ?? "0000-01-01"],
  );
  return (anchors[0]?.value_cents ?? 0) + (rows[0]?.total ?? 0);
}

export interface FinalizeAccountImportInput {
  assetId: number;
  profileId: number | null;
  isFirstImport: boolean;
  /** Vom Nutzer oder von der Bank bestätigter Kontostand in Cent, null wenn unbekannt */
  currentBalanceInput: number | null;
  newlyInsertedIds: number[];
  onProgress?: RunImportInput["onProgress"];
}

/**
 * Gemeinsamer Abschluss von Dateiimport und Synchronisierung: Kategorisierung, Vertragserkennung und
 * Kontostand. Läuft auf der bereits offenen Transaktion des Aufrufers.
 */
export async function finalizeAccountImport(
  db: Database,
  { assetId, profileId, isFirstImport, currentBalanceInput, newlyInsertedIds, onProgress }: FinalizeAccountImportInput,
): Promise<{
  balanceUnconfirmed: boolean;
  balanceMismatchCents: number | null;
  pipelineResult: { categorized: number; transfersFound: number };
}> {
  onProgress?.("pipeline", 0, 1);
  // Der Bericht von PayPal kann vor der Buchung der Bank da gewesen sein.
  const linkedIds = await linkPaymentDetails(db);
  const pipelineResult = await runPipelineForTransactions([...new Set([...newlyInsertedIds, ...linkedIds])], db);
  await learnIbans(db);
  await detectRecurringPatterns(assetId, db);
  await markSavingByCategory(newlyInsertedIds, db);
  onProgress?.("pipeline", 1, 1);

  let balanceUnconfirmed = false;
  let balanceMismatchCents: number | null = null;

  if (isFirstImport) {
    if (currentBalanceInput !== null) {
      const rows = await db.select<{ oldest: string | null; total: number | null }[]>(
        "select min(booking_date) as oldest, sum(amount_cents) as total from transactions where asset_id = $1 and is_deleted = 0",
        [assetId],
      );
      await addValueHistoryEntry({
        asset_id: assetId,
        valued_at: isoDayBefore(rows[0]?.oldest ?? todayIso()),
        value_cents: currentBalanceInput - (rows[0]?.total ?? 0),
        source: "anchor",
      });
    } else {
      balanceUnconfirmed = true;
    }
  } else {
    await moveAnchorBeforeOldestTransaction(db, assetId);
    if (currentBalanceInput !== null) {
      const diff = (await computeAccountBalance(db, assetId)) - currentBalanceInput;
      if (Math.abs(diff) >= 1) balanceMismatchCents = diff;
    }
  }

  if (currentBalanceInput !== null) {
    await db.execute("update assets set last_confirmed_balance_cents = $1 where id = $2", [currentBalanceInput, assetId]);
  }
  await db.execute(
    "update assets set last_import_at = $1, import_profile_id = coalesce($2, import_profile_id) where id = $3",
    [new Date().toISOString(), profileId, assetId],
  );

  return { balanceUnconfirmed, balanceMismatchCents, pipelineResult };
}

interface AccountImportOutcome {
  rowsNew: number;
  rowsUpdated: number;
  rowsSkipped: number;
  lostMetadataCount: number;
  balanceUnconfirmed: boolean;
  balanceMismatchCents: number | null;
  newlyInsertedIds: number[];
  pipelineResult: { categorized: number; transfersFound: number };
}

/**
 * Importiert bereits geparste Zeilen für EIN Konto auf einer bereits offenen Transaktion/Connection
 * (`db`). Öffnet selbst kein eigenes BEGIN/COMMIT (CLAUDE.md Transaktions-Disziplin) – der Aufrufer
 * (runImport für Einzelkonto, runMultiAccountImport für Mehrkonten-Dateien) umschließt den kompletten
 * Durchlauf mit genau einer äußeren Transaktion.
 */
async function importAccountRows(
  db: Database,
  assetId: number,
  profileId: number | null,
  mode: ImportMode,
  currentBalanceInput: number | null,
  parsed: ParsedRow[],
  onProgress?: RunImportInput["onProgress"],
  applyAmountChanges = true,
): Promise<AccountImportOutcome> {
  let rowsNew = 0;
  let rowsUpdated = 0;
  let rowsSkipped = 0;
  let lostMetadataCount = 0;
  const newlyInsertedIds: number[] = [];

  const anchorBefore = await getAnchor(assetId);
  const isFirstImport = !anchorBefore;

  onProgress?.("saving", 0, parsed.length);

  if (mode === "replace_all") {
    const synced = await db.select<{ n: number }[]>(
      "select count(*) as n from transactions where asset_id = $1 and sync_id is not null and is_deleted = 0",
      [assetId],
    );
    if (synced[0].n > 0) {
      throw new ImportError("Dieses Konto wird direkt von der Bank aktualisiert. Wähle „Ergänzen“, damit diese Buchungen erhalten bleiben.");
    }
    interface Preserved {
      category_id: number | null;
      categorization_source: string;
      is_reviewed: 0 | 1;
      is_saving: 0 | 1;
      sparzweck_id: number | null;
      exclude_from_stats: 0 | 1;
      tag_ids: number[];
    }
    const existing = await db.select<
      {
        id: number;
        fingerprint: string;
        category_id: number | null;
        categorization_source: string;
        is_reviewed: 0 | 1;
        is_saving: 0 | 1;
        sparzweck_id: number | null;
        exclude_from_stats: 0 | 1;
      }[]
    >(
      "select id, fingerprint, category_id, categorization_source, is_reviewed, is_saving, sparzweck_id, exclude_from_stats from transactions where asset_id = $1 and source = 'import'",
      [assetId],
    );
    const preserved = new Map<string, Preserved>();
    for (const row of existing) {
      const tagRows = await db.select<{ tag_id: number }[]>(
        "select tag_id from transaction_tags where transaction_id = $1",
        [row.id],
      );
      preserved.set(row.fingerprint, { ...row, tag_ids: tagRows.map((t) => t.tag_id) });
    }

    await db.execute("delete from transactions where asset_id = $1 and source = 'import'", [assetId]);

    const matchedFingerprints = new Set<string>();
    const CHUNK = 200;
    for (let ci = 0; ci < parsed.length; ci += CHUNK) {
      const chunk = parsed.slice(ci, ci + CHUNK);
      for (const row of chunk) {
        const meta = preserved.get(row.fingerprint);
        if (meta) matchedFingerprints.add(row.fingerprint);
        const insertResult = await db.execute(
          `insert into transactions
            (asset_id, booking_date, value_date, counterparty, purpose, amount_cents, source, external_id, fingerprint, extra_fields_json, category_id, categorization_source, is_reviewed, is_saving, sparzweck_id, exclude_from_stats)
           values ($1, $2, $3, $4, $5, $6, 'import', $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            assetId,
            row.booking_date,
            row.value_date,
            row.counterparty,
            row.purpose,
            row.amount_cents,
            row.external_id,
            row.fingerprint,
            row.extra_fields_json,
            meta?.category_id ?? null,
            meta?.categorization_source ?? "none",
            meta?.is_reviewed ?? 1,
            meta?.is_saving ?? 0,
            meta?.sparzweck_id ?? null,
            meta?.exclude_from_stats ?? 0,
          ],
        );
        const newId = insertResult.lastInsertId as number;
        if (meta) {
          if (meta.tag_ids.length > 0) {
            const tagPlaceholders = meta.tag_ids.map((_, k) => `($1, $${k + 2})`).join(", ");
            await db.execute(
              `insert into transaction_tags (transaction_id, tag_id) values ${tagPlaceholders}`,
              [newId, ...meta.tag_ids],
            );
          }
        } else {
          newlyInsertedIds.push(newId);
        }
        rowsNew += 1;
      }
      onProgress?.("saving", Math.min(ci + CHUNK, parsed.length), parsed.length);
    }
    lostMetadataCount = preserved.size - matchedFingerprints.size;
  } else {
    // Upsert-Modus
    const upsertIndex = await buildUpsertIndex(db, assetId, parsed);
    const CHUNK = 200;
    for (let ci = 0; ci < parsed.length; ci += CHUNK) {
      const chunk = parsed.slice(ci, ci + CHUNK);
      for (let offset = 0; offset < chunk.length; offset += 1) {
        const row = chunk[offset];
        const linkedId = upsertIndex.linkedToSync.get(ci + offset);
        if (linkedId !== undefined) {
          // Diese Buchung kam schon über die Synchronisierung: nur die Kennung der Datei ergänzen.
          await db.execute(
            `update transactions set external_id = coalesce(external_id, $1), extra_fields_json = coalesce(extra_fields_json, $2) where id = $3`,
            [row.external_id, row.extra_fields_json, linkedId],
          );
          rowsSkipped += 1;
          continue;
        }

        let existingId: number | null = null;
        let existingRow: ExistingImportRow | null = null;
        if (row.external_id) {
          existingRow = takeByExternalId(upsertIndex.byExternalId, row);
          existingId = existingRow?.id ?? null;
        } else {
          // Jede Bestandsbuchung wird höchstens einmal vergeben: zwei gleiche Beträge beim selben
          // Empfänger am selben Tag sind zwei Buchungen, keine Dublette.
          existingId = upsertIndex.byFingerprint.get(row.fingerprint)?.shift() ?? null;
        }

        if (existingId) {
          if (row.external_id && existingRow) {
            // Betrag nur übernehmen, wenn unverändert ODER der Nutzer die Sammel-Rückfrage bestätigt
            // hat (Import-Architektur v2, 2.4) – reiner Textunterschied wird immer stillschweigend
            // übernommen, ein abweichender Betrag ohne Bestätigung bleibt unangetastet (inkl. fingerprint,
            // der den Betrag encodiert).
            const amountUnchanged = existingRow.amount_cents === row.amount_cents;
            const textChanged =
              existingRow.booking_date !== row.booking_date ||
              existingRow.value_date !== row.value_date ||
              existingRow.counterparty !== row.counterparty ||
              existingRow.purpose !== row.purpose ||
              existingRow.extra_fields_json !== row.extra_fields_json;
            const willApplyAmountChange = !amountUnchanged && applyAmountChanges;

            // Nichts hat sich tatsächlich geändert -> kein Update, kein irreführendes "N aktualisiert"
            // beim erneuten Import derselben, unveränderten Datei.
            if (textChanged || willApplyAmountChange) {
              if (amountUnchanged || applyAmountChanges) {
                await db.execute(
                  `update transactions set booking_date = $1, value_date = $2, counterparty = $3, purpose = $4, amount_cents = $5, fingerprint = $6, extra_fields_json = $7
                   where id = $8`,
                  [
                    row.booking_date,
                    row.value_date,
                    row.counterparty,
                    row.purpose,
                    row.amount_cents,
                    row.fingerprint,
                    row.extra_fields_json,
                    existingId,
                  ],
                );
              } else {
                await db.execute(
                  `update transactions set booking_date = $1, value_date = $2, counterparty = $3, purpose = $4, extra_fields_json = $5
                   where id = $6`,
                  [row.booking_date, row.value_date, row.counterparty, row.purpose, row.extra_fields_json, existingId],
                );
              }
              rowsUpdated += 1;
            }
          } else {
            rowsSkipped += 1;
          }
        } else {
          const insertResult = await db.execute(
            `insert into transactions
              (asset_id, booking_date, value_date, counterparty, purpose, amount_cents, source, external_id, fingerprint, extra_fields_json)
             values ($1, $2, $3, $4, $5, $6, 'import', $7, $8, $9)`,
            [
              assetId,
              row.booking_date,
              row.value_date,
              row.counterparty,
              row.purpose,
              row.amount_cents,
              row.external_id,
              row.fingerprint,
              row.extra_fields_json,
            ],
          );
          const newId = insertResult.lastInsertId as number;
          newlyInsertedIds.push(newId);
          rowsNew += 1;
        }
      }
      onProgress?.("saving", Math.min(ci + CHUNK, parsed.length), parsed.length);
    }
  }

  const finalized = await finalizeAccountImport(db, {
    assetId,
    profileId,
    isFirstImport,
    currentBalanceInput,
    newlyInsertedIds,
    onProgress,
  });

  return { rowsNew, rowsUpdated, rowsSkipped, lostMetadataCount, newlyInsertedIds, ...finalized };
}

export async function runImport(input: RunImportInput): Promise<RunImportResult> {
  const { onProgress } = input;

  // Phase A: Zeilen parsen (synchron, sehr schnell)
  onProgress?.("reading", 0, 1);
  const { parsed, skipped: parseSkipped, ignoredOtherAccount } = parseRows(input);
  onProgress?.("reading", 1, 1);

  try {
    // Phase B + C + D laufen als EINE Datenbank-Transaktion (CLAUDE.md Transaktions-Disziplin):
    // BEGIN ganz am Anfang, COMMIT ganz am Ende, ROLLBACK im Catch.
    const outcome = await runInTransaction((db) =>
      importAccountRows(
        db,
        input.assetId,
        input.profileId,
        input.mode,
        input.currentBalanceInput,
        parsed,
        onProgress,
        input.applyAmountChanges ?? true,
      ),
    );
    const result = outcome;

    // Phase D: Import-Protokoll (außerhalb der Transaktion – unkritisch, darf schief gehen)
    onProgress?.("finalizing", 0, 1);
    await createImportRecord({
      asset_id: input.assetId,
      profile_id: input.profileId,
      filename: input.filename,
      mode: input.mode,
      status: "success",
      rows_read: input.rows.length,
      rows_new: result.rowsNew,
      rows_updated: result.rowsUpdated,
      rows_skipped: result.rowsSkipped,
      rows_auto_categorized: result.pipelineResult.categorized,
    });
    onProgress?.("finalizing", 1, 1);

    return {
      status: "success" as const,
      rowsRead: input.rows.length,
      rowsNew: result.rowsNew,
      rowsUpdated: result.rowsUpdated,
      rowsSkipped: result.rowsSkipped,
      rowsUnusable: parseSkipped,
      rowsAutoCategorized: result.pipelineResult.categorized,
      transfersFound: result.pipelineResult.transfersFound,
      rowsIgnoredOtherAccount: ignoredOtherAccount,
      lostMetadataCount: result.lostMetadataCount,
      balanceUnconfirmed: result.balanceUnconfirmed,
      balanceMismatchCents: result.balanceMismatchCents,
    };
  } catch (e) {
    const errorMessage = e instanceof Error ? `${e.message}` : String(e);
    try {
      await createImportRecord({
        asset_id: input.assetId,
        profile_id: input.profileId,
        filename: input.filename,
        mode: input.mode,
        status: "failed",
        error_message: errorMessage,
      });
    } catch { /* Import-Protokoll-Fehler nicht weiterwerfen */ }
    return {
      status: "failed",
      rowsRead: input.rows.length,
      rowsNew: 0,
      rowsUpdated: 0,
      rowsSkipped: 0,
      rowsUnusable: 0,
      rowsAutoCategorized: 0,
      transfersFound: 0,
      rowsIgnoredOtherAccount: 0,
      lostMetadataCount: 0,
      balanceUnconfirmed: false,
      balanceMismatchCents: null,
      // Originale Fehlermeldung der DB/des Parsers, nicht generisch (CLAUDE.md Fehlermeldungen)
      errorMessage,
    };
  }
}

export interface MultiAccountImportInput {
  filename: string;
  profileId: number;
  headers: string[];
  rows: string[][];
  roleToIndex: Partial<Record<ColumnRole, number>>;
  roleByColumn?: Record<number, ColumnRole | "keep" | "ignore">;
  extractCounterpartyFromPurpose?: boolean;
  invertAmounts?: boolean;
  dateFormat: string;
  decimalFormat: "de" | "en";
  mode: ImportMode;
  /** Spaltenindex der Kontokennung (Kontoname/Kontonummer laut Bank-Export). */
  accountColumnIndex: number;
  /** Kontokennungs-Wert (aus der Datei) -> Thesarium-Konto-ID, siehe import_profile_account_map. */
  accountMap: Record<string, number>;
  /** Optional: manuell bestätigter Kontostand je Konto (nur relevant beim jeweiligen Erstimport). */
  currentBalanceInputByAsset?: Record<number, number | null>;
  /** Siehe RunImportInput.applyAmountChanges – gilt hier für alle Kontogruppen gemeinsam. */
  applyAmountChanges?: boolean;
  onProgress?: (phase: "reading" | "saving" | "pipeline" | "finalizing", done: number, total: number) => void;
}

export interface MultiAccountImportAccountResult {
  assetId: number;
  label: string;
  rowsRead: number;
  rowsNew: number;
  rowsUpdated: number;
  rowsSkipped: number;
  rowsUnusable: number;
  rowsAutoCategorized: number;
  transfersFound: number;
  balanceUnconfirmed: boolean;
  balanceMismatchCents: number | null;
}

export interface MultiAccountImportResult {
  status: "success" | "failed";
  perAccount: MultiAccountImportAccountResult[];
  rowsIgnoredUnmapped: number;
  errorMessage?: string;
}

/**
 * Importiert eine Mehrkonten-Datei (z. B. C24-Export mit mehreren Unterkonten in einer Datei) in
 * EINEM Durchlauf: Zeilen werden nach der Kontokennungs-Spalte gruppiert, jede Gruppe läuft durch
 * dieselbe Pro-Konto-Logik wie ein Einzelkonto-Import (Löschen bei "Komplett neu laden" + Einfügen +
 * Pipeline + Kontostand-Verifikation) – alles innerhalb EINER äußeren Transaktion (CLAUDE.md
 * Transaktions-Disziplin, kein verschachteltes BEGIN/COMMIT). Jede Kontogruppe erzeugt danach eine
 * eigene Zeile in `imports` mit dem jeweiligen `asset_id`.
 */
/** Wie detectAmountChanges, aber über alle Kontogruppen einer Mehrkonten-Datei hinweg. */
export async function detectAmountChangesMultiAccount(input: MultiAccountImportInput): Promise<AmountChange[]> {
  const rowsByLabel = new Map<string, string[][]>();
  for (const row of input.rows) {
    const label = (row[input.accountColumnIndex] ?? "").trim();
    const assetId = label ? input.accountMap[label] : undefined;
    if (!label || assetId === undefined) continue;
    const list = rowsByLabel.get(label) ?? [];
    list.push(row);
    rowsByLabel.set(label, list);
  }
  const allChanges: AmountChange[] = [];
  for (const [label, groupRows] of rowsByLabel) {
    const assetId = input.accountMap[label];
    const { parsed } = parseRows({
      assetId,
      filename: input.filename,
      profileId: input.profileId,
      headers: input.headers,
      rows: groupRows,
      roleToIndex: input.roleToIndex,
      roleByColumn: input.roleByColumn,
      extractCounterpartyFromPurpose: input.extractCounterpartyFromPurpose,
      invertAmounts: input.invertAmounts,
      dateFormat: input.dateFormat,
      decimalFormat: input.decimalFormat,
      mode: input.mode,
      currentBalanceInput: null,
    });
    allChanges.push(...(await detectAmountChanges(assetId, parsed)));
  }
  return allChanges;
}

export async function runMultiAccountImport(input: MultiAccountImportInput): Promise<MultiAccountImportResult> {
  const { onProgress } = input;

  const rowsByLabel = new Map<string, string[][]>();
  let rowsIgnoredUnmapped = 0;
  for (const row of input.rows) {
    const label = (row[input.accountColumnIndex] ?? "").trim();
    const assetId = label ? input.accountMap[label] : undefined;
    if (!label || assetId === undefined) {
      rowsIgnoredUnmapped += 1;
      continue;
    }
    const list = rowsByLabel.get(label) ?? [];
    list.push(row);
    rowsByLabel.set(label, list);
  }

  const groups = [...rowsByLabel.entries()];
  const perAccount: MultiAccountImportAccountResult[] = [];

  try {
    await runInTransaction(async (db) => {
      for (const [label, groupRows] of groups) {
        const assetId = input.accountMap[label];
        const { parsed, skipped } = parseRows({
          assetId,
          filename: input.filename,
          profileId: input.profileId,
          headers: input.headers,
          rows: groupRows,
          roleToIndex: input.roleToIndex,
          roleByColumn: input.roleByColumn,
          extractCounterpartyFromPurpose: input.extractCounterpartyFromPurpose,
      invertAmounts: input.invertAmounts,
          dateFormat: input.dateFormat,
          decimalFormat: input.decimalFormat,
          mode: input.mode,
          currentBalanceInput: null,
        });
        const currentBalanceInput = input.currentBalanceInputByAsset?.[assetId] ?? null;
        const outcome = await importAccountRows(
          db,
          assetId,
          input.profileId,
          input.mode,
          currentBalanceInput,
          parsed,
          onProgress,
          input.applyAmountChanges ?? true,
        );
        perAccount.push({
          assetId,
          label,
          rowsRead: groupRows.length,
          rowsNew: outcome.rowsNew,
          rowsUpdated: outcome.rowsUpdated,
          rowsSkipped: outcome.rowsSkipped,
          rowsUnusable: skipped,
          rowsAutoCategorized: outcome.pipelineResult.categorized,
          transfersFound: outcome.pipelineResult.transfersFound,
          balanceUnconfirmed: outcome.balanceUnconfirmed,
          balanceMismatchCents: outcome.balanceMismatchCents,
        });
      }
    });

    onProgress?.("finalizing", 0, 1);
    for (const acc of perAccount) {
      await createImportRecord({
        asset_id: acc.assetId,
        profile_id: input.profileId,
        filename: input.filename,
        mode: input.mode,
        status: "success",
        rows_read: acc.rowsRead,
        rows_new: acc.rowsNew,
        rows_updated: acc.rowsUpdated,
        rows_skipped: acc.rowsSkipped,
        rows_auto_categorized: acc.rowsAutoCategorized,
      });
    }
    onProgress?.("finalizing", 1, 1);

    return { status: "success", perAccount, rowsIgnoredUnmapped };
  } catch (e) {
    const errorMessage = e instanceof Error ? `${e.message}` : String(e);
    for (const assetId of new Set(Object.values(input.accountMap))) {
      try {
        await createImportRecord({
          asset_id: assetId,
          profile_id: input.profileId,
          filename: input.filename,
          mode: input.mode,
          status: "failed",
          error_message: errorMessage,
        });
      } catch { /* Import-Protokoll-Fehler nicht weiterwerfen */ }
    }
    return { status: "failed", perAccount: [], rowsIgnoredUnmapped, errorMessage };
  }
}

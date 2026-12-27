import { getDb, runInTransaction } from "@/db/client";
import { depotFingerprint } from "@/db/repositories/depotTransactions";
import {
  findTargetBySignature,
  saveImportFile,
  type ImportFileKey,
  type ImportFileReason,
  type ImportFileResult,
} from "@/db/repositories/importFiles";
import { listAccountMapForProfile } from "@/db/repositories/importProfiles";
import { getSetting } from "@/db/repositories/settings";
import type { AccountType } from "@/db/types";
import { todayIso } from "@/lib/dates";
import { isDepotFile } from "@/lib/import/depotCsv";
import { amountsAreInverted, describeSource, readFormat, toRoleIndex, type FileFormat } from "@/lib/import/fileFormat";
import { computeHeaderFingerprint } from "@/lib/import/fingerprint";
import { normalizeHeader } from "@/lib/import/heuristics";
import { detectHeaderRowIndex, parseRawGrid } from "@/lib/import/parseFile";
import { FileTooLargeError } from "@/lib/import/workbookLimits";
import { isPaypalReport, readPaypalReport } from "@/lib/import/paypalReport";
import { readBrokerFiles, type BrokerImport } from "@/lib/import/readBrokerFiles";
import {
  detectAmountChanges,
  detectAmountChangesMultiAccount,
  detectBankAccountLabels,
  parseRows,
  runImport,
  runMultiAccountImport,
} from "@/lib/import/runImport";
import { isTradeRepublicExport } from "@/lib/import/tradeRepublicCsv";
import { applyCashSync } from "@/lib/sync/applyCashSync";
import { cleanIban, ibansIn, saveOwnIban } from "@/lib/ownIban";
import { hasPaypalBookings, linkPaymentDetails, savePaymentDetails } from "@/lib/paymentDetails";
import { runPipelineForTransactions } from "@/lib/pipeline";
import { applyDepotSync } from "@/lib/sync/applyDepotSync";

/**
 * Liest eine Datei ohne Rückfrage ein, wenn Aufbau und Konto eindeutig sind. Sonst wartet sie auf den
 * Nutzer: Lieber einmal nachfragen als Buchungen im falschen Konto. Gleiche Spalten allein genügen nicht.
 * Im Importordner kann auch eine Datei liegen, die jemand anderes gemacht hat.
 */

interface Account {
  id: number;
  account_type: AccountType | null;
  iban: string | null;
}

/** `sure`: Die Datei nennt die IBAN des Kontos oder Buchungen, die dort schon stehen. Sonst ist es nur eine Vermutung. */
interface Match<T> {
  target: T;
  sure: boolean;
}

const NOTHING: Omit<ImportFileResult, "status" | "reason"> = { kind: null, signature: null, assetId: null, cashAssetId: null, rowsNew: 0, rowsKnown: 0 };

export async function importFile(file: File): Promise<ImportFileResult> {
  const failed = (reason: ImportFileReason): ImportFileResult => ({ ...NOTHING, status: "failed", reason });
  if (/\.pdf$/i.test(file.name)) return failed("pdf");
  if (file.size === 0) return failed("empty");
  const raw = await parseRawGrid(file);
  if ((raw.delimiter && raw.grid[0] && isTradeRepublicExport(raw.grid[0])) || isDepotFile(raw.grid)) return importDepotFile(file, raw.grid);

  const headerRow = detectHeaderRowIndex(raw.grid);
  const format = headerRow === null ? null : await readFormat(raw, headerRow);
  if (!format?.certain) return { ...NOTHING, status: "waiting", reason: "columns", kind: "account" };
  if (format.file.rows.length === 0) return failed("empty");
  const paypal = isPaypalReport(format.file.headers) ? await addPaypalNames(format) : null;
  if (paypal) return paypal;
  return importStatement(file, format, ownIbansOf(file.name, raw.grid, format));
}

/**
 * Der Bericht von PayPal nennt die Läden zu den PayPal-Buchungen der Bank. Führt der Nutzer PayPal als eigenes
 * Konto oder zahlt es nicht über ein Bankkonto, das Thesarium kennt, ist es ein Kontoauszug wie jeder andere (null).
 */
async function addPaypalNames(format: FileFormat): Promise<ImportFileResult | null> {
  const signature = computeHeaderFingerprint(format.file.headers);
  if (!(await hasPaypalBookings()) || (await findAccount(format, signature, [])) || (await hasPaypalAccount(signature))) return null;
  const details = readPaypalReport(format.file, await getSetting("currency"));
  if (details.length === 0) return null;
  const linked = await runInTransaction(async (db) => {
    await savePaymentDetails(db, details);
    const ids = await linkPaymentDetails(db);
    await runPipelineForTransactions(ids, db);
    return ids.length;
  });
  return { ...NOTHING, status: "imported", reason: "paypal", kind: "account", signature, rowsKnown: linked };
}

/** Auch wenn offen ist, zu welchem Konto die Datei gehört: Gibt es eins für PayPal, fragt Thesarium lieber nach. */
async function hasPaypalAccount(signature: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ n: number }[]>(
    `select count(*) as n from assets where kind = 'account' and is_deleted = 0 and is_archived = 0
       and (lower(name) like '%paypal%' or id in (select asset_id from file_history where signature = $1 and status = 'imported'))`,
    [signature],
  );
  return rows[0].n > 0;
}

/** Wer unter „PayPal“ eine Datei wählt: Läden nachtragen. Sonst null, dann wird daraus ein eigenes Konto. */
export async function importPaypalReport(file: File, key: ImportFileKey): Promise<ImportFileResult | null> {
  const raw = await parseRawGrid(file);
  const headerRow = detectHeaderRowIndex(raw.grid);
  const format = headerRow === null ? null : await readFormat(raw, headerRow);
  const result = format?.certain && isPaypalReport(format.file.headers) ? await addPaypalNames(format) : null;
  if (result) await saveImportFile(key, result);
  return result;
}

/** Liest ein und hält das Ergebnis im Verlauf fest. */
export async function importAndRecord(file: File, key: ImportFileKey): Promise<ImportFileResult> {
  let result: ImportFileResult;
  try {
    result = await importFile(file);
  } catch (e) {
    console.warn("[Import] Datei nicht lesbar", e);
    result = { ...NOTHING, status: "failed", reason: e instanceof FileTooLargeError ? "size" : "error" };
  }
  // Von Hand gewählte Dateien klären sich sofort im Fenster, sie sollen nicht als offen stehen bleiben.
  if (key.folder !== "manual" || result.status !== "waiting") await saveImportFile(key, result);
  return result;
}

// --- Kontoauszug ----------------------------------------------------------------------

async function importStatement(file: File, format: FileFormat, ibans: string[]): Promise<ImportFileResult> {
  const signature = computeHeaderFingerprint(format.file.headers);
  const waiting = (reason: ImportFileReason): ImportFileResult => ({ ...NOTHING, status: "waiting", reason, kind: "account", signature });
  const roleToIndex = toRoleIndex(format.roles);
  const source = (inverted: boolean) => ({ ...describeSource(format, file.name, inverted), mode: "upsert" as const });

  const labels = detectBankAccountLabels(format.file.rows, roleToIndex);
  if (labels.length > 1) {
    if (format.profileId === null || roleToIndex.bank_account_label === undefined) return waiting("account");
    const known = await listAccountMapForProfile(format.profileId);
    const accountMap = Object.fromEntries(known.map((m) => [m.source_value, m.asset_id]));
    if (labels.some((label) => accountMap[label] === undefined)) return waiting("account");
    const input = { ...source(amountsAreInverted(format, false)), profileId: format.profileId, accountColumnIndex: roleToIndex.bank_account_label, accountMap };
    if ((await detectAmountChangesMultiAccount(input)).length > 0) return waiting("changed");
    const result = await runMultiAccountImport(input);
    if (result.status === "failed") throw new Error(result.errorMessage);
    const sum = (pick: (a: (typeof result.perAccount)[number]) => number) => result.perAccount.reduce((total, a) => total + pick(a), 0);
    return { ...NOTHING, status: "imported", reason: null, kind: "account", signature, assetId: result.perAccount[0]?.assetId ?? null, rowsNew: sum((a) => a.rowsNew), rowsKnown: sum((a) => a.rowsSkipped + a.rowsUpdated) };
  }

  const match = await findAccount(format, signature, ibans);
  if (!match?.sure) return waiting("account");
  const account = match.target;
  const input = { ...source(amountsAreInverted(format, account.account_type === "kreditkarte")), assetId: account.id };
  const { parsed } = parseRows({ ...input, currentBalanceInput: null });
  if ((await detectAmountChanges(account.id, parsed)).length > 0) return waiting("changed");
  const newest = parsed.reduce((max, row) => (row.booking_date > max ? row.booking_date : max), "");
  // Der Kontostand aus einem älteren Auszug sagt nichts über heute.
  const balance = format.balanceHint && !(await hasNewerBookings(account.id, newest)) ? format.balanceHint.cents : null;
  const result = await runImport({ ...input, currentBalanceInput: balance });
  if (result.status === "failed") throw new Error(result.errorMessage);
  if (ibans.length === 1) await saveOwnIban(await getDb(), account.id, ibans[0]);
  return { ...NOTHING, status: "imported", reason: null, kind: "account", signature, assetId: account.id, rowsNew: result.rowsNew, rowsKnown: result.rowsSkipped + result.rowsUpdated };
}

/** Manche Banken nennen das eigene Konto in jeder Zeile. */
const OWN_IBAN_COLUMNS = ["auftragskonto", "iban auftragskonto", "bezeichnung auftragskonto", "iban des auftragskontos", "eigene iban"];

/** Eigene IBANs, die eine Datei nennt: im Namen, über der Tabelle oder in einer eigenen Spalte. */
export function ownIbansOf(filename: string, grid: string[][], format: FileFormat): string[] {
  const headerRow = detectHeaderRowIndex(grid) ?? 0;
  const column = format.file.headers.findIndex((h) => OWN_IBAN_COLUMNS.includes(normalizeHeader(h)));
  return ibansIn([filename, ...grid.slice(0, headerRow).flat(), ...(column === -1 ? [] : [format.file.rows[0]?.[column] ?? ""])]);
}

/** Das Konto, das bei einer Rückfrage schon ausgewählt ist. */
export async function suggestAccount(filename: string, grid: string[][], format: FileFormat): Promise<number | null> {
  return (await findAccount(format, computeHeaderFingerprint(format.file.headers), ownIbansOf(filename, grid, format)))?.target.id ?? null;
}

/** Sucht das Konto zur Datei: erst über die IBAN, dann über schon bekannte Buchungen, dann über frühere Dateien. */
async function findAccount(format: FileFormat, signature: string, ibans: string[]): Promise<Match<Account> | null> {
  const db = await getDb();
  const rows = await db.select<(Account & { account_identifier: string | null })[]>(
    "select id, account_type, iban, account_identifier from assets where kind = 'account' and coalesce(account_type, '') != 'depot' and is_deleted = 0 and is_archived = 0",
  );
  const accounts = rows.map((a) => ({ id: a.id, account_type: a.account_type, iban: a.account_identifier || a.iban ? cleanIban(a.account_identifier ?? a.iban ?? "") : null }));
  const byIban = accounts.filter((a) => a.iban !== null && ibans.includes(a.iban));
  if (byIban.length === 1) return { target: byIban[0], sure: true };
  // Nennt die Datei eine fremde IBAN, scheiden Konten mit einer anderen aus.
  const possible = ibans.length > 0 ? accounts.filter((a) => a.iban === null) : accounts;

  const overlaps: { account: Account; count: number }[] = [];
  let rowCount = 0;
  for (const isCreditCard of [false, true]) {
    const group = possible.filter((a) => (a.account_type === "kreditkarte") === isCreditCard);
    if (group.length === 0) continue;
    const { parsed } = parseRows({ ...describeSource(format, "", amountsAreInverted(format, isCreditCard)), assetId: 0, mode: "upsert", currentBalanceInput: null });
    const fingerprints = [...new Set(parsed.map((r) => r.fingerprint))].slice(0, 500);
    rowCount = fingerprints.length;
    if (rowCount === 0) continue;
    const found = await db.select<{ asset_id: number; count: number }[]>(
      `select asset_id, count(distinct fingerprint) as count from transactions where fingerprint in (${fingerprints.map((_, i) => `$${i + 1}`).join(", ")}) group by asset_id`,
      fingerprints,
    );
    for (const { asset_id, count } of found) {
      const account = group.find((a) => a.id === asset_id);
      if (account) overlaps.push({ account, count });
    }
  }
  overlaps.sort((a, b) => b.count - a.count);
  const [best, second] = overlaps;
  if (best && best.count >= Math.min(3, rowCount) && best.count >= 2 * (second?.count ?? 0)) return { target: best.account, sure: true };

  const earlier = await findTargetBySignature(signature);
  const target = possible.find((a) => a.id === earlier?.assetId);
  return target ? { target, sure: false } : null;
}

async function hasNewerBookings(assetId: number, date: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ n: number }[]>("select count(*) as n from transactions where asset_id = $1 and is_deleted = 0 and booking_date > $2", [assetId, date]);
  return rows[0].n > 0;
}

// --- Depotdatei -------------------------------------------------------------------------

/** Kopfzeile oder, falls davor noch Titelzeilen stehen, die breiteste der ersten Zeilen. */
export function depotSignature(grid: string[][]): string {
  const widest = grid.slice(0, 40).reduce((best, row) => (row.length > best.length ? row : best), grid[0] ?? []);
  return computeHeaderFingerprint(widest);
}

async function importDepotFile(file: File, grid: string[][]): Promise<ImportFileResult> {
  const signature = depotSignature(grid);
  const data = await readBrokerFiles([file]);
  if (data.depot.length + data.cash.length === 0) return { ...NOTHING, status: "failed", reason: "empty", kind: "depot", signature };
  const match = await findDepot(data, signature);
  if (!match?.sure) return { ...NOTHING, status: "waiting", reason: "account", kind: "depot", signature };
  const { target } = match;
  const { rowsNew, rowsKnown } = await applyBrokerImport(data, target, null);
  return { ...NOTHING, status: "imported", reason: null, kind: "depot", signature, assetId: target.depotId ?? target.cashId, cashAssetId: target.cashId, rowsNew, rowsKnown };
}

interface DepotTarget {
  depotId: number | null;
  cashId: number | null;
}

/** Schreibt eine Depotdatei in bestehende Konten, samt Verrechnungskonto. */
export function applyBrokerImport(data: BrokerImport, target: DepotTarget, balanceCents: number | null): Promise<{ rowsNew: number; rowsKnown: number }> {
  return runInTransaction(async (db) => {
    let rowsNew = 0;
    let rowsKnown = 0;
    if (data.cash.length > 0 && target.cashId !== null) {
      const cash = await applyCashSync(target.cashId, data.cash, balanceCents === null ? null : { cents: balanceCents, date: todayIso() }, db);
      rowsNew += cash.rowsNew;
      rowsKnown += cash.rowsKnown;
    }
    if (data.depot.length > 0 && target.depotId !== null) {
      const depot = await applyDepotSync(target.depotId, { positions: null, transactions: data.depot }, "import", db);
      rowsNew += depot.transactionsNew;
      rowsKnown += depot.transactionsKnown;
    }
    return { rowsNew, rowsKnown };
  });
}

/** Depot und Verrechnungskonto, die bei einer Rückfrage schon ausgewählt sind. */
export async function suggestDepot(data: BrokerImport, grid: string[][]): Promise<DepotTarget | null> {
  return (await findDepot(data, depotSignature(grid)))?.target ?? null;
}

/** Das Depot, in dem Buchungen aus der Datei schon stehen, sonst das aus früheren Dateien dieser Art. */
async function findDepot(data: BrokerImport, signature: string): Promise<Match<DepotTarget> | null> {
  const db = await getDb();
  const best = async (sql: string, ids: string[]): Promise<number | null> => {
    const known = ids.slice(0, 500);
    if (known.length === 0) return null;
    const rows = await db.select<{ asset_id: number; count: number }[]>(sql.split("$ids").join(known.map((_, i) => `$${i + 1}`).join(", ")), known);
    return rows[0] && rows[0].count >= 2 * (rows[1]?.count ?? 0) ? rows[0].asset_id : null;
  };
  const byDepotContent = await best(
    `select t.asset_id, count(*) as count from depot_transactions t join assets a on a.id = t.asset_id and a.is_deleted = 0
     where t.external_id in ($ids) or t.fingerprint in ($ids) group by t.asset_id order by count desc`,
    data.depot.flatMap((tx) => [
      ...(tx.externalId ? [tx.externalId] : []),
      depotFingerprint({
        asset_id: 0, trade_date: tx.date, type: tx.type, isin: tx.isin, name: tx.name, shares: tx.shares, amount_cents: tx.amountCents,
        fee_cents: tx.feeCents, tax_cents: tx.taxCents, currency: tx.currency, external_id: tx.externalId,
      }),
    ]),
  );
  const byCashContent = await best(
    `select t.asset_id, count(*) as count from transactions t join assets a on a.id = t.asset_id and a.is_deleted = 0
     where t.sync_id in ($ids) group by t.asset_id order by count desc`,
    data.cash.flatMap((tx) => (tx.syncId ? [tx.syncId] : [])),
  );
  const earlier = await findTargetBySignature(signature);
  const target = { depotId: byDepotContent ?? earlier?.assetId ?? null, cashId: byCashContent ?? earlier?.cashAssetId ?? null };
  if (data.depot.length > 0 && target.depotId === null) return null;
  if (data.cash.length > 0 && target.cashId === null) return null;
  // Kennt Thesarium nur eine Hälfte, gehört die andere sicher dazu, wenn beide schon einmal zusammen kamen.
  const together = earlier !== null && target.depotId === earlier.assetId && target.cashId === earlier.cashAssetId;
  const depotSure = data.depot.length === 0 || byDepotContent !== null || (byCashContent !== null && together);
  const cashSure = data.cash.length === 0 || byCashContent !== null || (byDepotContent !== null && together);
  return { target, sure: depotSure && cashSure };
}

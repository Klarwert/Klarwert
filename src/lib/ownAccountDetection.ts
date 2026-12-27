import type Database from "@tauri-apps/plugin-sql";
import { cleanIban, isValidIban } from "@/lib/ownIban";
import { isFullName, isOwnName, type NameCount } from "@/lib/ownTransfers";

/** Kontonummern auf den eigenen Namen, zu denen es in Thesarium noch kein Konto gibt. */

/** Eine einzelne Überweisung kann ein Zufall sein, etwa eine Rückzahlung an eine gleichnamige Person. */
const MIN_BOOKINGS = 2;

export interface CandidateBooking {
  id: number;
  booking_date: string;
  counterparty: string;
  purpose: string | null;
  amount_cents: number;
  account: string;
}

export interface OwnAccountCandidate {
  iban: string;
  /** So steht der Name am häufigsten auf dem Kontoauszug */
  name: string;
  /** Neueste zuerst */
  bookings: CandidateBooking[];
}

export async function listOwnNames(db: Database): Promise<string[]> {
  const rows = await db.select<{ name: string }[]>(
    "select name from persons where is_active = 1 union select pa.alias from person_aliases pa join persons p on p.id = pa.person_id where p.is_active = 1",
  );
  return rows.map((r) => r.name);
}

/** Alle Empfänger und Absender mit der Zahl ihrer Buchungen */
export async function listCounterparties(db: Database): Promise<NameCount[]> {
  return db.select<NameCount[]>(
    "select counterparty as name, count(*) as count from transactions where is_deleted = 0 and depot_kind is null group by counterparty",
  );
}

/** Ohne vollen Namen fallen Überweisungen an sich selbst nicht auf. Wichtig wird das ab dem zweiten Konto. */
export async function needsFullName(db: Database): Promise<boolean> {
  const rows = await db.select<{ n: number }[]>("select count(*) as n from assets where kind = 'account' and is_deleted = 0 and is_archived = 0 and id in (select asset_id from transactions where is_deleted = 0)");
  return rows[0].n >= 2 && !(await listOwnNames(db)).some(isFullName);
}

export async function listOwnAccountCandidates(db: Database): Promise<OwnAccountCandidate[]> {
  const names = await listOwnNames(db);
  const known = await db.select<{ iban: string }[]>(
    `select iban from dismissed_own_ibans
     union select coalesce(nullif(account_identifier, ''), iban) from assets where is_deleted = 0 and coalesce(nullif(account_identifier, ''), iban, '') != ''`,
  );
  const settled = new Set(known.map((r) => cleanIban(r.iban)));
  const rows = await db.select<(CandidateBooking & { extra_fields_json: string })[]>(
    `select t.id, t.booking_date, t.counterparty, t.purpose, t.amount_cents, t.extra_fields_json, a.name as account
     from transactions t join assets a on a.id = t.asset_id
     where t.is_deleted = 0 and t.transfer_pair_id is null and t.extra_fields_json like '%recipient_iban%'
     order by t.booking_date desc, t.id desc`,
  );

  const byIban = new Map<string, CandidateBooking[]>();
  for (const { extra_fields_json, ...booking } of rows) {
    const iban = ibanOf(extra_fields_json);
    if (!iban || settled.has(iban) || !isOwnName(booking.counterparty, names)) continue;
    byIban.set(iban, [...(byIban.get(iban) ?? []), booking]);
  }
  return [...byIban]
    .filter(([iban, bookings]) => bookings.length >= MIN_BOOKINGS && isValidIban(iban))
    .map(([iban, bookings]) => ({ iban, name: mostFrequent(bookings.map((b) => b.counterparty)), bookings }))
    .sort((a, b) => b.bookings.length - a.bookings.length);
}

function ibanOf(json: string): string | null {
  try {
    const { recipient_iban } = JSON.parse(json) as { recipient_iban?: unknown };
    return typeof recipient_iban === "string" && recipient_iban ? cleanIban(recipient_iban) : null;
  } catch {
    return null;
  }
}

function mostFrequent(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

/** „Nicht meins“: danach nicht wieder fragen. */
export async function dismissOwnAccount(iban: string, db: Database): Promise<void> {
  await db.execute("insert or ignore into dismissed_own_ibans (iban) values ($1)", [cleanIban(iban)]);
}

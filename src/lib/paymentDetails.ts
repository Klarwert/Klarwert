import type Database from "@tauri-apps/plugin-sql";
import { getDb } from "@/db/client";
import { calculateSimilarity, containsName, extractMerchantFromPaymentProvider, normalizeCounterparty, toWords } from "@/lib/merchant-match";
import { addDays } from "@/lib/portfolio/performance";

/**
 * Auf dem Bankkonto steht oft nur „PayPal“. Der Aktivitätsbericht von PayPal nennt den Laden. Thesarium
 * merkt sich seine Zahlungen und trägt den Namen bei der Buchung der Bank nach. Eigene Buchungen
 * entstehen daraus nicht, das Geld wäre sonst zweimal ausgegeben.
 */

export interface PaymentDetail {
  /** Transaktionscode des Bezahldienstes */
  code: string;
  paidOn: string;
  amountCents: number;
  name: string;
  item: string | null;
}

/** So lange nach dem Kauf bucht die Bank höchstens ab. */
const MAX_DAYS = 10;

const OPEN_BOOKINGS = "is_deleted = 0 and is_transfer = 0 and depot_kind is null and lower(counterparty) like '%paypal%'";

/** Gibt es auf den Bankkonten Buchungen über PayPal? Nur dann hilft der Bericht. */
export async function hasPaypalBookings(): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ n: number }[]>(`select count(*) as n from transactions where ${OPEN_BOOKINGS}`);
  return rows[0].n > 0;
}

export async function savePaymentDetails(db: Database, details: PaymentDetail[]): Promise<void> {
  for (const d of details) {
    await db.execute("insert or ignore into payment_details (provider, code, paid_on, amount_cents, name, item) values ('paypal', $1, $2, $3, $4, $5)", [d.code, d.paidOn, d.amountCents, d.name, d.item]);
  }
}

interface OpenDetail {
  id: number;
  paid_on: string;
  amount_cents: number;
  name: string;
}

interface OpenBooking {
  id: number;
  booking_date: string;
  amount_cents: number;
  counterparty: string;
  purpose: string | null;
}

/** Verbindet Zahlungen mit den Buchungen der Bank und liefert, welche jetzt ihren Händler kennen. */
export async function linkPaymentDetails(db: Database): Promise<number[]> {
  const details = await db.select<OpenDetail[]>("select id, paid_on, amount_cents, name from payment_details where transaction_id is null order by paid_on, id");
  if (details.length === 0) return [];
  const bookings = await db.select<OpenBooking[]>(
    `select id, booking_date, amount_cents, counterparty, purpose from transactions
     where ${OPEN_BOOKINGS} and real_payee is null and id not in (select transaction_id from payment_details where transaction_id is not null) order by booking_date, id`,
  );
  const pairs = pairPayments(details, bookings);
  for (const [detail, booking] of pairs) {
    await db.execute("update payment_details set transaction_id = $1 where id = $2", [booking.id, detail.id]);
    await db.execute("update transactions set real_payee = $1 where id = $2", [detail.name, booking.id]);
  }
  return pairs.map(([, booking]) => booking.id);
}

/** Beide Listen nach Datum sortiert. Betrag und Zeitraum müssen passen, nennt die Bank den Laden, auch der Name. */
export function pairPayments<D extends Omit<OpenDetail, "id">, B extends Omit<OpenBooking, "id">>(details: D[], bookings: B[]): [D, B][] {
  const byAmount = new Map<number, D[]>();
  for (const detail of details) byAmount.set(detail.amount_cents, [...(byAmount.get(detail.amount_cents) ?? []), detail]);
  const used = new Set<D>();
  const pairs: [D, B][] = [];
  const known = bookings.map((booking) => ({ booking, shop: extractMerchantFromPaymentProvider(booking).merchantName }));
  // Wo die Bank den Laden nennt, ist die Zuordnung sicher. Die übrigen gehen der Reihe nach.
  for (const { booking, shop } of [...known.filter((k) => k.shop), ...known.filter((k) => !k.shop)]) {
    const detail = byAmount
      .get(booking.amount_cents)
      ?.find((d) => !used.has(d) && booking.booking_date >= addDays(d.paid_on, -1) && booking.booking_date <= addDays(d.paid_on, MAX_DAYS) && (shop === null || isSameShop(shop, d.name)));
    if (!detail) continue;
    used.add(detail);
    pairs.push([detail, booking]);
  }
  return pairs;
}

function isSameShop(a: string, b: string): boolean {
  const [first, second] = [toWords(normalizeCounterparty(a)), toWords(normalizeCounterparty(b))];
  return containsName(first, second) || containsName(second, first) || calculateSimilarity(a, b) >= 0.6;
}

/** Was zu dieser Buchung im Bericht steht */
export async function getPaymentItem(transactionId: number): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select<{ item: string | null }[]>("select item from payment_details where transaction_id = $1 limit 1", [transactionId]);
  return rows[0]?.item ?? null;
}

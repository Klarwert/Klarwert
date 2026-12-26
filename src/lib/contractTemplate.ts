import { getDb } from "@/db/client";
import type { ContractInterval } from "@/db/types";
import { bookingsLike, contractAmount, intervalOf, senderOf } from "@/lib/contractPatterns";
import { isPaymentProvider, realCounterparty } from "@/lib/merchant-match";
import { payeeName } from "@/lib/payeeName";
import { suggestCategory } from "@/lib/pipeline/suggest-category";

export interface ContractTemplate {
  name: string;
  interval: ContractInterval;
  amountCents: number;
  /** Der Betrag ändert sich von Mal zu Mal, der Absender bleibt. */
  varies: boolean;
  categoryId: number | null;
  /** Alle Buchungen, die zum Vertrag gehören, die gewählten eingeschlossen */
  transactionIds: number[];
}

interface Row {
  id: number;
  asset_id: number;
  booking_date: string;
  amount_cents: number;
  counterparty: string;
  purpose: string | null;
  real_payee: string | null;
  category_id: number | null;
}

const COLUMNS = "id, asset_id, booking_date, amount_cents, counterparty, purpose, real_payee, category_id";

/**
 * Füllt einen neuen Vertrag aus Buchungen aus. Bei einer einzelnen kommen die übrigen desselben Absenders dazu,
 * wenn sie zusammenpassen. Mehrere hat der Nutzer selbst ausgesucht, dabei bleibt es.
 */
export async function contractTemplate(ids: number[]): Promise<ContractTemplate | null> {
  const db = await getDb();
  const chosen = await db.select<Row[]>(
    `select ${COLUMNS} from transactions where is_deleted = 0 and id in (${ids.map((_, i) => `$${i + 1}`).join(", ")}) order by booking_date desc, id desc`,
    ids,
  );
  if (chosen.length === 0) return null;
  const [latest] = chosen;

  let bookings = chosen;
  if (chosen.length === 1) {
    const open = await db.select<Row[]>(
      `select ${COLUMNS} from transactions
       where is_deleted = 0 and contract_id is null and is_transfer = 0 and depot_kind is null and id != $1 and (amount_cents > 0) = ($2 > 0)`,
      [latest.id, latest.amount_cents],
    );
    const sender = senderOf(latest);
    // Steht nur „PayPal“ da, gehört höchstens derselbe Betrag zusammen.
    const isAnyShop = isPaymentProvider(realCounterparty(latest));
    bookings = bookingsLike(latest, [latest, ...open.filter((row) => senderOf(row) === sender && (!isAnyShop || row.amount_cents === latest.amount_cents))]);
  }

  const { cents, varies } = contractAmount(bookings);
  return {
    name: payeeName(realCounterparty(latest)),
    // Eine Buchung allein hat noch keinen Rhythmus. Die meisten Verträge laufen monatlich.
    interval: bookings.length === 1 ? "monthly" : intervalOf(bookings.map((b) => b.booking_date)),
    amountCents: cents,
    varies,
    categoryId: latest.category_id ?? bookings.find((b) => b.category_id !== null)?.category_id ?? (await suggestCategory(latest, db)),
    transactionIds: bookings.map((b) => b.id),
  };
}

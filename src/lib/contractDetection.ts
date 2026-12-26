import { getDb } from "@/db/client";
import Database from "@tauri-apps/plugin-sql";
import type { ContractInterval } from "@/db/types";
import { amountsConsistent, intervalOf, tokenOverlap } from "@/lib/contractPatterns";
import { payeeName } from "@/lib/payeeName";
import { suggestCategory } from "@/lib/pipeline/suggest-category";
import { normalizeString as normalize } from "@/lib/stringNormalization";

interface Candidate {
  id: number;
  booking_date: string;
  amount_cents: number;
  counterparty: string;
  purpose: string | null;
  category_id: number | null;
  asset_id: number;
}

/** Umbuchungen, Depotbuchungen und Geld fürs Depot: eigenes Geld, das nur den Platz wechselt */
const OWN_MONEY = `is_transfer = 1 or depot_kind is not null or (is_saving = 1 and category_id in (
  select id from categories where template_key in ('sparen_anlegen.wertpapieranlage', 'sparen_anlegen.festgeld_tagesgeld_sparkonto')))`;

/** Wer hier zweimal gleich viel ausgibt, hat noch keinen Vertrag. */
const EVERYDAY_SHOPPING = `(select id from categories where template_key in ('lebenshaltung.lebensmittel_getraenke', 'lebenshaltung.drogerie',
  'lebenshaltung.haushaltsbedarf', 'freizeit_hobbies_soziales.restaurant_cafe_bar', 'mobilitaet.tanken', 'wohnen.heimwerken_garten',
  'gesundheit_wellness.arznei_heilmittel'))`;

/** Zweimal derselbe Betrag ohne festen Abstand ist meist Zufall. */
const MIN_IRREGULAR = 3;

/** Entfernt von selbst erkannte Verträge, die in Wahrheit eigenes Geld oder Einkäufe sind. Bestätigte bleiben. */
export async function removeWrongContracts(db: Database): Promise<number> {
  const linked = (table: string, column: string) => `exists (select 1 from transactions where ${column} = ${table}.id and is_deleted = 0)
    and not exists (select 1 from transactions where ${column} = ${table}.id and is_deleted = 0 and not (${OWN_MONEY}))`;
  const contracts = await db.select<{ id: number }[]>(
    `select id from contracts where is_deleted = 0 and coalesce(detection_method, 'auto') = 'auto' and status not in ('confirmed', 'paused')
       and id not in (select source_contract_id from rules where source_contract_id is not null and is_deleted = 0)
       and (coalesce(category_id, 0) in ${EVERYDAY_SHOPPING} or ${linked("contracts", "contract_id")})`,
  );
  for (const { id } of contracts) {
    await db.execute("update contracts set is_deleted = 1 where id = $1", [id]);
    await db.execute(
      "update transactions set contract_id = null, categorization_source = case when categorization_source = 'contract' then 'none' else categorization_source end where contract_id = $1",
      [id],
    );
  }
  const payments = await db.select<{ id: number }[]>(
    `select id from recurring_payments where is_deleted = 0 and is_dismissed = 0 and (coalesce(category_id, 0) in ${EVERYDAY_SHOPPING} or (${linked("recurring_payments", "recurring_payment_id")})
       or (select count(*) from transactions where recurring_payment_id = recurring_payments.id and is_deleted = 0) < ${MIN_IRREGULAR})`,
  );
  for (const { id } of payments) {
    await db.execute("update recurring_payments set is_deleted = 1 where id = $1", [id]);
    await db.execute("update transactions set recurring_payment_id = null where recurring_payment_id = $1", [id]);
  }
  return contracts.length + payments.length;
}

/**
 * Erkennt neue Verträge/wiederkehrende Zahlungen aus noch nicht zugeordneten Transaktionen
 * eines Kontos und prüft bestehende Verträge auf Preisänderung/Beendigung (Product Spec 4.4).
 *
 * @param assetId   Konto-ID.
 * @param dbOrNull  Optionale offene DB-Connection (aus Import-Transaktion).
 *                  Wenn übergeben, wird diese verwendet – kein eigenes BEGIN/COMMIT!
 */
export async function detectRecurringPatterns(assetId: number, dbOrNull?: Database): Promise<void> {
  const db = dbOrNull ?? (await getDb());

  // Determine reference time for this specific asset
  const maxDateResult = await db.select<{ max_date: string | null }[]>(
    "select max(booking_date) as max_date from transactions where asset_id = $1 and is_deleted = 0",
    [assetId]
  );
  const maxBookingDate = maxDateResult[0]?.max_date;
  if (!maxBookingDate) {
    return; // No transactions found
  }
  const referenceTime = new Date(maxBookingDate).getTime();


  // Preisänderung + Beendigung bestehender Verträge
  const activeContracts = await db.select<
    { id: number; name: string; current_amount_cents: number; interval: string; status: string }[]
  >("select id, name, current_amount_cents, interval, status from contracts where is_deleted = 0 and status not in ('ended', 'paused')");

  for (const contract of activeContracts) {
    const recent = await db.select<{ booking_date: string; amount_cents: number }[]>(
      "select booking_date, amount_cents from transactions where contract_id = $1 and is_deleted = 0 order by booking_date desc limit 1",
      [contract.id],
    );
    const latest = recent[0];
    if (!latest) continue;

    const deviates = Math.abs(latest.amount_cents - contract.current_amount_cents) > Math.abs(contract.current_amount_cents) * 0.05;
    if (deviates && contract.status !== "price_changed") {
      await db.execute(
        "update contracts set status = 'price_changed', previous_amount_cents = $1, current_amount_cents = $2 where id = $3",
        [contract.current_amount_cents, latest.amount_cents, contract.id],
      );
    }

    let maxDaysWithoutBooking = 30 * 2.5; // default monthly
    if (contract.interval === "quarterly") {
      maxDaysWithoutBooking = 90 * 1.5;
    } else if (contract.interval === "yearly") {
      maxDaysWithoutBooking = 365 * 1.25;
    }
    
    const daysSinceLast = (referenceTime - new Date(latest.booking_date).getTime()) / 86_400_000;
    if (daysSinceLast > maxDaysWithoutBooking && contract.status !== "ended" && contract.status !== "suggested_ended") {
      await db.execute("update contracts set status = 'suggested_ended' where id = $1", [contract.id]);
    }
  }

  // Neue Muster aus noch nicht zugeordneten Transaktionen
  const candidates = await db.select<Candidate[]>(
    `select id, asset_id, booking_date, amount_cents, counterparty, purpose, category_id from transactions
     where asset_id = $1 and is_deleted = 0
       and contract_id is null and recurring_payment_id is null
       and categorization_source != 'manual' and amount_cents != 0
       and coalesce(category_id, 0) not in ${EVERYDAY_SHOPPING} and not (${OWN_MONEY})`,
    [assetId],
  );

  // Zwei-Pass-Gruppierung gemäß Product Spec 4.4 / R9:
  // 1) Gruppe nach normalisiertem Empfänger.
  // 2) Innerhalb jeder Empfänger-Gruppe: Sub-Gruppe nach Token-Overlap des
  //    Verwendungszwecks (≥70 %). So werden Verträge erkannt, bei denen der
  //    Zweck einen Monatsnamen enthält und sich monatlich ändert (z. B. DKB
  //    Strom-Abschlag: "Abschlag Januar", "Abschlag Februar", …).
  const byCounterparty = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const key = normalize(payeeName(c.counterparty));
    const list = byCounterparty.get(key) ?? [];
    list.push(c);
    byCounterparty.set(key, list);
  }

  /** Sub-groups by purpose token-overlap ≥70 % */
  function subGroupByPurpose(group: Candidate[]): Candidate[][] {
    const result: Candidate[][] = [];
    for (const candidate of group) {
      const refPurpose = normalize(candidate.purpose ?? candidate.counterparty);
      let placed = false;
      for (const sub of result) {
        const subRef = normalize(sub[0].purpose ?? sub[0].counterparty);
        if (tokenOverlap(refPurpose, subRef) >= 0.7) {
          sub.push(candidate);
          placed = true;
          break;
        }
      }
      if (!placed) result.push([candidate]);
    }
    return result;
  }

  const groups: { key: string; group: Candidate[] }[] = [];
  for (const [key, grp] of byCounterparty) {
    for (const sub of subGroupByPurpose(grp)) {
      groups.push({ key, group: sub });
    }
  }

  const dismissedNames = new Set(
    (
      await db.select<{ name: string }[]>(
        "select name from contracts where is_dismissed = 1 union select name from recurring_payments where is_dismissed = 1",
      )
    ).map((r) => normalize(payeeName(r.name))),
  );

  for (const { key, group } of groups) {
    if (group.length < 2 || dismissedNames.has(key)) continue;
    const amounts = group.map((g) => g.amount_cents);
    if (!amountsConsistent(amounts)) continue;

    const intervalType = intervalOf(group.map((g) => g.booking_date));
    // Zwei fast gleiche Beträge im Abstand eines Monats sind oft Zufall, zwei genau gleiche selten.
    if (group.length === 2 && intervalType === "monthly" && amounts[0] !== amounts[1]) continue;
    const latest = [...group].sort((a, b) => (a.booking_date < b.booking_date ? 1 : -1))[0];
    const avgAmount = Math.round(amounts.reduce((s, a) => s + a, 0) / amounts.length);
    const displayName = payeeName(latest.counterparty);
    const ids = group.map((g) => g.id);
    const placeholders = ids.map((_, i) => `$${i + 2}`).join(", ");

    let categoryId = group.map(g => g.category_id).find(c => c !== null) ?? null;
    if (categoryId === null) {
      categoryId = await suggestCategory({
        asset_id: latest.asset_id, // we need asset_id on candidate
        counterparty: latest.counterparty,
        purpose: latest.purpose,
        amount_cents: latest.amount_cents,
      }, db);
    }

    if (intervalType !== "irregular") {
      const result = await db.execute(
        `insert into contracts (name, current_amount_cents, interval, status, detection_method, category_id)
         values ($1, $2, $3, 'detected', 'auto', $4)`,
        [displayName, latest.amount_cents, intervalType, categoryId],
      );
      const contractId = result.lastInsertId as number;
      await db.execute(`update transactions set contract_id = $1 where id in (${placeholders})`, [
        contractId,
        ...ids,
      ]);
    } else if (group.length >= MIN_IRREGULAR) {
      const result = await db.execute(
        "insert into recurring_payments (name, typical_amount_cents, category_id) values ($1, $2, $3)",
        [displayName, avgAmount, categoryId],
      );
      const paymentId = result.lastInsertId as number;
      await db.execute(`update transactions set recurring_payment_id = $1 where id in (${placeholders})`, [
        paymentId,
        ...ids,
      ]);
    }
  }
}

export interface OwnMoneyPattern {
  counterparty: string;
  amountCents: number;
  interval: ContractInterval;
  lastDate: string;
}

/** Sparpläne und Daueraufträge auf eigene Konten. Keine Verträge, aber manchmal will man sie sehen. */
export async function listOwnMoneyPatterns(today: string, db: Database): Promise<OwnMoneyPattern[]> {
  const rows = await db.select<{ counterparty: string; amount_cents: number; booking_date: string }[]>(
    `select counterparty, amount_cents, booking_date from transactions
     where is_deleted = 0 and amount_cents < 0 and (${OWN_MONEY}) and booking_date >= date($1, '-15 months') order by booking_date desc`,
    [today],
  );
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${normalize(payeeName(row.counterparty))}|${row.amount_cents}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .filter((group) => group.length >= MIN_IRREGULAR && Date.parse(today) - Date.parse(group[0].booking_date) < 100 * 86_400_000)
    .map((group) => ({ counterparty: group[0].counterparty, amountCents: group[0].amount_cents, interval: intervalOf(group.map((g) => g.booking_date)), lastDate: group[0].booking_date }))
    .filter((pattern) => pattern.interval !== "irregular")
    .sort((a, b) => a.amountCents - b.amountCents);
}

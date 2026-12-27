import type Database from "@tauri-apps/plugin-sql";
import { getDb, runInTransaction } from "@/db/client";
import type { Contract } from "@/db/types";
import { createRule } from "@/db/repositories/rules";
import { amountFits, FIXED_TOLERANCE, isVarying, senderOf, VARYING_TOLERANCE } from "@/lib/contractPatterns";
import { extractMerchantFromPaymentProvider, isPaymentProvider, type PayeeText } from "@/lib/merchant-match";

/** So viele Tage nach der letzten Buchung gilt ein Vertrag `c` als beendet. */
export const STALE_DAYS_SQL = "case c.interval when 'quarterly' then 180 when 'yearly' then 450 else 120 end";

export async function autoArchiveStaleContracts(): Promise<void> {
  const db = await getDb();
  await db.execute(
    `update contracts set status = 'ended' where id in (
       select c.id from contracts c
       where c.is_deleted = 0 and c.current_amount_cents != 0 and c.status not in ('ended', 'paused')
         and julianday('now') - julianday(coalesce(
           (select max(booking_date) from transactions where contract_id = c.id and is_deleted = 0), c.detected_at)) > ${STALE_DAYS_SQL})`,
  );
}

export type ContractWithPayment = Contract & { last_payment_date: string | null };

export async function listContracts(): Promise<ContractWithPayment[]> {
  await autoArchiveStaleContracts();
  const db = await getDb();
  return db.select<ContractWithPayment[]>(
    `select c.*, (select max(booking_date) from transactions where contract_id = c.id and is_deleted = 0) as last_payment_date
     from contracts c where c.is_deleted = 0 and c.current_amount_cents != 0 order by c.detected_at desc`,
  );
}

export interface CancelDeadline {
  id: number;
  name: string;
  cancel_by: string;
}

/** Verträge, die in den nächsten Wochen gekündigt werden müssten, die dringendsten zuerst. */
export async function listCancelDeadlines(today: string, until: string): Promise<CancelDeadline[]> {
  const db = await getDb();
  return db.select<CancelDeadline[]>(
    "select id, name, cancel_by from contracts where is_deleted = 0 and status != 'ended' and cancel_by between $1 and $2 order by cancel_by",
    [today, until],
  );
}

type OpenStatus = Extract<Contract["status"], "detected" | "price_changed">;

/** Ein bestätigter Vertrag und die Regel, die dabei entstand. Reicht, um das Bestätigen zurückzunehmen. */
export interface ConfirmedContract {
  id: number;
  ruleId: number | null;
}

/**
 * Bestätigt Verträge zusammen, aber nur, solange sie noch im angezeigten Zustand `seen` sind. Hat ein Import
 * inzwischen einen neuen Preis gebracht, bleibt der Vertrag offen und wird einzeln entschieden.
 */
export async function confirmContracts(ids: number[], seen: OpenStatus): Promise<ConfirmedContract[]> {
  return runInTransaction(async (tx) => {
    const confirmed: ConfirmedContract[] = [];
    for (const id of ids) {
      const { rowsAffected } = await tx.execute("update contracts set status = 'confirmed' where id = $1 and status = $2 and is_deleted = 0", [id, seen]);
      if (rowsAffected > 0) confirmed.push({ id, ruleId: await generateRuleForContract(id, tx) });
    }
    return confirmed;
  });
}

/** Nimmt `confirmContracts` zurück, samt der Regeln, die dabei entstanden sind. */
export async function undoConfirmContracts(confirmed: ConfirmedContract[], seen: OpenStatus): Promise<void> {
  await runInTransaction(async (tx) => {
    for (const { id, ruleId } of confirmed) {
      await tx.execute("update contracts set status = $1 where id = $2 and status = 'confirmed'", [seen, id]);
      if (ruleId !== null) await tx.execute("update rules set is_deleted = 1 where id = $1", [ruleId]);
    }
  });
}

export async function updateContract(
  id: number,
  updates: { name?: string; current_amount_cents?: number; interval?: string; category_id?: number | null; status?: Contract["status"]; cancel_by?: string | null; amount_tolerance_percent?: number }
): Promise<void> {
  const db = await getDb();
  const [before] = await db.select<{ category_id: number | null }[]>("select category_id from contracts where id = $1", [id]);
  const sets: string[] = [];
  const args: any[] = [];
  let i = 1;
  for (const [key, value] of Object.entries(updates)) {
    sets.push(`${key} = $${i}`);
    args.push(value);
    i++;
  }
  if (sets.length === 0) return;
  args.push(id);
  await db.execute(`update contracts set ${sets.join(", ")} where id = $${i}`, args);
  
  // Nur eine neue Kategorie gilt auch für die Buchungen. Was du selbst eingeordnet hast, bleibt.
  if (updates.category_id !== undefined && updates.category_id !== before?.category_id) {
    await db.execute("update transactions set category_id = $1 where contract_id = $2 and coalesce(categorization_source, '') != 'manual'", [updates.category_id, id]);
    await db.execute("update rules set category_id = $1 where source_contract_id = $2 and is_deleted = 0", [updates.category_id, id]);
  }

  if (updates.status === "confirmed") {
    await generateRuleForContract(id);
  }
}

/** Legt die Regel zu einem Vertrag an, falls es noch keine gibt. Gibt die neue Regel zurück. */
export async function generateRuleForContract(contractId: number, outer?: Database): Promise<number | null> {
  const db = outer ?? (await getDb());
  const existingRule = await db.select<{ id: number }[]>(
    "select id from rules where source_contract_id = $1 and is_deleted = 0",
    [contractId],
  );
  if (existingRule.length > 0) return null;

  const rows = await db.select<Pick<Contract, "name" | "category_id" | "current_amount_cents" | "amount_tolerance_percent">[]>(
    "select name, category_id, current_amount_cents, amount_tolerance_percent from contracts where id = $1",
    [contractId]
  );
  if (rows.length === 0) return null;

  const contract = rows[0];
  
  // Try to find the counterparty from a linked transaction
  const [latest = { counterparty: contract.name }] = await db.select<PayeeText[]>(
    "select counterparty, purpose, real_payee from transactions where contract_id = $1 order by booking_date desc limit 1",
    [contractId]
  );

  // Kommt vom selben Empfänger noch anderes, gilt die Regel nur für diesen Betrag: Prime ist nicht jeder Einkauf bei Amazon.
  const others = await db.select<(PayeeText & { amount_cents: number })[]>(
    "select distinct counterparty, purpose, real_payee, amount_cents from transactions where is_deleted = 0 and coalesce(contract_id, 0) != $1 and (amount_cents > 0) = ($2 > 0)",
    [contractId, contract.current_amount_cents],
  );
  const onlyThisAmount = !isVarying(contract) && others.some((o) => senderOf(o) === senderOf(latest) && !amountFits(o.amount_cents, contract));
  const amount = (contract.current_amount_cents / 100).toFixed(2).replace(".", ",");
  // Bucht PayPal ab, sagt der Empfänger nichts. Dann zählen der Laden im Verwendungszweck und der genaue Betrag.
  const viaProvider = isPaymentProvider(latest.counterparty);
  const { merchantName, extractedFrom } = extractMerchantFromPaymentProvider(latest);

  return createRule(
    [
      { field: "counterparty", operator: "contains", value: latest.counterparty },
      ...(viaProvider && merchantName && extractedFrom === "purpose" ? [{ field: "purpose" as const, operator: "contains" as const, value: merchantName }] : []),
      ...(viaProvider || onlyThisAmount ? [{ field: "amount" as const, operator: viaProvider ? ("equals" as const) : ("approx" as const), value: amount }] : []),
    ],
    { category_id: contract.category_id, mark_as_saving: false, mark_as_transfer: false, sparzweck_id: null, tag_id: null },
    "vertrag",
    contractId,
    outer,
  );
}

export async function deleteContract(id: number): Promise<void> {
  return runInTransaction(async (tx) => {
    // Hieß der Vertrag anders als der Absender, erkennt Thesarium nur an ihm, dass es ihn nicht wieder vorschlagen soll.
    const [latest] = await tx.select<PayeeText[]>("select counterparty, purpose, real_payee from transactions where contract_id = $1 order by booking_date desc limit 1", [id]);
    await tx.execute("update contracts set is_deleted = 1, sender = $2 where id = $1", [id, latest ? senderOf(latest) : null]);
    await tx.execute(
      "update transactions set contract_id = null, categorization_source = case when categorization_source = 'contract' then 'none' else categorization_source end where contract_id = $1",
      [id],
    );
  });
}

export async function getRecentTransactionsForContract(contractId: number, limit = 10) {
  const db = await getDb();
  return db.select<{ id: number; booking_date: string; amount_cents: number; counterparty: string }[]>(
    "select id, booking_date, amount_cents, counterparty from transactions where contract_id = $1 and is_deleted = 0 order by booking_date desc limit $2",
    [contractId, limit],
  );
}

export async function createManualContract(name: string, interval: string, categoryId: number | null, transactionIds: number[], currentAmountCents?: number, varies = false): Promise<number> {
  return runInTransaction(async (tx) => {
    let avgCents = currentAmountCents ?? 0;
    
    if (transactionIds.length > 0 && currentAmountCents === undefined) {
      const rows = await tx.select<{ amount_cents: number }[]>(
        `select amount_cents from transactions where id in (${transactionIds.map((_, i) => `$${i + 1}`).join(",")})`,
        transactionIds
      );
      if (rows.length > 0) {
        avgCents = Math.round(rows.reduce((sum: number, r: { amount_cents: number }) => sum + r.amount_cents, 0) / rows.length);
      }
    }

    const res = await tx.execute(
      `insert into contracts (name, interval, current_amount_cents, amount_tolerance_percent, status, detected_at, category_id, is_manual)
       values ($1, $2, $3, $4, 'confirmed', current_timestamp, $5, 1)`,
      [name, interval, avgCents, varies ? VARYING_TOLERANCE : FIXED_TOLERANCE, categoryId]
    );
    const contractId = res.lastInsertId as number;

    if (transactionIds.length > 0) {
      const list = (from: number) => transactionIds.map((_, i) => `$${i + from}`).join(",");
      const payments = await tx.select<{ id: number }[]>(
        `select distinct recurring_payment_id as id from transactions where recurring_payment_id is not null and id in (${list(1)})`,
        transactionIds,
      );
      // Was du selbst eingeordnet hast und genauso bleibt, gilt weiter als deine Entscheidung.
      await tx.execute(
        `update transactions set contract_id = $1, recurring_payment_id = null, category_id = coalesce($2, category_id),
           categorization_source = case when categorization_source = 'manual' and category_id = coalesce($2, category_id) then 'manual' else 'contract' end
         where id in (${list(3)})`,
        [contractId, categoryId, ...transactionIds],
      );
      for (const { id } of payments) {
        const [{ n }] = await tx.select<{ n: number }[]>("select count(*) as n from transactions where recurring_payment_id = $1 and is_deleted = 0", [id]);
        if (n === 0) await tx.execute("update recurring_payments set is_deleted = 1 where id = $1", [id]);
      }
    }
    return contractId;
  });
}

import { getDb } from "@/db/client";
import { createRule } from "@/db/repositories/rules";
import { rememberDismissedTransfer, type UpdateTransactionInput } from "@/db/repositories/transactions";
import type { Transaction } from "@/db/types";
import { applyBulkFieldUpdate } from "@/lib/transactionBulkActions";

/** normal: Einnahme oder Ausgabe, transfer: zwischen eigenen Konten, saving: beiseitegelegt */
export type TransactionKind = "normal" | "transfer" | "saving";

export const kindOf = (tx: Pick<Transaction, "is_saving" | "is_transfer">): TransactionKind =>
  tx.is_saving ? "saving" : tx.is_transfer ? "transfer" : "normal";

export function kindFields(kind: TransactionKind, sparzweckId: number | null = null): UpdateTransactionInput {
  if (kind === "saving") return { is_saving: 1, sparzweck_id: sparzweckId };
  if (kind === "transfer") return { is_transfer: 1, is_saving: 0, sparzweck_id: null, transfer_status: "confirmed" };
  return { is_transfer: 0, is_saving: 0, sparzweck_id: null, transfer_status: null, transfer_pair_id: null };
}

/** Ändert die Art der Buchungen und merkt sich den Vorzustand. Liefert die ID im Verlauf, für „Rückgängig“. */
export async function setTransactionKind(ids: number[], kind: TransactionKind, sparzweckId: number | null, description: string): Promise<number> {
  let affected = ids;
  if (kind === "normal") {
    const db = await getDb();
    const partners = await db.select<{ id: number }[]>(
      `select transfer_pair_id as id from transactions where transfer_pair_id is not null and id in (${ids.map((_, i) => `$${i + 1}`).join(", ")})`,
      ids,
    );
    affected = [...new Set([...ids, ...partners.map((p) => p.id)])];
    for (const id of ids) await rememberDismissedTransfer(db, id);
  }
  return applyBulkFieldUpdate(affected, kindFields(kind, sparzweckId), description);
}

/** Legt eine Regel für diesen Empfänger an und zieht vorhandene Buchungen nach. Liefert deren Anzahl. */
export async function alwaysTreatAs(tx: Pick<Transaction, "id" | "counterparty" | "extra_fields_json">, kind: Exclude<TransactionKind, "normal">, sparzweckId: number | null, description: string): Promise<number> {
  const iban = recipientIban(tx.extra_fields_json);
  await createRule(
    [iban
      ? { field: "extra_field", extra_field_key: "recipient_iban", operator: "equals", value: iban }
      : { field: "counterparty", operator: "equals", value: tx.counterparty }],
    { category_id: null, tag_id: null, mark_as_transfer: kind === "transfer", mark_as_saving: kind === "saving", sparzweck_id: sparzweckId },
  );
  const db = await getDb();
  const same = await db.select<{ id: number }[]>(
    `select id from transactions
     where is_deleted = 0 and is_transfer = 0 and is_saving = 0 and id != $1
       and ${iban ? "lower(json_extract(extra_fields_json, '$.recipient_iban')) = lower($2)" : "lower(counterparty) = lower($2)"}`,
    [tx.id, iban ?? tx.counterparty],
  );
  if (same.length > 0) await applyBulkFieldUpdate(same.map((r) => r.id), kindFields(kind, sparzweckId), description);
  return same.length;
}

function recipientIban(extra: string | null | undefined): string | null {
  if (!extra) return null;
  try {
    const iban = (JSON.parse(extra) as { recipient_iban?: unknown }).recipient_iban;
    return typeof iban === "string" && iban ? iban : null;
  } catch {
    return null;
  }
}

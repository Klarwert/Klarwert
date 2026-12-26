import type Database from "@tauri-apps/plugin-sql";
import type { Contract } from "@/db/types";
import { amountFits, isVarying, senderKey, senderOf } from "@/lib/contractPatterns";
import { isPaymentProvider, realCounterparty, type PayeeText } from "@/lib/merchant-match";

/** Zu welchem Vertrag gehört eine Buchung? */

export type OpenContract = Pick<
  Contract,
  "id" | "name" | "current_amount_cents" | "amount_tolerance_percent" | "interval" | "status" | "category_id" | "is_manual"
> & {
  /** Absender der Buchungen, die schon dazugehören. So darf der Vertrag „Gehalt“ heißen, obwohl das Geld von einer Firma kommt. */
  senders: Set<string>;
};

/** Alle Verträge, die nicht beendet sind. Feste Beträge zuerst: Sie passen genauer als schwankende. */
export async function loadOpenContracts(db: Pick<Database, "select">): Promise<OpenContract[]> {
  const contracts = await db.select<Omit<OpenContract, "senders">[]>(
    `select id, name, current_amount_cents, amount_tolerance_percent, interval, status, category_id, is_manual
     from contracts where is_deleted = 0 and current_amount_cents != 0 and status != 'ended' order by amount_tolerance_percent, id`,
  );
  const rows = await db.select<(PayeeText & { contract_id: number })[]>(
    "select distinct contract_id, counterparty, purpose, real_payee from transactions where contract_id is not null and is_deleted = 0",
  );
  const senders = new Map<number, Set<string>>();
  for (const row of rows) senders.set(row.contract_id, (senders.get(row.contract_id) ?? new Set()).add(senderOf(row)));
  return contracts.map((contract) => ({ ...contract, senders: senders.get(contract.id) ?? new Set() }));
}

const MIN_NAME = 3;

function isFrom(contract: OpenContract, sender: string): boolean {
  if (contract.senders.has(sender)) return true;
  // Schwankt der Betrag, bleibt nur der Absender als Merkmal. Dann muss er genau stimmen.
  if (isVarying(contract) && contract.senders.size > 0) return false;
  const name = senderKey(contract.name);
  return name.length >= MIN_NAME && sender.length >= MIN_NAME && (sender.includes(name) || name.includes(sender));
}

export function matchContract(contracts: OpenContract[], tx: PayeeText & { amount_cents: number }): OpenContract | null {
  const sender = senderOf(tx);
  // Steht nur „PayPal“ da, kann es jeder Laden sein. Dann muss wenigstens der Betrag auf den Cent stimmen.
  const isAnyShop = isPaymentProvider(realCounterparty(tx));
  const fits = (contract: OpenContract) => (isAnyShop ? tx.amount_cents === contract.current_amount_cents : amountFits(tx.amount_cents, contract));
  return contracts.find((contract) => fits(contract) && isFrom(contract, sender)) ?? null;
}

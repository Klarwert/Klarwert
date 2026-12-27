import { getMerchant, saveMerchant, updateMerchantContent } from "@/db/repositories/merchants";
import type { Transaction } from "@/db/types";
import { isPaymentProvider, realCounterparty } from "@/lib/merchant-match";
import { reapplyMerchant } from "@/lib/pipeline";

type Learnable = Pick<Transaction, "counterparty" | "purpose" | "real_payee" | "merchant_id">;

/** Steht nur „PayPal“ da, lässt sich daraus nichts für andere Buchungen ableiten. */
export const canLearnFrom = (tx: Learnable): boolean => !isPaymentProvider(realCounterparty(tx));

/** Legt für einen Empfänger, der öfter vorkommt, einen Händler an und ordnet alle seine Buchungen ein. */
export async function assignPayee(name: string, categoryId: number): Promise<void> {
  await reapplyMerchant(await saveMerchant(null, { display_name: name, default_category_id: categoryId, aliases: [] }));
}

/** Merkt sich eine Korrektur: Dieser Händler gehört ab jetzt immer in diese Kategorie. Liefert seinen Namen. */
export async function learnCategory(tx: Learnable, categoryId: number): Promise<string> {
  const merchant = tx.merchant_id ? await getMerchant(tx.merchant_id) : null;
  if (merchant && merchant.default_category_id !== null) {
    await updateMerchantContent(merchant.id, { display_name: merchant.display_name, default_category_id: categoryId });
    await reapplyMerchant(merchant.id);
    return merchant.display_name;
  }
  const name = realCounterparty(tx).trim();
  const id = await saveMerchant(null, { display_name: name, default_category_id: categoryId, aliases: [{ match_type: "name_exact", match_field: "counterparty", match_value: name }] });
  await reapplyMerchant(id);
  return name;
}

import { toast } from "sonner";
import type { TransactionWithTags } from "@/db/repositories/transactions";
import i18n from "@/i18n";
import { showErrorToast } from "@/lib/errorToast";
import { queryClient } from "@/lib/queryClient";
import { alwaysTreatAs, type TransactionKind } from "@/lib/transactionKind";

export const KIND_TOAST = {
  normal: "transaktionen:kind.markedNormal",
  transfer: "transaktionen:kind.markedTransfer",
  saving: "transaktionen:kind.markedSaving",
} as const;

/** Statt vorab zu fragen: Die Änderung gilt sofort, „Künftig immer“ steht nur für ein paar Sekunden bereit. */
export function offerToRemember(tx: TransactionWithTags, kind: Exclude<TransactionKind, "normal">): void {
  toast(i18n.t(KIND_TOAST[kind]), {
    action: {
      label: i18n.t("transaktionen:kind.always"),
      onClick: () => {
        alwaysTreatAs(tx, kind, tx.sparzweck_id, i18n.t(KIND_TOAST[kind]))
          .then((count) => {
            void queryClient.invalidateQueries();
            toast.success(i18n.t("transaktionen:kind.learned", { count, name: tx.counterparty }));
          })
          .catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)));
      },
    },
  });
}

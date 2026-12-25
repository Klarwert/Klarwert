import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { suppressMerchant, getMerchant } from "@/db/repositories/merchants";
import { learnCategory } from "@/lib/learnCategory";
import { realCounterparty } from "@/lib/merchant-match";
import type { TransactionWithTags } from "@/db/repositories/transactions";
import { showErrorToast } from "@/lib/errorToast";
import { useTranslation } from "react-i18next";

interface LearnDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Zustand der Transaktion VOR der manuellen Korrektur (Herkunft/Händler der automatischen Zuordnung). */
  transaction: TransactionWithTags;
  newCategoryId: number;
  newCategoryName: string;
  onDone: () => void;
}

/**
 * Fragt nach einer Korrektur von Hand, ob sie für alle Buchungen dieses Händlers gelten soll. Bei einem
 * mitgelieferten Händler gibt es zusätzlich „nie anwenden“: Er bleibt in der Liste, ordnet aber nichts mehr zu.
 */
export function LearnDialog({ open, onOpenChange, transaction, newCategoryId, newCategoryName, onDone }: LearnDialogProps) {
  const { t } = useTranslation(["transaktionen", "app", "kategorien"]);
  const { data: matchedMerchant } = useQuery({
    queryKey: ["merchant", transaction.merchant_id],
    queryFn: () => getMerchant(transaction.merchant_id!),
    enabled: open && !!transaction.merchant_id,
  });

  async function handleLearn() {
    try {
      const name = await learnCategory(transaction, newCategoryId);
      toast.success(t("learnDialog.learned", { name, category: newCategoryName }));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      onDone();
    }
  }

  async function handleSuppressGlobal() {
    if (!transaction.merchant_id) return;
    try {
      await suppressMerchant(transaction.merchant_id);
      const merchant = await getMerchant(transaction.merchant_id);
      toast.success(`„${merchant?.display_name ?? t("kategorien:merchants.fallback")}" ${t("learnDialog.suppressed")}`);
    } catch (e) {
      showErrorToast(`${t("app:errors.unknownError")}: ${String(e)}`);
    } finally {
      onDone();
    }
  }

  const isBuiltinMerchant = transaction.categorization_source === "merchant" && matchedMerchant?.is_builtin === 1;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onDone()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("learnDialog.title")}</DialogTitle>
          <DialogDescription>
            {t("learnDialog.description", { name: matchedMerchant?.display_name ?? realCounterparty(transaction), category: newCategoryName })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <div className="flex w-full justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t("learnDialog.noThanks")}
            </Button>
            <Button onClick={() => void handleLearn()}>
              {t("learnDialog.yes")}
            </Button>
          </div>
          {isBuiltinMerchant && (
            <Button variant="outline" className="w-full" onClick={() => void handleSuppressGlobal()}>
              {t("learnDialog.suppressGlobal", { name: matchedMerchant.display_name })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

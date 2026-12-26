import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  dismissRecurringPayment,
  getRecentTransactionsForRecurringPayment,
  renameRecurringPayment,
  updateRecurringPaymentCategory,
  upgradeToContract,
  type RecurringPaymentWithUsage,
} from "@/db/repositories/recurringPayments";
import { SavedInput } from "@/features/profil/components/SavedInput";
import { formatDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatEur } from "@/lib/money";
import { payeeName } from "@/lib/payeeName";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";

interface Props {
  payment: RecurringPaymentWithUsage | null;
  onClose: () => void;
  onChanged: () => void;
}

/** Eine unregelmäßige Zahlung: ansehen, einordnen, zum Vertrag machen oder ausblenden. */
export function RecurringPaymentDrawer({ payment, onClose, onChanged }: Props) {
  const { t } = useTranslation(["vertraege", "app"]);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const { data: recent } = useQuery({
    queryKey: ["recurring-payments", "bookings", payment?.id],
    queryFn: () => getRecentTransactionsForRecurringPayment(payment!.id),
    enabled: !!payment,
  });
  if (!payment) return null;
  const name = payeeName(payment.name);

  async function run(action: Promise<unknown>, message?: string) {
    try {
      await action;
      onChanged();
      if (!message) return;
      toast.success(message);
      onClose();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-[390px] flex-col sm:max-w-[390px]">
        <SheetHeader>
          <SheetTitle>{name}</SheetTitle>
          <SheetDescription>{t("recurring.text")}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto py-4 text-sm">
          <div className="space-y-1.5">
            <Label>{t("drawer.name")}</Label>
            <SavedInput value={name} label={t("drawer.name")} onSave={(next) => void run(renameRecurringPayment(payment.id, next))} />
          </div>
          <div className="space-y-1.5">
            <Label>{t("drawer.category")}</Label>
            <CategorySelect value={payment.category_id} onChange={(id) => void run(updateRecurringPaymentCategory(payment.id, id))} />
          </div>
          <div className="space-y-1.5 border-t border-border pt-4">
            <div className="flex items-center justify-between">
              <Label>{t("drawer.lastBookings")}</Label>
              <Button variant="ghost" size="sm" className="text-brand" onClick={() => openTransactions({ label: name, scope: { recurringPaymentId: payment.id } })}>
                {t("app:common.showAll")}
              </Button>
            </div>
            {recent?.map((tx) => (
              <p key={tx.id} className="num flex justify-between px-2 py-1 text-xs">
                <span className="text-subtle">{formatDate(tx.booking_date, dateFormat)}</span>
                <span className="text-ink">{formatEur(tx.amount_cents)}</span>
              </p>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="ghost" onClick={() => void run(dismissRecurringPayment(payment.id), t("recurring.hidden", { name }))}>
            {t("dismiss")}
          </Button>
          <Button onClick={() => void run(upgradeToContract(payment.id, payment.category_id), t("upgraded"))}>{t("upgrade")}</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AmountInput } from "@/components/AmountInput";
import { Card } from "@/components/Card";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DateInput } from "@/components/DateInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { fetchPriceSeries } from "@/db/repositories/depot";
import { bookExecutions, createSavingsPlan, deleteSavingsPlan, listSavingsPlans } from "@/db/repositories/portfolioPlanning";
import type { SavingsPlan } from "@/db/types";
import { formatDate, todayIso } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatEur, parseAmountToCents, parseAmountToCentsOrZero } from "@/lib/money";
import { addDays } from "@/lib/portfolio/performance";
import { dueExecutions, nextExecution, type DueExecution } from "@/lib/portfolio/savingsPlan";
import { refreshPrices } from "@/lib/quotes";
import { useSettingsStore } from "@/stores/settingsStore";
import { isSecurityComplete, SecurityFields, type SecurityValue } from "./SecurityFields";

const INTERVALS = [1, 2, 3, 6, 12] as const;

interface PlanWithDue extends SavingsPlan {
  due: DueExecution[];
  waiting: number;
}

async function loadPlans(): Promise<PlanWithDue[]> {
  const plans = await listSavingsPlans();
  const prices = await fetchPriceSeries(plans.map((p) => p.isin));
  return plans.map((plan) => ({ ...plan, ...dueExecutions(plan, prices.get(plan.isin) ?? [], todayIso()) }));
}

/** Sparpläne: Thesarium rechnet fällige Käufe aus, eingetragen werden sie erst auf Knopfdruck. */
export function SavingsPlansCard({ depots, securities }: { depots: AssetWithOwners[]; securities: SecurityValue[] }) {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const currency = useSettingsStore((s) => s.currency);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<SavingsPlan | null>(null);
  const { data: plans } = useQuery({ queryKey: ["savings-plans"], queryFn: loadPlans });

  async function run(action: () => Promise<void>, message: string) {
    try {
      await action();
      await queryClient.invalidateQueries();
      toast.success(message);
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Card
      title={t("plans.title")}
      description={t("plans.description")}
      action={
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          {t("plans.add")}
        </Button>
      }
    >
      {plans?.length === 0 && <p className="text-sm text-subtle">{t("plans.empty")}</p>}
      <ul className="divide-y divide-border/60">
        {plans?.map((plan) => (
          <li key={plan.id} className="py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-center gap-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink">{plan.name}</p>
                <p className="num text-xs text-subtle">
                  {t("plans.summary", { amount: formatEur(plan.amount_cents), interval: t("plans.interval", { count: plan.interval_months }), date: formatDate(nextExecution(plan, addDays(todayIso(), 1)), dateFormat) })}
                </p>
              </div>
              <Button variant="ghost" size="icon" className="size-8" aria-label={t("app:common.delete")} onClick={() => setDeleting(plan)}>
                <Trash2 className="size-4" />
              </Button>
            </div>
            {plan.due.length > 0 && (
              <button
                type="button"
                className="mt-2 flex w-full items-center gap-2 rounded-control bg-brand/10 px-3 py-2 text-left text-sm font-medium text-brand transition-colors hover:bg-brand/15"
                onClick={() => void run(() => bookExecutions(plan, plan.due, currency), t("plans.booked", { count: plan.due.length }))}
              >
                <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
                {t("plans.book", { count: plan.due.length })}
              </button>
            )}
            {plan.waiting > 0 && <p className="mt-1.5 text-xs text-subtle">{t("plans.waiting", { count: plan.waiting })}</p>}
          </li>
        ))}
      </ul>
      {creating && <SavingsPlanDialog depots={depots} securities={securities} onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("plans.deleteTitle")}
        description={t("plans.deleteDescription")}
        confirmLabel={t("app:common.delete")}
        cancelLabel={t("app:common.cancel")}
        onConfirm={() => deleting && void run(() => deleteSavingsPlan(deleting.id), t("plans.deleted"))}
      />
    </Card>
  );
}

function SavingsPlanDialog({ depots, securities, onClose }: { depots: AssetWithOwners[]; securities: SecurityValue[]; onClose: () => void }) {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const [security, setSecurity] = useState<SecurityValue>({ isin: "", name: "" });
  const [depotId, setDepotId] = useState(String(depots[0]?.id ?? ""));
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [interval, setInterval] = useState("1");
  const [start, setStart] = useState(todayIso());

  async function handleSave() {
    try {
      const amountCents = parseAmountToCents(amount);
      const feeCents = parseAmountToCentsOrZero(fee);
      if (amountCents <= feeCents) throw new Error(t("plans.amountInvalid"));
      await createSavingsPlan({
        asset_id: Number(depotId),
        isin: security.isin.trim(),
        name: security.name.trim(),
        amount_cents: amountCents,
        fee_cents: feeCents,
        interval_months: Number(interval),
        start_date: start,
        booked_until: null,
      });
      await queryClient.invalidateQueries({ queryKey: ["savings-plans"] });
      onClose();
      if ((await refreshPrices(true)).updated > 0) await queryClient.invalidateQueries();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[480px]">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("plans.newTitle")}</DialogTitle>
            <DialogDescription>{t("plans.newDescription")}</DialogDescription>
          </DialogHeader>
          <SecurityFields idPrefix="plan" value={security} known={securities} onChange={setSecurity} />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="plan-amount">{t("plans.amount")}</Label>
              <AmountInput id="plan-amount" value={amount} onChange={setAmount} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plan-fee">{t("transaction.fee")}</Label>
              <AmountInput id="plan-fee" value={fee} placeholder="0,00" onChange={setFee} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plan-interval">{t("plans.rhythm")}</Label>
              <Select value={interval} onValueChange={setInterval}>
                <SelectTrigger id="plan-interval">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTERVALS.map((months) => (
                    <SelectItem key={months} value={String(months)}>
                      {t("plans.interval", { count: months })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plan-start">{t("plans.start")}</Label>
              <DateInput id="plan-start" value={start} onChange={setStart} />
            </div>
          </div>
          {depots.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="plan-depot">{t("transaction.depot")}</Label>
              <Select value={depotId} onValueChange={setDepotId}>
                <SelectTrigger id="plan-depot">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {depots.map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("app:common.cancel")}
            </Button>
            <Button type="submit" disabled={!isSecurityComplete(security) || !amount.trim()}>
              {t("modal.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { BigNumber } from "@/components/BigNumber";
import { InfoTooltip } from "@/components/InfoTooltip";
import { PageHeader } from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useContracts, useRecurringPayments } from "@/hooks/useContracts";
import { CategorySelect } from "@/components/CategorySelect";
import { ContractDrawer } from "@/features/vertraege/components/ContractDrawer";
import { dismissRecurringPayment, renameRecurringPayment, updateRecurringPaymentCategory, upgradeToContract } from "@/db/repositories/recurringPayments";
import type { ContractWithPayment } from "@/db/repositories/contracts";
import { formatDate, todayIso } from "@/lib/dates";
import { formatEur } from "@/lib/money";
import { nextDueDate } from "@/lib/monthOutlook";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Contract, ContractInterval, ContractStatus } from "@/db/types";
import { toast } from "sonner";

const STATUS_ORDER: Record<ContractStatus, number> = {
  price_changed: 0,
  detected: 1,
  confirmed: 2,
  paused: 3,
  suggested_ended: 4,
  ended: 5,
};

const MONTHS: Record<ContractInterval, number> = { monthly: 1, quarterly: 3, yearly: 12, irregular: 1 };

const STATUS_COLOR: Record<ContractStatus, string> = {
  detected: "bg-brand/15 text-brand hover:bg-brand/15",
  confirmed: "bg-positive/15 text-positive hover:bg-positive/15",
  price_changed: "bg-warning/15 text-warning hover:bg-warning/15",
  paused: "bg-subtle/15 text-subtle hover:bg-subtle/15",
  suggested_ended: "bg-warning/15 text-warning hover:bg-warning/15",
  ended: "bg-subtle/15 text-subtle hover:bg-subtle/15",
};

export function VertraegePage() {
  const { t } = useTranslation(["vertraege", "app"]);
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { data: contracts } = useContracts();
  const { data: recurringPayments } = useRecurringPayments();
  const [view, setView] = useState<"contracts" | "archive" | "recurring">("contracts");
  const [search, setSearch] = useState("");
  const [drawerContract, setDrawerContract] = useState<Contract | "new" | null>(null);

  const currentDrawerContract = useMemo(() => {
    if (drawerContract === "new" || drawerContract === null) return drawerContract;
    return contracts?.find((c) => c.id === drawerContract.id) ?? drawerContract;
  }, [drawerContract, contracts]);

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["contracts"] });
    void queryClient.invalidateQueries({ queryKey: ["recurring-payments"] });
  }

  const filteredContracts = useMemo(() => {
    const list = (contracts ?? [])
      .filter((c) => c.status !== "ended" && c.current_amount_cents !== 0)
      .filter((c) => c.name.toLowerCase().includes(search.toLowerCase()));
    return [...list].sort(
      (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.current_amount_cents - a.current_amount_cents,
    );
  }, [contracts, search]);

  const filteredArchive = useMemo(() => {
    const list = (contracts ?? [])
      .filter((c) => c.status === "ended" && c.current_amount_cents !== 0)
      .filter((c) => c.name.toLowerCase().includes(search.toLowerCase()));
    return [...list].sort((a, b) => b.current_amount_cents - a.current_amount_cents);
  }, [contracts, search]);

  const filteredRecurring = useMemo(
    () =>
      (recurringPayments ?? []).filter(
        (r) => r.typical_amount_cents !== 0 && r.name.toLowerCase().includes(search.toLowerCase()),
      ),
    [recurringPayments, search],
  );

  const activeContracts = useMemo(
    () => (contracts ?? []).filter((c) => c.current_amount_cents !== 0 && c.status !== "ended"),
    [contracts],
  );

  const today = todayIso();
  const nextPayment = (c: ContractWithPayment) => {
    const date = nextDueDate(c.last_payment_date, c.interval);
    return date && date >= today ? t("nextPayment", { date: formatDate(date, dateFormat) }) : null;
  };

  const monthlyFixedCosts = activeContracts
    .filter((c) => c.status !== "paused" && c.status !== "suggested_ended")
    .reduce((sum, c) => sum + c.current_amount_cents / MONTHS[c.interval], 0);

  async function handleUpgrade(id: number, categoryId: number | null) {
    await upgradeToContract(id, categoryId);
    toast.success(t("upgraded"));
    invalidate();
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t("title")} details={[t("count", { count: activeContracts.length }), monthlyFixedCosts !== 0 && t("fixedCosts", { amount: formatEur(Math.round(monthlyFixedCosts)) })]}>
        <Button variant="secondary" onClick={() => setDrawerContract("new")}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={t("title")}
          value={view}
          options={[
            { value: "contracts", label: t("views.contracts") },
            { value: "recurring", label: t("views.recurring") },
            { value: "archive", label: t("views.archive") },
          ]}
          onChange={setView}
        />
        <InfoTooltip text={t("info")} />
        <Input
          placeholder={t("search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
      </div>

      {view === "contracts" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredContracts.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setDrawerContract(c)}
              className="card p-4 text-left hover:bg-accent"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-medium text-ink">{c.name}</span>
                {c.status !== "confirmed" && <Badge className={cn("shrink-0", STATUS_COLOR[c.status])}>{t(`status.${c.status}`)}</Badge>}
              </div>
              <BigNumber className="mt-2 block text-[20px] text-ink">{formatEur(c.current_amount_cents)}</BigNumber>
              <p className="num mt-0.5 text-xs text-subtle">{[t(`interval.${c.interval}`), nextPayment(c)].filter(Boolean).join(" · ")}</p>
              {c.cancel_by && c.cancel_by >= today && <p className="num mt-0.5 text-xs text-warning">{t("cancelBy", { date: formatDate(c.cancel_by, dateFormat) })}</p>}
              {c.previous_amount_cents !== null && (
                <div className="num text-xs text-warning">{t("previousAmount", { amount: formatEur(c.previous_amount_cents) })}</div>
              )}
            </button>
          ))}
          {filteredContracts.length === 0 && (
            <p className="col-span-full text-sm text-subtle">{t("noActive")}</p>
          )}
        </div>
      )}

      {view === "archive" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredArchive.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setDrawerContract(c)}
              className="card p-4 text-left hover:bg-accent opacity-75 grayscale transition-all hover:grayscale-0 hover:opacity-100"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-ink">{c.name}</span>
                <Badge className={STATUS_COLOR[c.status]}>{t(`status.${c.status}`)}</Badge>
              </div>
              <div className="num mt-2 text-lg text-ink">{formatEur(c.current_amount_cents)}</div>
            </button>
          ))}
          {filteredArchive.length === 0 && (
            <p className="col-span-full text-sm text-subtle">{t("noArchive")}</p>
          )}
        </div>
      )}

      {view === "recurring" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredRecurring.map((r) => (
            <div key={r.id} className="card p-4">
              <Input
                defaultValue={r.name}
                className="mb-2 h-7 border-none px-0 text-sm font-medium"
                onBlur={(e) => {
                  if (e.target.value.trim() && e.target.value !== r.name) {
                    void renameRecurringPayment(r.id, e.target.value.trim()).then(invalidate);
                  }
                }}
              />
              <div className="num text-lg text-ink">{formatEur(r.typical_amount_cents)}</div>
              <div className="my-2">
                <CategorySelect
                  value={r.category_id}
                  onChange={(v) => void updateRecurringPaymentCategory(r.id, v).then(invalidate)}
                />
              </div>
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void dismissRecurringPayment(r.id).then(invalidate)}
                >
                  {t("dismiss")}
                </Button>
                <Button size="sm" onClick={() => void handleUpgrade(r.id, r.category_id)}>
                  {t("upgrade")}
                </Button>
              </div>
            </div>
          ))}
          {filteredRecurring.length === 0 && (
            <p className="col-span-full text-sm text-subtle">{t("noRecurring")}</p>
          )}
        </div>
      )}

      <ContractDrawer contract={currentDrawerContract} onOpenChange={(o) => !o && setDrawerContract(null)} onChanged={invalidate} />
    </div>
  );
}

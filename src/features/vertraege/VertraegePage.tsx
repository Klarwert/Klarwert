import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, CheckCheck, ChevronRight, Plus } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CategoryIcon } from "@/components/CategoryIcon";
import { InfoTooltip } from "@/components/InfoTooltip";
import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { getDb } from "@/db/client";
import { confirmContracts, undoConfirmContracts, type ContractWithPayment } from "@/db/repositories/contracts";
import type { RecurringPaymentWithUsage } from "@/db/repositories/recurringPayments";
import type { Contract, ContractInterval, ContractStatus } from "@/db/types";
import { useRefreshNotifications } from "@/features/benachrichtigungen/useRefreshNotifications";
import { ContractDrawer } from "@/features/vertraege/components/ContractDrawer";
import { RecurringPaymentDrawer } from "@/features/vertraege/components/RecurringPaymentDrawer";
import { useCategories } from "@/hooks/useCategories";
import { useContracts, useRecurringPayments } from "@/hooks/useContracts";
import { listOwnMoneyPatterns } from "@/lib/contractDetection";
import { isVarying } from "@/lib/contractPatterns";
import { formatDate, todayIso } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatEur, formatEurSigned } from "@/lib/money";
import { nextDueDate } from "@/lib/monthOutlook";
import { payeeName } from "@/lib/payeeName";
import { cn } from "@/lib/utils";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";
import { toast } from "sonner";

const VIEWS = ["expenses", "income", "irregular", "archive"] as const;
type View = (typeof VIEWS)[number];

/** Was eine Entscheidung braucht, steht oben. */
const STATUS_ORDER: Record<ContractStatus, number> = { price_changed: 0, detected: 1, suggested_ended: 2, confirmed: 3, paused: 4, ended: 5 };

const STATUS_COLOR: Record<ContractStatus, string> = {
  detected: "bg-brand/15 text-brand hover:bg-brand/15",
  confirmed: "bg-positive/15 text-positive hover:bg-positive/15",
  price_changed: "bg-warning/15 text-warning hover:bg-warning/15",
  paused: "bg-subtle/15 text-subtle hover:bg-subtle/15",
  suggested_ended: "bg-warning/15 text-warning hover:bg-warning/15",
  ended: "bg-subtle/15 text-subtle hover:bg-subtle/15",
};

const MONTHS: Record<ContractInterval, number> = { monthly: 1, quarterly: 3, yearly: 12, irregular: 1 };
const perMonth = (c: { current_amount_cents: number; interval: ContractInterval }) => c.current_amount_cents / MONTHS[c.interval];
const isRunning = (c: Contract) => c.status !== "paused" && c.status !== "suggested_ended";
const SHOW_OWN_KEY = "thesarium.contracts.showOwnMoney";

export function VertraegePage() {
  const { t } = useTranslation(["vertraege", "app"]);
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const { data: contracts } = useContracts();
  const { data: recurringPayments } = useRecurringPayments();
  const { data: categories } = useCategories();
  const [chosenView, setView] = useState<View | null>(null);
  const [search, setSearch] = useState("");
  const [showOwn, setShowOwn] = useState(() => localStorage.getItem(SHOW_OWN_KEY) === "1");
  const [drawer, setDrawer] = useState<Contract | "new" | null>(null);
  const [payment, setPayment] = useState<RecurringPaymentWithUsage | null>(null);
  const today = todayIso();
  const { data: ownMoney } = useQuery({ queryKey: ["transactions", "own-money", today], queryFn: async () => listOwnMoneyPatterns(today, await getDb()) });

  // Eine Meldung oder die Suche springt direkt zu einem Vertrag.
  const requestedId = useUiStore((s) => s.contractId);
  const setRequestedId = useUiStore((s) => s.setContractId);
  const requested = requestedId === null ? undefined : contracts?.find((c) => c.id === requestedId);
  const openContract = drawer === "new" ? drawer : (requested ?? (drawer && contracts?.find((c) => c.id === drawer.id)) ?? drawer);
  const view = chosenView ?? (requested?.status === "ended" ? "archive" : requested && requested.current_amount_cents > 0 ? "income" : "expenses");

  const refreshNotifications = useRefreshNotifications();

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["contracts"] });
    void queryClient.invalidateQueries({ queryKey: ["recurring-payments"] });
    void queryClient.invalidateQueries({ queryKey: ["rules"] });
    void refreshNotifications();
  }

  async function confirm(ids: number[], seen: "detected" | "price_changed") {
    try {
      const confirmed = await confirmContracts(ids, seen);
      invalidate();
      if (confirmed.length === 0) return;
      toast.success(t("confirm.done", { count: confirmed.length }), {
        action: {
          label: t("confirm.undo"),
          onClick: () => void undoConfirmContracts(confirmed, seen).then(invalidate).catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e))),
        },
      });
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  const lists = useMemo(() => {
    const active = (contracts ?? []).filter((c) => c.status !== "ended");
    const sorted = (list: ContractWithPayment[]) => [...list].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || Math.abs(perMonth(b)) - Math.abs(perMonth(a)));
    return {
      expenses: sorted(active.filter((c) => c.current_amount_cents < 0)),
      income: sorted(active.filter((c) => c.current_amount_cents > 0)),
      archive: [...(contracts ?? [])].filter((c) => c.status === "ended").sort((a, b) => (b.last_payment_date ?? "").localeCompare(a.last_payment_date ?? "")),
    };
  }, [contracts]);
  const counts: Record<View, number> = { expenses: lists.expenses.length, income: lists.income.length, irregular: recurringPayments?.length ?? 0, archive: lists.archive.length };
  const monthly = (list: Contract[]) => Math.round(list.filter(isRunning).reduce((sum, c) => sum + perMonth(c), 0));
  const totals = { expenses: monthly(lists.expenses), income: monthly(lists.income) };
  const matches = (name: string) => payeeName(name).toLowerCase().includes(search.trim().toLowerCase());

  const subtitle = (c: ContractWithPayment) => {
    if (c.status === "ended") return c.last_payment_date ? t("lastPayment", { date: formatDate(c.last_payment_date, dateFormat) }) : t(`interval.${c.interval}`);
    const due = nextDueDate(c.last_payment_date, c.interval);
    const next = due && due >= today ? t(c.current_amount_cents > 0 ? "nextIncome" : "nextPayment", { date: formatDate(due, dateFormat) }) : null;
    return [t(`interval.${c.interval}`), isVarying(c) && t("varies"), next].filter(Boolean).join(" · ");
  };

  // „Neu erkannt“ steht einmal über der Liste, in der Zeile sagt es der Knopf.
  const showsStatus = (c: ContractWithPayment) => c.status !== "confirmed" && c.status !== "ended" && c.status !== "detected";

  const contractRow = (c: ContractWithPayment) => (
    <Row
      key={c.id}
      icon={<CategoryIcon categoryId={c.category_id} categories={categories} />}
      name={payeeName(c.name)}
      detail={subtitle(c)}
      warning={
        c.cancel_by && c.cancel_by >= today
          ? t("cancelBy", { date: formatDate(c.cancel_by, dateFormat) })
          : c.status === "price_changed" && c.previous_amount_cents !== null
            ? t("previousAmount", { amount: formatEur(Math.abs(c.previous_amount_cents)) })
            : null
      }
      badge={showsStatus(c) ? <Badge className={cn("shrink-0", STATUS_COLOR[c.status])}>{t(`status.${c.status}`)}</Badge> : null}
      action={
        c.status === "detected" || c.status === "price_changed" ? (
          <Button size="sm" variant="ghost" className="text-subtle hover:text-ink" title={t("confirm.one")} aria-label={t("confirm.label", { name: payeeName(c.name) })} onClick={() => void confirm([c.id], c.status === "detected" ? "detected" : "price_changed")}>
            <Check aria-hidden="true" />
            <span className="hidden md:inline">{t("confirm.one")}</span>
          </Button>
        ) : null
      }
      cents={c.current_amount_cents}
      amountHint={c.status !== "ended" && MONTHS[c.interval] > 1 ? t("perMonth", { amount: formatEur(Math.abs(Math.round(perMonth(c)))) }) : null}
      muted={c.status === "ended" || c.status === "paused"}
      onClick={() => setDrawer(c)}
    />
  );

  const shownContracts = view === "irregular" ? [] : lists[view].filter((c) => matches(c.name));
  const detected = shownContracts.filter((c) => c.status === "detected");
  const rows: ReactNode[] =
    view === "irregular"
      ? (recurringPayments ?? [])
          .filter((r) => matches(r.name))
          .map((r) => (
            <Row
              key={r.id}
              icon={<CategoryIcon categoryId={r.category_id} categories={categories} />}
              name={payeeName(r.name)}
              detail={t("usage", { count: r.count, date: r.last_payment_date ? formatDate(r.last_payment_date, dateFormat) : "–" })}
              cents={r.typical_amount_cents}
              amountHint={t("each")}
              onClick={() => setPayment(r)}
            />
          ))
      : shownContracts.map(contractRow);

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("title")}
        details={[
          totals.expenses !== 0 && t("monthlyExpenses", { amount: formatEur(-totals.expenses) }),
          totals.income !== 0 && t("monthlyIncome", { amount: formatEur(totals.income) }),
        ]}
      >
        <Button variant="secondary" onClick={() => setDrawer("new")}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented label={t("title")} value={view} options={VIEWS.map((value) => ({ value, label: counts[value] > 0 ? `${t(`views.${value}`)} ${counts[value]}` : t(`views.${value}`) }))} onChange={setView} />
        <InfoTooltip text={t("info")} />
        <Input placeholder={t("search")} aria-label={t("search")} value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-[220px]" />
      </div>

      {rows.length === 0 ? (
        <p className="card p-6 text-sm text-subtle">{search ? t("app:common.none") : t(`empty.${view}`)}</p>
      ) : (
        <div className="card divide-y divide-border/60 overflow-hidden">
          {detected.length > 0 && (
            <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-fill/40 px-5 py-2 text-sm">
              <span className="text-subtle">{t("confirm.found", { count: detected.length })}</span>
              {detected.length > 1 && (
                <Button size="sm" variant="ghost" className="-mr-3.5 text-brand" onClick={() => void confirm(detected.map((c) => c.id), "detected")}>
                  <CheckCheck aria-hidden="true" />
                  {t("confirm.all")}
                </Button>
              )}
            </div>
          )}
          {rows}
          {(view === "expenses" || view === "income") && !search && (
            <p className="flex items-baseline justify-between gap-4 bg-fill/40 px-5 py-3.5 text-sm">
              <span className="text-subtle">{t(`total.${view}`)}</span>
              <span className="num text-right font-semibold text-ink">
                {formatEur(Math.abs(totals[view]))}
                <span className="block text-xs font-normal text-subtle">{t("perYear", { amount: formatEur(Math.abs(totals[view]) * 12) })}</span>
              </span>
            </p>
          )}
        </div>
      )}

      {view === "expenses" && !!ownMoney?.length && (
        <div className="space-y-3 pt-1">
          <label className="flex w-fit cursor-pointer items-center gap-2 px-1 text-sm text-subtle hover:text-ink">
            <Checkbox
              checked={showOwn}
              onCheckedChange={(checked) => {
                setShowOwn(checked === true);
                localStorage.setItem(SHOW_OWN_KEY, checked === true ? "1" : "0");
              }}
            />
            {t("ownMoney.show", { count: ownMoney.length })}
            <InfoTooltip text={t("ownMoney.info")} />
          </label>
          {showOwn && (
            <div className="card divide-y divide-border/60 overflow-hidden">
              {ownMoney
                .filter((p) => matches(p.counterparty))
                .map((p) => (
                  <Row
                    key={`${p.counterparty}${p.amountCents}`}
                    icon={<CategoryIcon categoryId={categories?.find((c) => c.template_key === "sparen_anlegen")?.id ?? null} categories={categories} />}
                    name={payeeName(p.counterparty)}
                    detail={`${t(`interval.${p.interval}`)} · ${t("lastPayment", { date: formatDate(p.lastDate, dateFormat) })}`}
                    cents={p.amountCents}
                    onClick={() => openTransactions({ label: payeeName(p.counterparty), scope: { counterparty: p.counterparty } })}
                  />
                ))}
            </div>
          )}
        </div>
      )}

      <ContractDrawer
        contract={openContract}
        onOpenChange={(open) => {
          if (open) return;
          setDrawer(null);
          setRequestedId(null);
        }}
        onChanged={invalidate}
      />
      <RecurringPaymentDrawer payment={payment} onClose={() => setPayment(null)} onChanged={invalidate} />
    </div>
  );
}

interface RowProps {
  icon: ReactNode;
  name: string;
  detail: string;
  warning?: string | null;
  badge?: ReactNode;
  /** Knopf in der Zeile, der ohne Öffnen auskommt */
  action?: ReactNode;
  cents: number;
  amountHint?: string | null;
  muted?: boolean;
  onClick: () => void;
}

/** Die ganze Zeile öffnet den Eintrag: Die Fläche des Knopfs reicht über sie hinweg, nur `action` liegt darüber. */
function Row({ icon, name, detail, warning, badge, action, cents, amountHint, muted, onClick }: RowProps) {
  return (
    <div className="relative flex items-center gap-3.5 px-5 py-3 transition-colors hover:bg-fill/60">
      <span className={cn(muted && "opacity-50")}>{icon}</span>
      <button
        type="button"
        onClick={onClick}
        className="min-w-0 flex-1 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring/50"
      >
        <span className="flex items-center gap-2">
          <span className={cn("truncate text-sm font-medium", muted ? "text-subtle" : "text-ink")}>{name}</span>
          {badge}
        </span>
        <span className="num mt-0.5 block truncate text-xs text-subtle">
          {/* Vorn, damit es in schmalen Fenstern nicht abgeschnitten wird */}
          {warning && <span className="text-warning">{warning} · </span>}
          {detail}
        </span>
      </button>
      {action && <span className="relative z-10 shrink-0">{action}</span>}
      <span className={cn("num shrink-0 text-right", action && "sm:min-w-[104px]")}>
        <span className={cn("block text-sm font-medium", muted ? "text-subtle" : cents > 0 ? "text-positive" : "text-ink")}>{cents > 0 ? formatEurSigned(cents) : formatEur(-cents)}</span>
        {amountHint && <span className="block text-xs text-subtle">{amountHint}</span>}
      </span>
      <ChevronRight className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
    </div>
  );
}

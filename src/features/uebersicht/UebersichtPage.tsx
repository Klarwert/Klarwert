import { useCallback, useMemo, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Settings2 } from "lucide-react";
import { BigNumber } from "@/components/BigNumber";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { BarChart } from "@/components/charts/BarChart";
import { Donut, type DonutItem } from "@/components/charts/Donut";
import type { FlowItem } from "@/components/charts/FlowChart";
import { PeriodSwitcher } from "@/components/PeriodSwitcher";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useNavigationStore } from "@/stores/navigationStore";
import { usePeriodStore } from "@/stores/periodStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { getPeriodRange, shiftPeriod, type PeriodType } from "@/lib/periods";
import { formatDate, timestampToIsoDate } from "@/lib/dates";
import { translateCategoryName } from "@/hooks/useCategories";
import { formatAxisAmount, formatEur, formatEurSigned, formatPercent } from "@/lib/money";
import { nextDueDate } from "@/lib/monthOutlook";
import type { ChartColor } from "@/components/charts/colors";
import type { TransactionScope } from "@/db/repositories/transactions";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { useAssets } from "@/hooks/useAssets";
import { useUiStore } from "@/stores/uiStore";
import { DepotCard } from "./DepotCard";
import { MoneyFlowCard } from "./MoneyFlowCard";
import { NetWorthCard } from "./NetWorthCard";
import { NewsCard } from "./NewsCard";
import { OutlookCard } from "./OutlookCard";
import {
  getCashflowSeries,
  getDashboardFreshness,
  getDashboardKpis,
  getFocusCollection,
  getPersonComparison,
  getPlannedContracts,
  getSavingByPurpose,
  getCategoryTotals,
  type CategoryTotal,
} from "@/db/repositories/dashboard";

import { useTranslation } from "react-i18next";

const WIDGETS = [
  "net_worth",
  "outlook",
  "depot",
  "news",
  "kpis",
  "money_flow",
  "collection_focus",
  "category_expenses",
  "cashflow",
  "saving_by_purpose",
  "person_comparison",
  "planned_contracts",
] as const;

type WidgetKey = (typeof WIDGETS)[number];

/** Mehr Kategorien wären im Ring nicht mehr zu unterscheiden, der Rest steht unter „Sonstige“. */
const MAX_CATEGORIES = 7;
const MAX_SOURCES = 4;

type OpenTransactions = (label: string, scope: TransactionScope, period?: { type: PeriodType; anchorIso: string } | null) => void;

function categoryItems(totals: CategoryTotal[] | undefined, flow: "income" | "expense", max: number, t: TFunction<["uebersicht", "app"]>, open: OpenTransactions, exact = false) {
  const flowLabel = t(flow === "income" ? "uebersicht:income" : "uebersicht:expenses");
  const item = (key: string, label: string, cents: number, color: ChartColor, categoryIds: (number | null)[]) => ({
    key,
    label,
    cents,
    color,
    onClick: () => open(`${flowLabel} · ${label}`, exact ? { flow, categoryIds, exactCategory: true } : { flow, categoryIds }),
  });
  const all = totals ?? [];
  // Einen einzelnen Rest gleich zeigen, „Sonstige“ wäre dafür nur ein Umweg.
  const shown = all.length > max + 1 ? all.slice(0, max) : all;
  const rest = all.slice(shown.length);
  const items = shown.map((c) =>
    item(
      String(c.categoryId ?? "none"),
      c.name ? translateCategoryName({ name: c.name, template_key: c.templateKey }) : t("uebersicht:uncategorized"),
      c.cents,
      c.color as ChartColor,
      [c.categoryId],
    ),
  );
  if (rest.length > 0) items.push(item("rest", t("uebersicht:other"), rest.reduce((sum, c) => sum + c.cents, 0), "other", rest.map((c) => c.categoryId)));
  return items;
}

function percent(value: number): string {
  return `${Math.round(value * 100)} %`;
}

function deltaDetailed(current: number, previous: number, label: string, unchanged: string): string {
  if (current === previous) return `${unchanged} ${label}`;
  const share = previous === 0 ? "" : ` (${formatPercent((current - previous) / Math.abs(previous), { signed: true, digits: 0 })})`;
  return `${formatEurSigned(current - previous)}${share} ${label}`;
}

function periodAnchors(type: PeriodType, anchorIso: string, count = 6) {
  const anchor = new Date(`${anchorIso}T00:00:00`);
  const anchors: { label: string; from: string; to: string }[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    let shifted = anchor;
    for (let step = 0; step < offset; step += 1) {
      shifted = shiftPeriod(type, shifted, -1);
    }
    anchors.push(getPeriodRange(type, shifted));
  }
  return anchors;
}

function shortMonth(iso: string, language: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(language, { month: "short" });
}

function Kpi({ label, value, change, onClick }: { label: string; value: string; change: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-start px-6 py-5 text-left transition-colors first:rounded-t-card last:rounded-b-card hover:bg-fill/60 md:first:rounded-l-card md:first:rounded-tr-none md:last:rounded-r-card md:last:rounded-bl-none">
      <span className="block text-sm text-subtle">{label}</span>
      <BigNumber className="mt-1 block text-ink">{value}</BigNumber>
      <span className="num mt-1 block text-xs text-subtle">{change}</span>
    </button>
  );
}

function Widget({
  title,
  children,
  className = "",
  action,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  return (
    <section className={`card p-6 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function UebersichtPage() {
  const { t, i18n } = useTranslation(["uebersicht", "app"]);
  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const openAddAccount = useUiStore((s) => s.openAddAccount);
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);
  const type = usePeriodStore((s) => s.scopes.uebersicht.type);
  const anchorIso = usePeriodStore((s) => s.scopes.uebersicht.anchorIso);
  const dateDisplayFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [comparisonMode, setComparisonMode] = useState<"prev_period" | "prev_year">("prev_period");
  const [cashflowCount, setCashflowCount] = useState<number>(6);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { data: hiddenWidgets, refetch: reloadHiddenWidgets } = useQuery({
    queryKey: ["dashboard-hidden-widgets"],
    queryFn: async () => new Set((await getSetting("dashboard_hidden_widgets")).split(",")),
  });
  const visibleWidgets = useMemo(() => new Set(WIDGETS.filter((key) => !hiddenWidgets?.has(key))), [hiddenWidgets]);
  const { data: assets } = useAssets(false);
  const shownAssets = useMemo(
    () =>
      (assets ?? []).filter(
        (a) => (!selectedAccountId || a.id === selectedAccountId) && (!selectedPersonId || a.owner_ids.includes(selectedPersonId)),
      ),
    [assets, selectedAccountId, selectedPersonId],
  );

  const period = getPeriodRange(type, new Date(`${anchorIso}T00:00:00`));
  const filter = useMemo(
    () => ({
      assetId: selectedAccountId,
      personId: selectedPersonId,
      from: period.from,
      to: period.to,
    }),
    [selectedAccountId, selectedPersonId, period.from, period.to],
  );
  const cashflowPeriods = useMemo(() => periodAnchors(type, anchorIso, cashflowCount), [type, anchorIso, cashflowCount]);

  const { data: kpis } = useQuery({
    queryKey: ["dashboard-kpis", filter, type, comparisonMode],
    queryFn: () => getDashboardKpis(filter, type, comparisonMode),
  });
  const { data: categoryExpenses } = useQuery({
    queryKey: ["dashboard-category-expenses", filter],
    queryFn: () => getCategoryTotals(filter, "expense"),
  });
  const { data: categoryIncome } = useQuery({
    queryKey: ["dashboard-category-expenses", filter, "income"],
    // Steckt alles unter „Einnahmen“, sagt erst die Unterkategorie (Gehalt, Kindergeld …) etwas aus.
    queryFn: async () => {
      const main = await getCategoryTotals(filter, "income");
      return main.length > 1 ? { totals: main, exact: false } : { totals: await getCategoryTotals(filter, "income", "sub"), exact: true };
    },
  });
  const { data: cashflow } = useQuery({
    queryKey: ["dashboard-cashflow", selectedAccountId, selectedPersonId, cashflowPeriods],
    queryFn: () =>
      getCashflowSeries(
        { assetId: selectedAccountId, personId: selectedPersonId },
        cashflowPeriods,
      ),
  });
  const { data: savingByPurpose } = useQuery({
    queryKey: ["dashboard-saving-by-purpose", filter],
    queryFn: () => getSavingByPurpose(filter),
  });
  const { data: personComparison } = useQuery({
    queryKey: ["dashboard-person-comparison", filter],
    queryFn: () => getPersonComparison(filter),
  });
  const { data: plannedContracts } = useQuery({
    queryKey: ["dashboard-planned-contracts"],
    queryFn: () => getPlannedContracts(6),
  });
  const { data: freshness } = useQuery({
    queryKey: ["dashboard-freshness", selectedAccountId, selectedPersonId],
    queryFn: () => getDashboardFreshness({ assetId: selectedAccountId, personId: selectedPersonId }),
  });
  const { data: focusCollection } = useQuery({
    queryKey: ["dashboard-focus-collection"],
    queryFn: getFocusCollection,
  });

  const show = useCallback<OpenTransactions>(
    (label, scope, shownPeriod = { type, anchorIso }) => openTransactions({ label, scope, period: shownPeriod ?? undefined }),
    [openTransactions, type, anchorIso],
  );
  const expenseItems = useMemo<DonutItem[]>(() => categoryItems(categoryExpenses, "expense", MAX_CATEGORIES, t, show), [categoryExpenses, t, show]);
  const incomeItems = useMemo<FlowItem[]>(() => categoryItems(categoryIncome?.totals, "income", MAX_SOURCES, t, show, categoryIncome?.exact), [categoryIncome, t, show]);
  const openIncome = () => show(t("uebersicht:income"), { flow: "income" });
  const openExpenses = () => show(t("uebersicht:expenses"), { flow: "expense" });
  const openSaved = () => show(t("uebersicht:saved"), { flow: "saving" });
  const leftCents = kpis ? kpis.incomeCents - kpis.expensesCents - kpis.savingCents : 0;
  // Mehr erstattet als ausgegeben: Das Geld kommt dann aus dieser Kategorie herein.
  const refundCents = expenseItems.reduce((sum, i) => sum + Math.max(0, -i.cents), 0);

  const totalNetCashflow = (cashflow ?? []).reduce((sum, p) => sum + p.incomeCents - p.expensesCents, 0);

  const compLabel = comparisonMode === "prev_year" ? t("uebersicht:trend.vsLastYear") : t(`uebersicht:trend.previous.${type}`);

  async function toggleWidget(key: WidgetKey) {
    const hidden = WIDGETS.filter((w) => (w === key ? visibleWidgets.has(w) : !visibleWidgets.has(w)));
    await setSetting("dashboard_hidden_widgets", hidden.join(","));
    await reloadHiddenWidgets();
  }

  if (assets?.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <div>
          <h1 className="page-title">{t("uebersicht:empty.title")}</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-subtle">{t("uebersicht:empty.description")}</p>
        </div>
        <Button onClick={() => openAddAccount()}>
          <Plus />
          {t("uebersicht:empty.action")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("uebersicht:title")}
        details={[
          freshness?.oldestLastImportAt && t("uebersicht:freshness.dataUntil", { date: formatDate(freshness.oldestLastImportAt.slice(0, 10), dateDisplayFormat) }),
          freshness?.latestImportAt && t("uebersicht:freshness.lastImport", { date: formatDate(timestampToIsoDate(freshness.latestImportAt), dateDisplayFormat) }),
        ]}
      >
          <Button variant="ghost" onClick={() => setSettingsOpen(true)}>
            <Settings2 />
            {t("uebersicht:customize.button")}
          </Button>
      </PageHeader>

      {visibleWidgets.has("net_worth") && shownAssets.length > 0 && <NetWorthCard assets={shownAssets} />}

      {/* Bleibt eine Karte allein in ihrer Zeile, füllt sie sie aus. */}
      <div className="flex flex-wrap gap-4 empty:hidden [&>*]:min-w-0 [&>*]:grow [&>*]:basis-[280px]">
        {visibleWidgets.has("outlook") && <OutlookCard />}
        {visibleWidgets.has("depot") && <DepotCard assets={shownAssets} />}
        {visibleWidgets.has("news") && <NewsCard />}
      </div>

      <PeriodSwitcher scope="uebersicht" />

      {visibleWidgets.has("kpis") && (
        <div className="card grid grid-cols-1 divide-y divide-border md:grid-cols-3 md:divide-x md:divide-y-0">
          <Kpi
            label={t("uebersicht:income")}
            value={formatEur(kpis?.incomeCents ?? 0)}
            change={deltaDetailed(kpis?.incomeCents ?? 0, kpis?.previousIncomeCents ?? 0, compLabel, t("uebersicht:trend.unchanged"))}
            onClick={openIncome}
          />
          <Kpi
            label={t("uebersicht:expenses")}
            value={formatEur(kpis?.expensesCents ?? 0)}
            change={deltaDetailed(kpis?.expensesCents ?? 0, kpis?.previousExpensesCents ?? 0, compLabel, t("uebersicht:trend.unchanged"))}
            onClick={openExpenses}
          />
          <Kpi
            label={t("uebersicht:saved")}
            value={formatEur(kpis?.savingCents ?? 0)}
            change={
              kpis && kpis.incomeCents > 0
                ? t("uebersicht:savingRate", { rate: percent(kpis.savingRate) })
                : deltaDetailed(kpis?.savingCents ?? 0, kpis?.previousSavingCents ?? 0, compLabel, t("uebersicht:trend.unchanged"))
            }
            onClick={openSaved}
          />
        </div>
      )}

      {visibleWidgets.has("money_flow") && (
        <MoneyFlowCard
          sources={[
            ...incomeItems,
            { key: "refunds", label: t("uebersicht:refunds"), cents: refundCents, color: "other" },
            { key: "withdrawn", label: t("uebersicht:fromSavings"), cents: -(kpis?.savingCents ?? 0), color: "positive", onClick: openSaved },
            { key: "reserves", label: t("uebersicht:fromReserves"), cents: -leftCents, color: "negative" },
          ]}
          targets={[
            ...expenseItems,
            { key: "saved", label: t("uebersicht:saved"), cents: kpis?.savingCents ?? 0, color: "positive", onClick: openSaved },
            { key: "left", label: t("uebersicht:leftOver"), cents: leftCents, color: "subtle" },
          ]}
          centerLabel={leftCents < 0 ? t("uebersicht:flowTotal") : t("uebersicht:income")}
          period={period.label}
        />
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
        <div className="space-y-4">
          {visibleWidgets.has("category_expenses") && (
            <Widget
              title={t("uebersicht:widgets.category_expenses")}
            >
              {expenseItems.length > 0 ? (
                <Donut items={expenseItems} centerLabel={t("uebersicht:expenses")} />
              ) : (
                <p className="text-sm text-subtle">{t("uebersicht:noExpenses")}</p>
              )}
            </Widget>
          )}

          {visibleWidgets.has("cashflow") && (
            <Widget
              title={t("uebersicht:widgets.cashflow")}
              action={
                <Segmented
                  label={t("uebersicht:cashflowPeriods")}
                  value={cashflowCount}
                  options={[3, 6, 12, 24].map((count) => ({ value: count, label: String(count) }))}
                  onChange={setCashflowCount}
                />
              }
            >
              {cashflow && (
                <>
                  <p className="mb-3 text-sm text-subtle">
                    {t("uebersicht:netCashflow")}: <span className="num font-medium text-ink">{formatEurSigned(totalNetCashflow)}</span>
                  </p>
                  <BarChart
                    labels={cashflow.map((p) => (type === "month" ? shortMonth(p.from, i18n.language) : p.label))}
                    titles={cashflow.map((p) => p.label)}
                    series={[
                      { name: t("uebersicht:income"), color: 3, values: cashflow.map((p) => p.incomeCents) },
                      { name: t("uebersicht:expenses"), color: 2, values: cashflow.map((p) => p.expensesCents) },
                    ]}
                    extraRows={(i) => [
                      { name: t("uebersicht:netCashflow"), value: formatEurSigned(cashflow[i].incomeCents - cashflow[i].expensesCents), strong: true },
                    ]}
                    label={t("uebersicht:widgets.cashflow")}
                    height={250}
                    onSelect={(i, series) => {
                      const flow = series === null ? undefined : (["income", "expense"] as const)[series];
                      const label = flow === undefined ? t("uebersicht:widgets.cashflow") : t(flow === "income" ? "uebersicht:income" : "uebersicht:expenses");
                      show(label, { flow }, { type, anchorIso: cashflow[i].from });
                    }}
                    format={formatEur}
                    formatAxis={formatAxisAmount}
                  />
                </>
              )}
            </Widget>
          )}
        </div>

        <div className="space-y-4">
          {visibleWidgets.has("collection_focus") && focusCollection && (
            <Widget
              title={t("uebersicht:widgets.collection_focus")}
              action={
                <Button variant="ghost" size="sm" onClick={() => navigate("sammlungen")}>
                  {t("uebersicht:open")}
                </Button>
              }
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-base font-semibold text-ink">{focusCollection.name}</div>
                  <p className="text-sm text-subtle">{focusCollection.count} {t("uebersicht:transactions")}</p>
                </div>
                <div className="num text-right font-semibold text-ink">
                  {formatEur(focusCollection.sumCents)}
                </div>
              </div>
              {focusCollection.isGoal && focusCollection.targetCents && (
                <Progress
                  className="mt-4 bg-fill"
                  value={Math.min(100, Math.abs(focusCollection.sumCents) / focusCollection.targetCents * 100)}
                />
              )}
            </Widget>
          )}

          {visibleWidgets.has("saving_by_purpose") && (
            <Widget title={t("uebersicht:widgets.saving_by_purpose")}>
              <div className="space-y-3">
                {(savingByPurpose ?? []).length === 0 && (
                  <p className="text-sm text-subtle">{t("uebersicht:noSavings")}</p>
                )}
                {(savingByPurpose ?? []).map((item) => {
                  const value = item.targetCents ? Math.min(100, (item.cents / item.targetCents) * 100) : 100;
                  return (
                    <button
                      key={item.sparzweckId ?? "none"}
                      type="button"
                      className="row-link block w-full"
                      onClick={() => show(`${t("uebersicht:saved")} · ${item.name}`, { flow: "saving", savingPurposeId: item.sparzweckId })}
                    >
                      <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                        <span className="truncate text-ink">{item.name}</span>
                        <span className="num shrink-0 text-subtle">{formatEur(item.cents)}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-fill">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${value}%`, backgroundColor: item.color }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </Widget>
          )}

          {visibleWidgets.has("person_comparison") && (personComparison?.length ?? 0) > 1 && (
            <Widget title={t("uebersicht:widgets.person_comparison")}>
              <div className="space-y-2">
                {(personComparison ?? []).length === 0 && (
                  <p className="text-sm text-subtle">{t("uebersicht:noExpenses")}</p>
                )}
                {(personComparison ?? []).map((person) => (
                  <button
                    key={person.personId}
                    type="button"
                    className="row-link flex w-full items-center justify-between gap-3"
                    onClick={() => show(`${t("uebersicht:expenses")} · ${person.name}`, { flow: "expense", ownerId: person.personId })}
                  >
                    <span className="truncate text-sm text-ink">{person.name}</span>
                    <span className="num text-sm font-medium text-ink">{formatEur(person.cents)}</span>
                  </button>
                ))}
              </div>
            </Widget>
          )}

          {visibleWidgets.has("planned_contracts") && (
            <Widget
              title={t("uebersicht:widgets.planned_contracts")}
              action={
                <Button variant="ghost" size="sm" onClick={() => navigate("vertraege")}>
                  {t("uebersicht:contracts")}
                </Button>
              }
            >
              <div className="space-y-2">
                {(plannedContracts ?? []).length === 0 && (
                  <p className="text-sm text-subtle">{t("uebersicht:noPlanned")}</p>
                )}
                {(plannedContracts ?? []).map((contract) => {
                  const dueDate = nextDueDate(contract.lastPaymentDate, contract.interval);
                  return (
                    <button
                      key={contract.id}
                      type="button"
                      className="row-link flex w-full items-center justify-between gap-3 text-left"
                      onClick={() => show(contract.name, { contractId: contract.id }, null)}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-ink">{contract.name}</div>
                        <div className="truncate text-xs text-subtle">
                          {contract.categoryName
                            ? translateCategoryName({ name: contract.categoryName, template_key: contract.categoryTemplateKey })
                            : t("uebersicht:noCategory")}
                          {dueDate ? ` · ${formatDate(dueDate, dateDisplayFormat)}` : ""}
                        </div>
                      </div>
                      <span className="num shrink-0 text-sm font-semibold text-ink">
                        {formatEur(contract.amountCents)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Widget>
          )}
        </div>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("uebersicht:customize.title")}</DialogTitle>
          </DialogHeader>
          <div className="flex items-center justify-between gap-3 text-sm text-ink">
            {t("uebersicht:customize.compare")}
          <Segmented
              label={t("uebersicht:customize.compare")}
              value={comparisonMode}
              options={[
                { value: "prev_period", label: t("uebersicht:customize.period") },
                { value: "prev_year", label: t("uebersicht:customize.year") },
              ]}
              onChange={setComparisonMode}
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {WIDGETS.map((key) => (
              <label key={key} className="flex items-center gap-3 rounded-control border border-border px-3 py-2 text-sm text-ink">
                <Checkbox checked={visibleWidgets.has(key)} onCheckedChange={() => void toggleWidget(key)} />
                <span>{t(`uebersicht:widgets.${key}`)}</span>
              </label>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

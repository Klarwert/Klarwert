import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Pencil, Plus, Target } from "lucide-react";
import { Card } from "@/components/Card";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useCategories, translateCategoryName } from "@/hooks/useCategories";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useNavigationStore } from "@/stores/navigationStore";
import { usePeriodStore } from "@/stores/periodStore";
import { todayIso } from "@/lib/dates";
import { formatEur, formatEurCompact } from "@/lib/money";
import { AVERAGE_MONTHS, lastFullMonths, suggestedLimitCents } from "@/lib/planning";
import { cn } from "@/lib/utils";
import { getCategoryTotals } from "@/db/repositories/dashboard";
import { listBudgets, type BudgetSummary } from "@/db/repositories/budgets";
import { BudgetEditorModal } from "@/features/budgets/BudgetEditorModal";

type Tone = "ok" | "close" | "over";
const BADGE: Record<Tone, string> = {
  ok: "bg-positive/15 text-positive hover:bg-positive/15",
  close: "bg-warning/15 text-warning hover:bg-warning/15",
  over: "bg-negative/15 text-negative hover:bg-negative/15",
};
const BAR: Record<Tone, string> = { ok: "bg-brand", close: "bg-warning", over: "bg-negative" };
const HISTORY_HEIGHT = 48;
const MAX_SUGGESTIONS = 6;
/** Für ein paar Euro im Monat lohnt sich kein Budget. */
const MIN_AVERAGE_CENTS = 2_000;

const usageTone = (usage: number): Tone => (usage >= 1 ? "over" : usage >= 0.8 ? "close" : "ok");

function BudgetCard({ budget, onEdit }: { budget: BudgetSummary; onEdit: () => void }) {
  const { t } = useTranslation(["budgets", "app"]);
  const tone = usageTone(budget.usage);
  const usagePercent = Math.round(budget.usage * 100);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const category = translateCategoryName({ name: budget.categoryName, template_key: budget.categoryTemplateKey });
  const maxHistory = Math.max(...budget.history.flatMap((point) => [point.limitCents, point.spentCents]), 1);

  return (
    <div className="card card-link relative p-4">
      {/* Die ganze Karte öffnet die Buchungen, nur der Stift liegt darüber. */}
      <button
        type="button"
        aria-label={`${category}: ${t("app:common.showTransactions")}`}
        className="absolute inset-0 rounded-card"
        onClick={() =>
          openTransactions({
            label: `${t("title")} · ${category}`,
            scope: { flow: "expense", categoryIds: [budget.category_id] },
            period: { type: budget.period_type, anchorIso: budget.periodFrom },
          })
        }
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="inline-block size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: budget.categoryColor }}
            />
            <h2 className="truncate text-sm font-semibold text-ink">
              {budget.parentName ? `${translateCategoryName({ name: budget.parentName, template_key: budget.parentTemplateKey })} · ` : ""}
              {category}
            </h2>
          </div>
          <p className="mt-1 text-xs text-subtle">
            {t(`period.${budget.period_type}`)} · {budget.periodLabel}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Badge className={BADGE[tone]}>{usagePercent} %</Badge>
          <Button size="icon" variant="ghost" className="relative size-7" aria-label={t("edit")} onClick={onEdit}>
            <Pencil className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <span className="num text-lg font-semibold text-ink">
            {formatEur(budget.spentCents)}
          </span>
          <span className="num text-sm text-subtle">{t("ofLimit", { limit: formatEur(budget.limit_cents) })}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-fill">
          <div
            className={cn("h-full rounded-full", BAR[tone])}
            style={{ width: `${Math.min(100, budget.usage * 100)}%` }}
          />
        </div>
        <div className={cn("mt-2 text-xs", budget.remainingCents >= 0 ? "text-subtle" : "text-negative")}>
          {budget.remainingCents >= 0
            ? t("remaining_budget", { amount: formatEur(budget.remainingCents) })
            : t("over_budget", { amount: formatEur(Math.abs(budget.remainingCents)) })}
        </div>
      </div>

      {/* Gestrichelt: das Limit. Rot ist, was darüber lag. */}
      <div role="img" aria-label={t("history")} className="relative mt-5 flex items-end gap-1.5" style={{ height: HISTORY_HEIGHT }}>
        <span className="absolute inset-x-0 border-t border-dashed border-subtle/50" style={{ bottom: (budget.limit_cents / maxHistory) * HISTORY_HEIGHT }} />
        {budget.history.map((point) => (
          <span
            key={point.label}
            className={cn("flex-1 rounded-t-[4px]", point.spentCents > point.limitCents ? "bg-negative/70" : "bg-brand/30")}
            style={{ height: Math.max(2, (point.spentCents / maxHistory) * HISTORY_HEIGHT) }}
            title={`${point.label}: ${formatEur(point.spentCents)}`}
          />
        ))}
      </div>
    </div>
  );
}

export function BudgetsPage() {
  const { t } = useTranslation(["budgets", "app"]);
  const queryClient = useQueryClient();
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);
  const anchorIso = usePeriodStore((s) => s.scopes.budgets.anchorIso);
  const { data: categories } = useCategories();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetSummary | null>(null);

  const [prefill, setPrefill] = useState<{ categoryId: number; limitCents: number } | null>(null);
  const { data: budgets, isLoading } = useQuery({
    queryKey: ["budgets", anchorIso, selectedAccountId, selectedPersonId],
    queryFn: () =>
      listBudgets(anchorIso, {
        assetId: selectedAccountId,
        personId: selectedPersonId,
      }),
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["budgets"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard-kpis"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard-category-expenses"] });
  }

  // Vorschläge aus den eigenen Ausgaben, ohne Kategorien, für die (samt Ober- und Unterkategorie) schon ein Budget gilt.
  const { data: averages } = useQuery({
    queryKey: ["dashboard-category-expenses", "budget-suggestions", selectedAccountId, selectedPersonId, todayIso()],
    queryFn: () => getCategoryTotals({ assetId: selectedAccountId, personId: selectedPersonId, ...lastFullMonths(todayIso()) }, "expense", "sub"),
  });
  const suggestions = useMemo(() => {
    const byId = new Map((categories ?? []).map((category) => [category.id, category]));
    const covered = new Set((budgets ?? []).flatMap((b) => [b.category_id, byId.get(b.category_id)?.parent_id ?? b.category_id]));
    return (averages ?? []).flatMap((total) => {
      const category = total.categoryId === null ? undefined : byId.get(total.categoryId);
      const averageCents = Math.round(total.cents / AVERAGE_MONTHS);
      if (!category || category.is_system === 1 || averageCents < MIN_AVERAGE_CENTS) return [];
      if (covered.has(category.id) || (category.parent_id !== null && (budgets ?? []).some((b) => b.category_id === category.parent_id))) return [];
      return { category, averageCents, limitCents: suggestedLimitCents(averageCents) };
    }).slice(0, MAX_SUGGESTIONS);
  }, [averages, budgets, categories]);

  const overLimitCount = (budgets ?? []).filter((budget) => budget.usage >= 1).length;
  const warningCount = (budgets ?? []).filter((budget) => budget.usage >= 0.8 && budget.usage < 1).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        details={[t("count", { count: budgets?.length ?? 0 }), warningCount > 0 && t("nearLimit", { count: warningCount }), overLimitCount > 0 && t("overLimit", { count: overLimitCount })]}
      >
        <Button
          variant="secondary"
          onClick={() => {
            setEditing(null);
            setEditorOpen(true);
          }}
        >
          <Plus className="size-4" />
          {t("addBtn")}
        </Button>
      </PageHeader>

      {overLimitCount > 0 && (
        <div className="flex items-center gap-2 rounded-control border border-negative/20 bg-negative/10 px-3 py-2 text-sm text-negative">
          <AlertTriangle className="size-4" />
          {t("overLimitAlert", { count: overLimitCount })}
        </div>
      )}

      {isLoading && <p className="text-sm text-subtle">{t("loading")}</p>}

      {!isLoading && budgets && budgets.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {budgets.map((budget) => (
            <BudgetCard
              key={budget.id}
              budget={budget}
              onEdit={() => {
                setEditing(budget);
                setEditorOpen(true);
              }}
            />
          ))}
        </div>
      )}

      {!isLoading && (!budgets || budgets.length === 0) && (
        <div className="card p-8 text-center">
          <Target className="mx-auto size-8 text-brand" />
          <h2 className="mt-3 font-semibold tracking-tight text-lg text-ink">{t("noBudgets")}</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-subtle">
            {t("noBudgetsDesc")}
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setEditing(null);
              setEditorOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t("addBudget")}
          </Button>
        </div>
      )}

      {suggestions.length > 0 && (
        <Card title={t("suggestions.title")} description={t("suggestions.description")}>
          <ul className="divide-y divide-border/60">
            {suggestions.map(({ category, averageCents, limitCents }) => (
              <li key={category.id} className="flex items-center gap-3 py-2 text-sm first:pt-0 last:pb-0">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: category.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-ink">{translateCategoryName(category)}</span>
                <span className="num hidden text-subtle sm:block">{t("suggestions.average", { amount: formatEur(averageCents) })}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="num"
                  onClick={() => {
                    setEditing(null);
                    setPrefill({ categoryId: category.id, limitCents });
                    setEditorOpen(true);
                  }}
                >
                  {t("suggestions.use", { amount: formatEurCompact(limitCents) })}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <BudgetEditorModal
        open={editorOpen}
        budget={editing}
        prefill={prefill}
        onOpenChange={(open) => {
          setEditorOpen(open);
          if (!open) {
            setEditing(null);
            setPrefill(null);
          }
        }}
        onSaved={invalidate}
      />
    </div>
  );
}

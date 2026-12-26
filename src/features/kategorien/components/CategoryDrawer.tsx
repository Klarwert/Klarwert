import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CategoryIcon } from "@/components/CategoryIcon";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getRulesForCategory, type RuleWithConditions } from "@/db/repositories/rules";
import { countTransactions } from "@/db/repositories/transactions";
import type { Category } from "@/db/types";
import { RuleEditorModal } from "@/features/kategorien/components/RuleEditorModal";
import { translateCategoryName, useCategories } from "@/hooks/useCategories";
import { todayIso } from "@/lib/dates";
import { formatEur } from "@/lib/money";
import { useNavigationStore } from "@/stores/navigationStore";

interface CategoryDrawerProps {
  category: Category;
  /** Summe des laufenden Jahres samt Unterkategorien */
  yearCents: number;
  onClose: () => void;
  onEdit: (category: Category) => void;
  onRemove: (category: Category) => void;
}

/** Alles zu einer Kategorie: ihre Buchungen, ihre Regeln und bei eigenen das Bearbeiten. */
export function CategoryDrawer({ category, yearCents, onClose, onEdit, onRemove }: CategoryDrawerProps) {
  const { t } = useTranslation(["kategorien", "app"]);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const [editingRule, setEditingRule] = useState<RuleWithConditions | "new" | null>(null);
  const { data: categories } = useCategories();
  const main = categories?.find((c) => c.id === category.parent_id);
  const isOpen = category.is_system === 1;
  const categoryIds = [isOpen ? null : category.id];
  const isOwn = category.is_template === 0 && category.is_system === 0;

  const { data: count = 0 } = useQuery({ queryKey: ["category-usage", category.id], queryFn: () => countTransactions({ scope: { categoryIds } }) });
  const { data: rules, refetch: refetchRules } = useQuery({ queryKey: ["category-rules", category.id], queryFn: () => getRulesForCategory(category.id) });

  const label = translateCategoryName(category);
  const show = (thisYear: boolean) => openTransactions({ label, scope: { categoryIds }, period: thisYear ? { type: "year", anchorIso: todayIso() } : undefined });

  return (
    <>
      <Sheet open onOpenChange={(open) => !open && onClose()}>
        <SheetContent className="w-[430px] overflow-y-auto sm:max-w-[430px]">
          <SheetHeader className="flex-row items-center gap-3 space-y-0 pr-8 text-left">
            <CategoryIcon categoryId={category.id} categories={categories} className="size-10" />
            <div className="min-w-0">
              <SheetTitle className="truncate">{label}</SheetTitle>
              {main && <p className="truncate text-sm text-subtle">{translateCategoryName(main)}</p>}
            </div>
          </SheetHeader>

          <div className="mt-6 space-y-6 text-sm">
            <div className="space-y-1">
              <button type="button" disabled={yearCents === 0 && count === 0} onClick={() => show(true)} className="row-link flex items-center justify-between disabled:pointer-events-none">
                <span className="text-subtle">{t("categories.inYear", { year: new Date().getFullYear() })}</span>
                <span className="num font-medium text-ink">{formatEur(yearCents)}</span>
              </button>
              <button type="button" disabled={count === 0} onClick={() => show(false)} className="row-link flex items-center justify-between disabled:pointer-events-none">
                <span className="text-subtle">{t("categories.allBookings")}</span>
                <span className="num text-ink">{count}</span>
              </button>
            </div>

            {isOpen && <p className="text-subtle">{t("categories.openHint")}</p>}

            {!isOpen && <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="font-medium text-ink">{t("rules.title")}</span>
                <Button size="sm" variant="ghost" onClick={() => setEditingRule("new")}>
                  <Plus className="size-4" />
                  {t("rules.add")}
                </Button>
              </div>
              <div className="space-y-2">
                {rules?.map((rule) => (
                  <button key={rule.id} type="button" onClick={() => setEditingRule(rule)} className="w-full rounded-control border border-border p-2 text-left text-xs hover:bg-accent">
                    {rule.groups
                      .map((g) => g.conditions.map((c) => `${t("rules.condition.field." + c.field, c.field)} ${t("rules.condition.operator." + c.operator, c.operator)} "${c.value}"`).join(` ${t("rules.and")} `))
                      .join(` ${t("rules.or")} `)}
                  </button>
                ))}
                {rules?.length === 0 && <p className="text-xs text-subtle">{t("rules.noRules")}</p>}
              </div>
            </div>}

            {isOwn && (
              <div className="flex gap-2 border-t border-border pt-4">
                <Button variant="secondary" onClick={() => onEdit(category)}>
                  <Pencil />
                  {t("categories.editLabel")}
                </Button>
                <Button variant="ghost" onClick={() => onRemove(category)}>
                  {count > 0 ? <EyeOff /> : <Trash2 />}
                  {t(count > 0 ? "categories.hide" : "app:common.delete")}
                </Button>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <RuleEditorModal
        open={editingRule !== null}
        rule={editingRule === "new" ? null : editingRule}
        defaultCategoryId={category.id}
        onOpenChange={(open) => !open && setEditingRule(null)}
        onSaved={() => void refetchRules()}
      />
    </>
  );
}

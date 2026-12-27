import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { countCategoryUsage, deleteCategory, getCategoryYearSums, restoreDefaultCategories, setCategoryHidden } from "@/db/repositories/categories";
import { logSoftDelete } from "@/db/repositories/historyLog";
import { getTransactionTotals } from "@/db/repositories/transactions";
import type { Category } from "@/db/types";
import { CategoryCards } from "@/features/kategorien/components/CategoryCards";
import { CategoryDrawer } from "@/features/kategorien/components/CategoryDrawer";
import { CategoryEditorModal } from "@/features/kategorien/components/CategoryEditorModal";
import { HaendlerSection } from "@/features/kategorien/components/HaendlerSection";
import { RulesManagerDrawer } from "@/features/kategorien/components/RulesManagerDrawer";
import { SparzweckSection } from "@/features/kategorien/components/SparzweckSection";
import { TagSection } from "@/features/kategorien/components/TagSection";
import { CategoryVisibilityDrawer } from "@/features/kategorien/components/CategoryVisibilityDrawer";
import { translateCategoryName, useCategories } from "@/hooks/useCategories";
import { matchCategory } from "@/lib/categorySearch";
import { showErrorToast } from "@/lib/errorToast";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";

const NO_CATEGORIES: Category[] = [];
const TABS = ["kategorien", "sparzwecke", "tags", "haendler"] as const;
const TAB_TITLE = { kategorien: "categories.title", sparzwecke: "sparzwecke.title", tags: "tags.title", haendler: "merchants.title" } as const;

export function KategorienPage() {
  const { t } = useTranslation(["kategorien", "app"]);
  const queryClient = useQueryClient();
  const { data: categories = NO_CATEGORIES } = useCategories();
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);

  const [tab, setTab] = useState<(typeof TABS)[number]>("kategorien");
  const [scope, setScope] = useState<"all" | "own">("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [selected, setSelected] = useState<Category | null>(null);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);

  const year = new Date().getFullYear();
  const { data: yearSums } = useQuery({
    queryKey: ["category-year-sums", year, selectedAccountId, selectedPersonId],
    queryFn: () => getCategoryYearSums(year, selectedAccountId, selectedPersonId),
  });

  const system = categories.find((c) => c.is_system === 1);
  const { data: open } = useQuery({
    queryKey: ["transactions-count", "uncategorized", year, selectedAccountId, selectedPersonId],
    queryFn: () => getTransactionTotals({ assetId: selectedAccountId, personId: selectedPersonId, dateFrom: `${year}-01-01`, dateTo: `${year}-12-31`, scope: { categoryIds: [null] } }),
  });
  const openCount = open?.count ?? 0;
  const sums = useMemo(() => {
    const all = new Map(yearSums);
    if (system) all.set(system.id, open?.sumCents ?? 0);
    return all;
  }, [yearSums, system, open]);

  const groups = useMemo(() => {
    const matches = (c: Category) => matchCategory(c, translateCategoryName(c), translateCategoryName(c), search) !== null;
    return categories
      .filter((c) => c.parent_id === null)
      .map((main) => {
        const children = categories.filter((c) => c.parent_id === main.id && (scope === "all" || c.is_template === 0));
        // Passt die Hauptkategorie selbst, gehören alle ihre Unterkategorien zum Ergebnis.
        return { main, children: matches(main) ? children : children.filter(matches), fits: matches(main) && (scope === "all" || (main.is_template === 0 && main.is_system === 0)) };
      })
      .filter((group) => group.fits || group.children.length > 0)
      // Gibt es etwas zuzuordnen, steht es ganz oben.
      .sort((a, b) => (openCount > 0 ? b.main.is_system - a.main.is_system : 0));
  }, [categories, scope, search, openCount]);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["categories"] });

  async function handleRemove(category: Category) {
    const children = categories.filter((c) => c.parent_id === category.id);
    const count = (await Promise.all([category, ...children].map((c) => countCategoryUsage(c.id)))).reduce((sum, n) => sum + n, 0);
    if (count === 0) return setDeleteTarget(category);
    await setCategoryHidden(category.id, true);
    toast.info(t("categories.hidden", { name: translateCategoryName(category), count }));
    setSelected(null);
    invalidate();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const name = translateCategoryName(deleteTarget);
    await deleteCategory(deleteTarget.id);
    await logSoftDelete("categories", deleteTarget.id, t("categories.deletedLog", { name }));
    toast.success(t("categories.deleted", { name }));
    setDeleteTarget(null);
    setSelected(null);
    invalidate();
  }

  async function handleRestoreDefaults() {
    try {
      await restoreDefaultCategories();
      invalidate();
      toast.success(t("categories.restored"));
    } catch (e) {
      showErrorToast(t("categories.restoreError", { error: String(e) }));
    }
  }

  const yearCentsOf = (category: Category) => categories.filter((c) => c.parent_id === category.id).reduce((sum, c) => sum + (sums.get(c.id) ?? 0), sums.get(category.id) ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} />
      <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)} className="w-full">
        <TabsList className="grid w-full max-w-2xl grid-cols-4">
          {TABS.map((key) => (
            <TabsTrigger key={key} value={key}>
              {t(TAB_TITLE[key])}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="kategorien" className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
              <Input className="pl-9" value={search} aria-label={t("app:common.search")} placeholder={t("app:common.search")} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Button variant="secondary" onClick={() => setEditing("new")}>
              <Plus />
              {t("categories.addBtn")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" aria-label={t("app:common.actions")}>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => setRulesOpen(true)}>{t("categories.manageRules")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setVisibilityOpen(true)}>{t("categories.visibility")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleRestoreDefaults()}>{t("categories.restoreDefaults")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="ml-auto text-sm text-subtle">{t("categories.amountsFrom", { year })}</span>
            <Segmented
              label={t("categories.title")}
              value={scope}
              options={[
                { value: "all", label: t("categories.scopeAll") },
                { value: "own", label: t("categories.scopeOwn") },
              ]}
              onChange={setScope}
            />
          </div>
          {groups.length > 0 ? (
            <CategoryCards categories={categories} groups={groups} sums={sums} openCount={openCount} collapseUnused={scope === "all" && !search.trim()} onSelect={setSelected} />
          ) : (
            <p className="card p-5 text-sm text-subtle">{t(scope === "own" && !search ? "categories.noOwn" : "categories.noResults")}</p>
          )}
        </TabsContent>

        <TabsContent value="sparzwecke" className="mt-6">
          <SparzweckSection />
        </TabsContent>
        <TabsContent value="tags" className="mt-6">
          <TagSection />
        </TabsContent>
        <TabsContent value="haendler" className="mt-6">
          <HaendlerSection />
        </TabsContent>
      </Tabs>

      {selected && (
        <CategoryDrawer
          category={categories.find((c) => c.id === selected.id) ?? selected}
          yearCents={yearCentsOf(selected)}
          onClose={() => setSelected(null)}
          onEdit={setEditing}
          onRemove={(category) => void handleRemove(category)}
        />
      )}
      <CategoryEditorModal open={editing !== null} category={editing === "new" ? null : editing} onOpenChange={(open) => !open && setEditing(null)} onSaved={invalidate} />
      <CategoryVisibilityDrawer open={visibilityOpen} onOpenChange={setVisibilityOpen} />
      <RulesManagerDrawer open={rulesOpen} onOpenChange={setRulesOpen} />
      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={`"${translateCategoryName(deleteTarget)}" ${t("app:common.delete")}?`}
          description={t("categories.deleteConfirm", { name: translateCategoryName(deleteTarget) })}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  );
}

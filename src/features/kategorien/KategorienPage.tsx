import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Plus, EyeOff, Trash2, Search } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useCategories, translateCategoryName } from "@/hooks/useCategories";
import { useRules } from "@/hooks/useRules";
import { getCategoryYearSums, countCategoryUsage, deleteCategory, setCategoryHidden, restoreDefaultCategories } from "@/db/repositories/categories";
import { logSoftDelete } from "@/db/repositories/historyLog";
import { CategoryEditorModal } from "@/features/kategorien/components/CategoryEditorModal";
import { CategoryDrawer } from "@/features/kategorien/components/CategoryDrawer";
import { TemplateVisibilityDrawer } from "@/features/kategorien/components/TemplateVisibilityDrawer";
import { RulesManagerDrawer } from "@/features/kategorien/components/RulesManagerDrawer";
import { SparzweckSection } from "@/features/kategorien/components/SparzweckSection";
import { TagSection } from "@/features/kategorien/components/TagSection";
import { HaendlerSection } from "@/features/kategorien/components/HaendlerSection";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useNavigationStore } from "@/stores/navigationStore";
import { todayIso } from "@/lib/dates";
import { categoryIcon } from "@/lib/categoryStyle";
import { formatEur } from "@/lib/money";
import type { Category } from "@/db/types";
import { toast } from "sonner";
import { showErrorToast } from "@/lib/errorToast";

export function KategorienPage() {
  const { t } = useTranslation(["kategorien", "app"]);
  const queryClient = useQueryClient();
  const { data: categories } = useCategories();
  const { data: rules } = useRules();
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);
  const openTransactions = useNavigationStore((s) => s.openTransactions);

  const [activeTab, setActiveTab] = useState<"kategorien" | "sparzwecke" | "tags" | "haendler">("kategorien");
  const [scope, setScope] = useState<"all" | "own">("all");
  const [search, setSearch] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [drawerCategory, setDrawerCategory] = useState<Category | null>(null);
  const [templateDrawerOpen, setTemplateDrawerOpen] = useState(false);
  const [rulesDrawerOpen, setRulesDrawerOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ category: Category; count: number } | null>(null);

  const year = new Date().getFullYear();
  const { data: yearSums } = useQuery({
    queryKey: ["category-year-sums", year, selectedAccountId, selectedPersonId],
    queryFn: () => getCategoryYearSums(year, selectedAccountId, selectedPersonId),
  });

  function ruleCount(categoryId: number): number {
    return rules?.filter((r) => r.category_id === categoryId).length ?? 0;
  }

  function invalidateCategories() {
    void queryClient.invalidateQueries({ queryKey: ["categories"] });
  }

  const topLevel = useMemo(() => {
    const visible = (categories ?? []).filter((c) => scope === "all" || c.is_template === 0);
    const searchLower = search.trim().toLowerCase();
    
    if (!searchLower) {
      return visible.filter((c) => c.parent_id === null).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    }

    // When searching, show all matching categories flat (parent + children)
    const matchingIds = new Set<number>();
    for (const c of visible) {
      const nameMatch = translateCategoryName(c).toLowerCase().includes(searchLower);
      const aliasMatch = (c.aliases ?? []).some((a) => a.toLowerCase().includes(searchLower));
      if (nameMatch || aliasMatch) {
        matchingIds.add(c.id);
        // Also show parent
        if (c.parent_id) matchingIds.add(c.parent_id);
      }
    }
    return visible.filter((c) => c.parent_id === null && matchingIds.has(c.id)).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  }, [categories, scope, search]);

  function childrenOf(parentId: number): Category[] {
    const searchLower = search.trim().toLowerCase();
    const children = (categories ?? []).filter(
      (c) => c.parent_id === parentId && (scope === "all" || c.is_template === 0),
    );
    if (!searchLower) return children;
    return children.filter((c) => {
      const nameMatch = translateCategoryName(c).toLowerCase().includes(searchLower);
      const aliasMatch = (c.aliases ?? []).some((a) => a.toLowerCase().includes(searchLower));
      return nameMatch || aliasMatch;
    });
  }

  async function handleDeleteOrHide(category: Category) {
    const count = await countCategoryUsage(category.id);
    if (count === 0) {
      setDeleteTarget({ category, count });
    } else {
      await setCategoryHidden(category.id, true);
      toast.info(t("categories.hidden", { name: translateCategoryName(category), count }));
      invalidateCategories();
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    await deleteCategory(deleteTarget.category.id);
    const deletedName = translateCategoryName(deleteTarget.category);
    await logSoftDelete("categories", deleteTarget.category.id, t("categories.deletedLog", { name: deletedName }));
    toast.success(t("categories.deleted", { name: deletedName }));
    setDeleteTarget(null);
    invalidateCategories();
  }

  function renderRow(category: Category, isChild: boolean) {
    const Icon = !isChild ? categoryIcon(category.icon) : null;
    const isOwn = category.is_template === 0 && category.is_system === 0;
    const rules = ruleCount(category.id);
    // Hauptkategorien zeigen, was samt Unterkategorien zusammenkommt.
    const members = isChild ? [category] : [category, ...(categories ?? []).filter((c) => c.parent_id === category.id)];
    const sum = members.reduce((total, c) => total + (yearSums?.get(c.id) ?? 0), 0);
    return (
      <div
        key={category.id}
        className={`flex min-h-11 items-center gap-2 border-b border-border px-4 py-1.5 last:border-0 hover:bg-accent/60 ${isChild ? "border-border/50 pl-[52px]" : ""}`}
      >
        <button
          type="button"
          onClick={() => setDrawerCategory(category)}
          className="flex flex-1 items-center gap-2 text-left"
        >
          {Icon && (
            <span className="flex size-7 items-center justify-center rounded-[8px] text-white" style={{ backgroundColor: category.color }}>
              <Icon className="size-4" />
            </span>
          )}
          <span className="text-sm text-ink">
            {translateCategoryName(category)}
          </span>
          {isOwn && <Pencil className="size-3 text-subtle" />}
        </button>
        {rules > 0 && <span className="text-xs text-subtle">{t("categories.rules", { count: rules })}</span>}
        {sum === 0 ? (
          <span className="num w-28 px-2 text-right text-sm text-subtle/60">–</span>
        ) : (
          <button
            type="button"
            title={t("app:common.showTransactions")}
            onClick={() => openTransactions({ label: translateCategoryName(category), scope: { categoryIds: [category.id] }, period: { type: "year", anchorIso: todayIso() } })}
            className={`num w-28 rounded-control px-2 py-1 text-right text-sm hover:bg-fill hover:text-brand ${isChild ? "text-subtle" : "font-medium text-ink"}`}
          >
            {formatEur(sum)}
          </button>
        )}
        {isOwn && (
          <>
            <Button
              size="icon"
              variant="ghost"
              className="size-6"
              aria-label={t("categories.editLabel")}
              onClick={() => {
                setEditingCategory(category);
                setEditorOpen(true);
              }}
            >
              <Pencil className="size-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-6"
              aria-label={t("categories.deleteLabel")}
              onClick={() => void handleDeleteOrHide(category)}
            >
              {category.is_hidden ? <EyeOff className="size-3.5" /> : <Trash2 className="size-3.5" />}
            </Button>
          </>
        )}
      </div>
    );
  }

  async function handleRestoreDefaults() {
    try {
      await restoreDefaultCategories();
      invalidateCategories();
      toast.success(t("categories.restored"));
    } catch (e) {
      showErrorToast(t("categories.restoreError", { error: String(e) }));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} />
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full">
        <TabsList className="grid w-full grid-cols-4 max-w-2xl">
          <TabsTrigger value="kategorien">{t("categories.title")}</TabsTrigger>
          <TabsTrigger value="sparzwecke">{t("sparzwecke.title")}</TabsTrigger>
          <TabsTrigger value="tags">{t("tags.title")}</TabsTrigger>
          <TabsTrigger value="haendler">{t("merchants.title")}</TabsTrigger>
        </TabsList>

        <TabsContent value="kategorien" className="mt-6 space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("app:common.search")}
                  className="h-8 w-40 pl-8 text-sm"
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEditingCategory(null);
                  setEditorOpen(true);
                }}
              >
                <Plus />
                {t("categories.addBtn")}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" aria-label={t("app:common.actions")}>
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setTemplateDrawerOpen(true)}>
                    {t("categories.manageTemplates")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handleRestoreDefaults()}>
                    {t("categories.restoreDefaults")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setRulesDrawerOpen(true)}>{t("categories.manageRules")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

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

          <div className="card overflow-hidden">
            {topLevel.map((parent) => (
              <div key={parent.id}>
                {renderRow(parent, false)}
                {childrenOf(parent.id).map((child) => renderRow(child, true))}
              </div>
            ))}
            {topLevel.length === 0 && <p className="p-3 text-sm text-subtle">{t("categories.noResults")}</p>}
          </div>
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

      <CategoryEditorModal
        open={editorOpen}
        category={editingCategory}
        onOpenChange={setEditorOpen}
        onSaved={invalidateCategories}
      />
      <CategoryDrawer category={drawerCategory} onOpenChange={(o) => !o && setDrawerCategory(null)} />
      <TemplateVisibilityDrawer open={templateDrawerOpen} onOpenChange={setTemplateDrawerOpen} />
      <RulesManagerDrawer open={rulesDrawerOpen} onOpenChange={setRulesDrawerOpen} />

      {deleteTarget && (
        <ConfirmDialog
          open={!!deleteTarget}
          onOpenChange={(o) => !o && setDeleteTarget(null)}
          title={`"${translateCategoryName(deleteTarget.category)}" ${t("app:common.delete")}?`}
          description={t("categories.deleteConfirm", { name: translateCategoryName(deleteTarget.category) })}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  );
}

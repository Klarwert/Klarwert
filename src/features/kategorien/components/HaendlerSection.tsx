import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, MoreHorizontal, Plus, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { deleteMerchant, listAllMerchants, listMerchantAliases } from "@/db/repositories/merchants";
import type { Merchant } from "@/db/types";
import { MerchantEditorModal } from "@/features/kategorien/components/MerchantEditorModal";
import { MerchantUpdateCheckDialog } from "@/features/kategorien/components/MerchantUpdateCheckDialog";
import { translateCategoryName, useCategories } from "@/hooks/useCategories";
import { cn } from "@/lib/utils";
import { useFeedbackStore } from "@/stores/feedbackStore";

const isOwn = (m: Merchant) => m.is_builtin === 0 || m.is_modified === 1;
/** Mehr liest niemand durch, dafür gibt es die Suche. */
const PAGE = 40;

/** Alle Händler, die Klarwert erkennt: mitgelieferte und eigene. */
export function HaendlerSection() {
  const { t } = useTranslation(["kategorien", "app"]);
  const queryClient = useQueryClient();
  const openFeedback = useFeedbackStore((s) => s.open);
  const { data: categories } = useCategories();
  const { data: merchants } = useQuery({ queryKey: ["merchants", "all"], queryFn: listAllMerchants });
  const { data: aliases } = useQuery({ queryKey: ["merchant-aliases"], queryFn: () => listMerchantAliases() });

  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"all" | "own">("all");
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<Merchant | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Merchant | null>(null);
  const [updateCheckOpen, setUpdateCheckOpen] = useState(false);

  const spellings = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const alias of aliases ?? []) map.set(alias.merchant_id, [...(map.get(alias.merchant_id) ?? []), alias.match_value]);
    return map;
  }, [aliases]);

  const query = search.trim().toLowerCase();
  const found = useMemo(
    () =>
      (merchants ?? [])
        .filter((m) => (scope === "all" || isOwn(m)) && (!query || m.display_name.toLowerCase().includes(query) || (spellings.get(m.id) ?? []).some((s) => s.toLowerCase().includes(query))))
        // Eigene zuerst, sonst nach Namen (so kommen sie aus der Datenbank).
        .sort((a, b) => Number(isOwn(b)) - Number(isOwn(a))),
    [merchants, spellings, query, scope],
  );

  const categoryName = (id: number | null) => {
    const category = categories?.find((c) => c.id === id);
    return category ? translateCategoryName(category) : t("merchants.noParent");
  };

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["merchants"] });
    void queryClient.invalidateQueries({ queryKey: ["merchant-aliases"] });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await deleteMerchant(deleteTarget.id);
    toast.success(t("merchants.deletedSuccess", { name: deleteTarget.display_name }));
    setDeleteTarget(null);
    invalidate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
          <Input className="pl-9" value={search} aria-label={t("merchants.search")} placeholder={t("merchants.search")} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button variant="secondary" onClick={() => setEditing("new")}>
          <Plus />
          {t("merchants.addBtn")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t("app:common.more")}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => openFeedback("merchants")}>{t("merchants.shareBtn")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setUpdateCheckOpen(true)}>{t("merchants.checkUpdate")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <InfoTooltip text={t("merchants.info")} />
        <Segmented
          className="ml-auto"
          label={t("merchants.title")}
          value={scope}
          onChange={setScope}
          options={[
            { value: "all", label: t("categories.scopeAll") },
            { value: "own", label: t("categories.scopeOwn") },
          ]}
        />
      </div>

      <ul className="card divide-y divide-border/60">
        {found.slice(0, limit).map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-1.5">
            <button type="button" onClick={() => setEditing(m)} className="flex min-w-0 flex-1 items-baseline gap-3 rounded-control py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <span className="min-w-0 truncate text-sm text-ink sm:w-[240px] sm:shrink-0">
                <span className={cn(m.is_active === 0 && "text-subtle line-through")}>{m.display_name}</span>
                {isOwn(m) && <span className="ml-2 text-xs text-brand">{t(m.is_builtin === 0 ? "merchants.origin.own" : "merchants.origin.modified")}</span>}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-subtle">{m.is_active === 0 ? t("merchants.inactive") : categoryName(m.default_category_id)}</span>
            </button>
            {m.is_builtin === 0 && (
              <Button size="icon" variant="ghost" aria-label={t("app:common.delete")} onClick={() => setDeleteTarget(m)}>
                <Trash2 className="size-4 text-subtle" />
              </Button>
            )}
            <ChevronRight className="size-4 shrink-0 text-subtle/50" aria-hidden="true" />
          </li>
        ))}
        {found.length === 0 && <li className="p-4 text-sm text-subtle">{t(query ? "app:common.noResults" : "merchants.noOwn")}</li>}
      </ul>
      {found.length > limit && (
        <Button variant="ghost" className="w-full" onClick={() => setLimit(found.length)}>
          {t("merchants.showAll", { count: found.length })}
        </Button>
      )}

      {editing && <MerchantEditorModal merchant={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={t("merchants.deleteTargetConfirm", { name: deleteTarget.display_name })}
          description={t("merchants.deleteTargetDesc")}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void handleDelete()}
        />
      )}
      <MerchantUpdateCheckDialog open={updateCheckOpen} onOpenChange={setUpdateCheckOpen} currentMerchants={merchants ?? []} categories={categories ?? []} onApplied={invalidate} />
    </div>
  );
}

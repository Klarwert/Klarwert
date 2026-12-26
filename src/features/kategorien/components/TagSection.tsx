import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Tag as TagIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { logSoftDelete } from "@/db/repositories/historyLog";
import { deleteTag, getTagUsage } from "@/db/repositories/tags";
import type { Tag } from "@/db/types";
import { TagEditorModal } from "@/features/kategorien/components/TagEditorModal";
import { useTags } from "@/hooks/useTags";
import { formatEur } from "@/lib/money";
import { useNavigationStore } from "@/stores/navigationStore";

/** Jeder Tag als Karte: was dazugehört und was es zusammen gekostet hat. Ein Klick zeigt die Buchungen. */
export function TagSection() {
  const { t } = useTranslation(["kategorien", "app"]);
  const queryClient = useQueryClient();
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const { data: tags } = useTags();
  const { data: usage } = useQuery({ queryKey: ["tag-usage"], queryFn: getTagUsage });
  const [editing, setEditing] = useState<Tag | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Tag | null>(null);

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["tags"] });
    void queryClient.invalidateQueries({ queryKey: ["tag-usage"] });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await deleteTag(deleteTarget.id);
    await logSoftDelete("tags", deleteTarget.id, t("tags.deleteLog", { name: deleteTarget.name }));
    toast.success(t("tags.deleteLog", { name: deleteTarget.name }));
    setDeleteTarget(null);
    invalidate();
  }

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-subtle">{t("tags.info")}</p>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tags?.map((tag) => {
          const { count = 0, cents = 0 } = usage?.get(tag.id) ?? {};
          return (
            <li key={tag.id} className="card card-link relative">
              <button
                type="button"
                disabled={count === 0}
                onClick={() => openTransactions({ label: tag.name, scope: { tagId: tag.id } })}
                className="flex w-full items-center gap-3 rounded-card py-4 pl-5 pr-14 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ backgroundColor: tag.color }} aria-hidden="true">
                  <TagIcon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{tag.name}</span>
                  <span className="num block truncate text-sm text-subtle">
                    {t("tags.bookings", { count })}
                    {count > 0 && ` · ${formatEur(cents)}`}
                  </span>
                </span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="absolute right-3 top-1/2 -translate-y-1/2" aria-label={t("app:common.more")}>
                    <MoreHorizontal className="size-4 text-subtle" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setEditing(tag)}>{t("app:common.edit")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDeleteTarget(tag)}>{t("app:common.delete")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="flex h-full min-h-[68px] w-full items-center justify-center gap-2 rounded-card border border-dashed border-border text-sm text-subtle transition-colors hover:border-brand hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Plus className="size-4" />
            {t("tags.addTitle")}
          </button>
        </li>
      </ul>

      <TagEditorModal open={editing !== null} tag={editing === "new" ? null : editing} onOpenChange={(open) => !open && setEditing(null)} onSaved={invalidate} />
      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={t("tags.deleteConfirmTitle", { name: deleteTarget.name })}
          description={t("tags.deleteConfirmDesc", { count: usage?.get(deleteTarget.id)?.count ?? 0 })}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  );
}

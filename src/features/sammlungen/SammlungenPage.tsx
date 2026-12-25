import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarRange, MoreHorizontal, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BigNumber } from "@/components/BigNumber";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { deleteCollection, getCollectionSummary, getCollectionTransactions, removeTransactionFromCollection } from "@/db/repositories/collections";
import { logSoftDelete } from "@/db/repositories/historyLog";
import type { Collection } from "@/db/types";
import { AddByPeriodModal } from "@/features/sammlungen/components/AddByPeriodModal";
import { CollectionEditorModal } from "@/features/sammlungen/components/CollectionEditorModal";
import { useCollections } from "@/hooks/useCollections";
import { formatDate } from "@/lib/dates";
import { formatEur } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";

export function SammlungenPage() {
  const { t } = useTranslation(["sammlungen", "app"]);
  const queryClient = useQueryClient();
  const { data: collections } = useCollections();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Collection | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);

  const { data: summaries } = useQuery({
    queryKey: ["collection-summaries", collections?.map((c) => c.id)],
    queryFn: async () => Object.fromEntries(await Promise.all((collections ?? []).map(async (c) => [c.id, await getCollectionSummary(c.id)] as const))),
    enabled: !!collections,
  });

  const active = collections?.find((c) => c.id === activeId) ?? null;

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["collections"] });
    void queryClient.invalidateQueries({ queryKey: ["collection-summaries"] });
    void queryClient.invalidateQueries({ queryKey: ["collection-transactions"] });
  }

  function edit(collection: Collection | null) {
    setEditing(collection);
    setEditorOpen(true);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await deleteCollection(deleteTarget.id);
    await logSoftDelete("collections", deleteTarget.id, t("deletedLog", { name: deleteTarget.name }));
    toast.success(t("deleted", { name: deleteTarget.name }));
    if (activeId === deleteTarget.id) setActiveId(null);
    setDeleteTarget(null);
    invalidate();
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} details={[t("description")]}>
        <Button variant="secondary" onClick={() => edit(null)}>
          <Plus /> {t("add")}
        </Button>
      </PageHeader>

      {collections?.length === 0 && <p className="card p-8 text-center text-sm text-subtle">{t("noCollections")}</p>}
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))] empty:hidden">
        {collections?.map((c) => {
          const summary = summaries?.[c.id];
          const sum = summary?.sumCents ?? 0;
          const goal = c.is_goal ? c.target_cents : null;
          return (
            <div key={c.id} className={cn("card relative p-5 transition-shadow", activeId === c.id ? "ring-2 ring-brand/70" : "hover:shadow-raised")}>
              {/* Die ganze Karte ist anklickbar, das Menü liegt darüber. */}
              <button
                type="button"
                aria-expanded={activeId === c.id}
                onClick={() => setActiveId(activeId === c.id ? null : c.id)}
                className="block w-full pr-8 text-left focus-visible:outline-none after:absolute after:inset-0 after:rounded-card focus-visible:after:ring-2 focus-visible:after:ring-ring/50"
              >
                <span className="block truncate text-sm font-medium text-ink">{c.name}</span>
                <span className="block text-xs text-subtle">
                  {t("bookings", { count: summary?.count ?? 0 })}
                  {c.status === "completed" && ` · ${t("completed")}`}
                </span>
                <BigNumber className="mt-3 block text-ink">{formatEur(sum)}</BigNumber>
              </button>
              {goal ? (
                <div className="mt-3 space-y-1.5">
                  <Progress value={Math.min(100, Math.max(0, (Math.abs(sum) / goal) * 100))} aria-label={c.name} />
                  <p className="num text-xs text-subtle">{t("goal", { target: formatEur(goal) })}</p>
                </div>
              ) : null}
              <div className="absolute right-3 top-3">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`${t("app:common.actions")}: ${c.name}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => edit(c)}>{t("app:common.edit")}</DropdownMenuItem>
                    <DropdownMenuItem className="text-negative" onSelect={() => setDeleteTarget(c)}>
                      {t("app:common.delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          );
        })}
      </div>

      {active && <CollectionBookings key={active.id} collection={active} onChanged={invalidate} />}

      <CollectionEditorModal open={editorOpen} collection={editing} onOpenChange={setEditorOpen} onSaved={invalidate} />
      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={t("deleteTitle", { name: deleteTarget.name })}
          description={t("deleteDesc")}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  );
}

function CollectionBookings({ collection, onChanged }: { collection: Collection; onChanged: () => void }) {
  const { t } = useTranslation(["sammlungen", "app"]);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [adding, setAdding] = useState(false);
  const { data: bookings } = useQuery({ queryKey: ["collection-transactions", collection.id], queryFn: () => getCollectionTransactions(collection.id) });

  return (
    <section className="card p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink">{collection.name}</h2>
        <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
          <CalendarRange /> {t("addTransactions")}
        </Button>
      </div>
      <ul className="divide-y divide-border/60">
        {bookings?.map((tx) => (
          <li key={tx.id} className="flex items-center gap-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ink">{tx.counterparty}</span>
              <span className="block text-xs text-subtle">{formatDate(tx.booking_date, dateFormat)}</span>
            </span>
            <span className="num text-ink">{formatEur(tx.amount_cents)}</span>
            <Button variant="ghost" size="icon" className="size-7" aria-label={`${t("remove")}: ${tx.counterparty}`} onClick={() => void removeTransactionFromCollection(collection.id, tx.id).then(onChanged)}>
              <X className="text-subtle" />
            </Button>
          </li>
        ))}
      </ul>
      {bookings?.length === 0 && <p className="text-sm text-subtle">{t("noTransactions")}</p>}
      <AddByPeriodModal open={adding} collectionId={collection.id} onOpenChange={setAdding} onAdded={onChanged} />
    </section>
  );
}

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Pencil, Trash2, Plus } from "lucide-react";
import { useSparzwecke } from "@/hooks/useSparzwecke";
import { getSavingProgress, type SavingProgress, deleteSparzweck } from "@/db/repositories/sparzwecke";
import { addHistoryEntry } from "@/db/repositories/historyLog";
import { formatEur } from "@/lib/money";
import { SparzweckEditorModal } from "@/features/kategorien/components/SparzweckEditorModal";
import type { Sparzweck } from "@/db/types";
import { toast } from "sonner";
import { InfoTooltip } from "@/components/InfoTooltip";
import { todayIso } from "@/lib/dates";
import { AVERAGE_MONTHS, goalMonth, lastFullMonths } from "@/lib/planning";
import { useTranslation } from "react-i18next";

export function SparzweckSection() {
  const { t } = useTranslation(["vermoegen", "app"]);
  const queryClient = useQueryClient();
  const { data: sparzwecke } = useSparzwecke();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Sparzweck | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Sparzweck | null>(null);

  const today = todayIso();
  const { data: progress } = useQuery({ queryKey: ["sparzwecke-totals-page", today], queryFn: () => getSavingProgress(lastFullMonths(today)) });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["sparzwecke"] });
    void queryClient.invalidateQueries({ queryKey: ["sparzwecke-totals-page"] });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await deleteSparzweck(deleteTarget.id);
    await addHistoryEntry({
      action_type: "sparzweck_delete",
      description: t("sparzwecke.deleteLog", { name: deleteTarget.name }),
      payload: { sparzweckId: deleteTarget.id },
    });
    toast.success(t("sparzwecke.deleteLog", { name: deleteTarget.name }));
    setDeleteTarget(null);
    invalidate();
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-lg font-semibold tracking-tight text-ink">
          {t("sparzwecke.title")}
          <InfoTooltip text={t("sparzwecke.info")} />
        </h2>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setEditing(null);
            setEditorOpen(true);
          }}
        >
          <Plus className="size-4" />
          {t("sparzwecke.addBtn")}
        </Button>
      </div>
      <div className="card">
        {sparzwecke?.map((s) => (
          <div key={s.id} className="flex items-center gap-3 border-b border-border/60 px-4 py-3 last:border-0">
            <Goal purpose={s} today={today} progress={progress?.get(s.id)} />
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("app:common.edit")}
              onClick={() => {
                setEditing(s);
                setEditorOpen(true);
              }}
            >
              <Pencil className="size-4" />
            </Button>
            <Button size="icon" variant="ghost" aria-label={t("app:common.delete")} onClick={() => setDeleteTarget(s)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        ))}
        {(!sparzwecke || sparzwecke.length === 0) && (
          <p className="p-3 text-sm text-subtle">{t("sparzwecke.noGoalsSection")}</p>
        )}
      </div>

      <SparzweckEditorModal open={editorOpen} sparzweck={editing} onOpenChange={setEditorOpen} onSaved={invalidate} />
      {deleteTarget && (
        <ConfirmDialog
          open={!!deleteTarget}
          onOpenChange={(o) => !o && setDeleteTarget(null)}
          title={t("sparzwecke.deleteConfirmTitle", { name: deleteTarget.name })}
          description={t("sparzwecke.deleteConfirmDesc")}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  );
}

/** Stand eines Sparzwecks und, mit Zielbetrag, wann er beim bisherigen Tempo erreicht ist. */
function Goal({ purpose, today, progress }: { purpose: Sparzweck; today: string; progress?: SavingProgress }) {
  const { t, i18n } = useTranslation("vermoegen");
  const savedCents = progress?.savedCents ?? 0;
  const perMonthCents = Math.round((progress?.recentCents ?? 0) / AVERAGE_MONTHS);
  const target = purpose.target_cents;
  const month = target ? goalMonth({ today, savedCents, targetCents: target, perMonthCents }) : null;
  const note = !target
    ? null
    : savedCents >= target
      ? t("sparzwecke.reached")
      : month
        ? t("sparzwecke.reachedIn", {
            month: new Date(`${month}T00:00:00`).toLocaleDateString(i18n.language, { month: "long", year: "numeric" }),
            amount: formatEur(perMonthCents),
          })
        : t("sparzwecke.noPace");
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate text-ink">{purpose.name}</span>
        <span className="num shrink-0 text-ink">
          {formatEur(savedCents)}
          {target ? <span className="text-subtle"> / {formatEur(target)}</span> : null}
        </span>
      </div>
      {target ? (
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-fill">
          <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, (savedCents / target) * 100))}%`, backgroundColor: purpose.color }} />
        </div>
      ) : null}
      {note && <p className="num mt-1 text-xs text-subtle">{note}</p>}
    </div>
  );
}

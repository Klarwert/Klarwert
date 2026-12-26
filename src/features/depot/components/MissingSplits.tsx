import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { bookSplit, loadMissingSplits } from "@/db/repositories/exposure";
import { dismissStockSplit } from "@/db/repositories/securities";
import { formatDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatShares } from "@/lib/money";
import type { MissingSplit } from "@/lib/portfolio/missingSplits";
import { useSettingsStore } from "@/stores/settingsStore";

/** Aktiensplits, die in den Buchungen fehlen. Ohne sie stimmen Stückzahl und Rendite nicht. */
export function MissingSplits({ depotIds }: { depotIds: number[] }) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [busy, setBusy] = useState(false);
  const { data: splits } = useQuery({ queryKey: ["missing-splits", depotIds], queryFn: () => loadMissingSplits(depotIds) });
  const split = splits?.[0];
  if (!split) return null;

  async function settle(action: (split: MissingSplit) => Promise<void>, message?: string) {
    setBusy(true);
    try {
      await action(split!);
      await queryClient.invalidateQueries();
      if (message) toast.success(message);
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card flex flex-wrap items-center gap-4 p-4">
      <div className="min-w-[280px] flex-1">
        <h2 className="text-sm font-semibold text-ink">{t("splits.title", { name: split.name })}</h2>
        <p className="mt-1 text-sm text-subtle">
          {t("splits.description", { date: formatDate(split.date, dateFormat), before: formatShares(split.before), after: formatShares(split.after) })}
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => void settle((s) => dismissStockSplit(s.isin, s.date))}>
          {t("splits.dismiss")}
        </Button>
        <Button disabled={busy} onClick={() => void settle(bookSplit, t("splits.booked"))}>
          {t("splits.book")}
        </Button>
      </div>
    </section>
  );
}

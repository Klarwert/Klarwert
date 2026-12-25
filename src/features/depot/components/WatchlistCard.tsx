import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { Card } from "@/components/Card";
import { Sparkline } from "@/components/charts/Sparkline";
import { Button } from "@/components/ui/button";
import { fetchPriceSeries } from "@/db/repositories/depot";
import { addToWatchlist, listWatchlist, removeFromWatchlist } from "@/db/repositories/portfolioPlanning";
import { todayIso } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatPercent, formatUnitPrice } from "@/lib/money";
import { addDays } from "@/lib/portfolio/performance";
import { refreshPrices } from "@/lib/quotes";
import { cn } from "@/lib/utils";
import type { SecurityValue } from "./SecurityFields";
import { SecuritySearch } from "./SecuritySearch";

async function loadWatchlist() {
  const entries = await listWatchlist();
  const prices = await fetchPriceSeries(entries.map((e) => e.isin));
  const yearAgo = addDays(todayIso(), -365);
  return entries.map((entry) => {
    const series = (prices.get(entry.isin) ?? []).filter((p) => p.date >= yearAgo);
    const [first, last] = [series[0], series[series.length - 1]];
    return {
      ...entry,
      priceCents: last?.cents ?? null,
      change: first && last && series.length > 1 ? last.cents / first.cents - 1 : null,
      // Ein Punkt je Woche genügt für den kleinen Verlauf.
      trend: series.filter((_, i) => i % 5 === 0).map((p) => p.cents),
    };
  });
}

/** Wertpapiere beobachten, ohne sie zu besitzen. */
export function WatchlistCard({ securities, onCompare }: { securities: SecurityValue[]; onCompare: (security: SecurityValue) => void }) {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const { data: entries } = useQuery({ queryKey: ["watchlist"], queryFn: loadWatchlist });
  const reload = () => queryClient.invalidateQueries({ queryKey: ["watchlist"] });

  async function handleAdd(security: SecurityValue) {
    try {
      await addToWatchlist(security.isin, security.name);
      setAdding(false);
      await reload();
      if ((await refreshPrices(true)).updated > 0) await reload();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Card
      title={t("watchlist.title")}
      description={t("watchlist.description")}
      action={
        !adding && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            {t("watchlist.add")}
          </Button>
        )
      }
    >
      {adding && (
        <div className="mb-4">
          <SecuritySearch autoFocus known={securities} exclude={entries?.map((e) => e.isin)} onPick={(security) => void handleAdd(security)} />
        </div>
      )}
      {entries?.length === 0 && !adding && <p className="text-sm text-subtle">{t("watchlist.empty")}</p>}
      <ul className="divide-y divide-border/60">
        {entries?.map((entry) => (
          <li key={entry.isin} className="flex items-center gap-3 py-2 text-sm first:pt-0 last:pb-0">
            <button type="button" className="group min-w-0 flex-1 text-left" title={t("compare.open")} onClick={() => onCompare(entry)}>
              <span className="block truncate font-medium text-ink group-hover:text-brand">{entry.name}</span>
              <span className="block text-xs text-subtle">{entry.isin}</span>
            </button>
            <Sparkline values={entry.trend} />
            <div className="num w-24 text-right">
              <p className="text-ink">{entry.priceCents === null ? t("noPrice") : formatUnitPrice(entry.priceCents)}</p>
              {entry.change !== null && (
                <p className={cn("text-xs", entry.change < 0 ? "text-negative" : "text-positive")}>{t("watchlist.year", { rate: formatPercent(entry.change, { signed: true }) })}</p>
              )}
            </div>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t("watchlist.remove", { name: entry.name })} onClick={() => void removeFromWatchlist(entry.isin).then(reload)}>
              <X className="size-4" />
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

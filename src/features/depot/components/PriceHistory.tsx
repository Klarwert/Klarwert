import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { LineChart } from "@/components/charts/LineChart";
import { Legend } from "@/components/charts/ChartFrame";
import { fetchPriceSeries } from "@/db/repositories/depot";
import { loadPortfolioReport } from "@/db/repositories/portfolio";
import type { DepotTransaction } from "@/db/types";
import { useAxisDates } from "@/hooks/useAxisDates";
import { formatDate, todayIso } from "@/lib/dates";
import { formatPercent, formatShares, formatUnitPrice } from "@/lib/money";
import { normalizeSplits, toLedger } from "@/lib/portfolio/ledger";
import { addDays } from "@/lib/portfolio/performance";
import type { ReportPosition } from "@/lib/portfolio/report";
import { useSettingsStore } from "@/stores/settingsStore";

/** Mehr Punkte sieht man auf dieser Breite nicht. */
const MAX_POINTS = 400;

/** Kursverlauf mit den eigenen Käufen und Verkäufen, dazu die Rendite nur dieses Wertpapiers. */
export function PriceHistory({ position, depotIds, transactions }: { position: ReportPosition; depotIds: number[]; transactions: DepotTransaction[] }) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { isin } = position;
  const { data: prices } = useQuery({ queryKey: ["security-prices", isin], queryFn: async () => (await fetchPriceSeries([isin])).get(isin) ?? [] });
  const { data: report } = useQuery({
    queryKey: ["portfolio-report", depotIds, "max", isin],
    queryFn: () => loadPortfolioReport(depotIds, "max", isin),
  });

  const { points, trades } = useMemo(() => {
    const all = prices ?? [];
    const step = Math.ceil(all.length / MAX_POINTS);
    const thinned = all.filter((_, i) => i % step === 0 || i === all.length - 1);
    const byIndex = new Map<number, { bought: number; sold: number }>();
    for (const tx of normalizeSplits(toLedger(transactions))) {
      if (tx.type !== "buy" && tx.type !== "sell") continue;
      const index = thinned.findIndex((p) => p.date >= tx.date);
      if (index === -1) continue;
      const entry = byIndex.get(index) ?? { bought: 0, sold: 0 };
      if (tx.type === "buy") entry.bought += tx.shares;
      else entry.sold += tx.shares;
      byIndex.set(index, entry);
    }
    return { points: thinned, trades: byIndex };
  }, [prices, transactions]);
  const axis = useAxisDates(points.map((p) => p.date));

  const lastYear = (prices ?? []).filter((p) => p.date > addDays(todayIso(), -365)).map((p) => p.cents);
  const figures = [
    { label: t("security.return"), value: report?.hasTransactions ? formatPercent(report.performance.ttwror, { signed: true }) : null },
    { label: t("security.perYear"), value: report?.hasTransactions && report.performance.irr !== null ? formatPercent(report.performance.irr, { signed: true }) : null },
    { label: t("security.range"), value: lastYear.length > 1 ? `${formatUnitPrice(Math.min(...lastYear))} – ${formatUnitPrice(Math.max(...lastYear))}` : null },
  ].filter((f) => f.value !== null);

  return (
    <section className="space-y-3">
      {figures.length > 0 && (
        <p className="text-sm text-subtle">
          {figures.map((f, i) => (
            <span key={f.label}>
              {i > 0 && " · "}
              {f.label} <span className="num font-medium text-ink">{f.value}</span>
            </span>
          ))}
        </p>
      )}
      {points.length > 1 && (
        <div>
          {trades.size > 0 && (
            <Legend
              items={[
                { name: t("security.bought"), color: "positive" },
                ...([...trades.values()].some((trade) => trade.sold > 0) ? [{ name: t("security.sold"), color: "negative" as const }] : []),
              ]}
            />
          )}
          <LineChart
            labels={axis}
            dates={points.map((p) => p.date)}
            titles={points.map((p) => formatDate(p.date, dateFormat))}
            series={[{ name: t("security.priceSeries"), color: 1, values: points.map((p) => p.cents) }]}
            markers={[...trades].map(([index, trade]) => ({ index, color: trade.sold > trade.bought ? "negative" : "positive" }))}
            extraRows={(i) => {
              const trade = trades.get(i);
              return [
                ...(trade?.bought ? [{ name: t("security.bought"), value: formatShares(trade.bought) }] : []),
                ...(trade?.sold ? [{ name: t("security.sold"), value: formatShares(trade.sold) }] : []),
              ];
            }}
            label={t("security.chartSummary", { name: position.name })}
            height={200}
            format={formatUnitPrice}
          />
        </div>
      )}
    </section>
  );
}

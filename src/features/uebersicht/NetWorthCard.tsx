import { useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BigNumber } from "@/components/BigNumber";
import { Donut } from "@/components/charts/Donut";
import { NetWorthLineChart } from "@/components/charts/NetWorthLineChart";
import { WEALTH_COLORS } from "@/components/charts/colors";
import { Segmented } from "@/components/ui/segmented";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { getCurrentBalances, getNetWorthSeries } from "@/db/repositories/networth";
import { loadPortfolioReport } from "@/db/repositories/portfolio";
import { formatDate, todayIso } from "@/lib/dates";
import { formatEur, formatEurSigned } from "@/lib/money";
import { NET_WORTH_PERIODS, periodStart, type NetWorthPeriod } from "@/lib/netWorthDates";
import { computeWealthAllocation } from "@/lib/portfolio/allocation";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";

/** Gesamtvermögen mit Verlauf und Aufteilung. */
export function NetWorthCard({ assets }: { assets: AssetWithOwners[] }) {
  const { t } = useTranslation(["vermoegen", "depot"]);
  const ids = assets.map((a) => a.id);
  const { data: balances } = useQuery({ queryKey: ["asset-balances", ids], queryFn: () => getCurrentBalances(assets), enabled: ids.length > 0 });
  const [period, setPeriod] = useState<NetWorthPeriod>("1y");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { data: series } = useQuery({
    queryKey: ["net-worth-series", ids, period],
    queryFn: () => getNetWorthSeries(assets, period),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });
  const { data: classes } = useQuery({
    queryKey: ["portfolio-report", ids, "classes"],
    queryFn: async () => (await loadPortfolioReport(assets.filter((a) => a.account_type === "depot").map((a) => a.id), "1m")).classes,
    enabled: ids.length > 0,
  });
  if (!balances || !series || !classes) return null;

  const start = series[0];
  const total = series[series.length - 1]?.cents ?? 0;
  const change = total - (start?.cents ?? 0);
  const { groups, debtCents } = computeWealthAllocation(assets, balances, classes);
  // Reichen die Daten nicht so weit zurück, wäre „in einem Jahr“ falsch.
  const complete = period !== "max" && start?.date === periodStart(period, todayIso());

  return (
    <section className="card grid grid-cols-1 gap-x-12 gap-y-8 p-6 sm:p-7 lg:grid-cols-[minmax(0,1.9fr)_minmax(250px,1fr)]">
      <div className="flex min-w-0 flex-col">
        <h2 className="text-sm text-subtle">{t("netWorth.title")}</h2>
        <p className="mt-2">
          <BigNumber size="lg">{formatEur(total)}</BigNumber>
        </p>
        <p className="mb-5 mt-3 text-[15px] text-subtle">
          <span className={cn("num font-semibold", change > 0 ? "text-positive" : change < 0 ? "text-negative" : "text-ink")}>{formatEurSigned(change)}</span>{" "}
          {complete ? t(`netWorth.span.${period}`) : t("netWorth.span.since", { date: formatDate(start.date, dateFormat) })}
        </p>
        <div className="mt-auto">
          <NetWorthLineChart data={series} />
          <Segmented
            quiet
            className="-ml-2 mt-3"
            label={t("netWorth.period")}
            value={period}
            options={NET_WORTH_PERIODS.map((value) => ({ value, label: t(`netWorth.periods.${value}`) }))}
            onChange={setPeriod}
          />
        </div>
      </div>
      <div className="flex flex-col">
        <h2 className="mb-5 text-sm text-subtle">{t("netWorth.allocation")}</h2>
        <Donut
          className="gap-y-6"
          centerLabel={t("netWorth.total")}
          items={groups.map(({ group, cents }) => ({
            key: group,
            label: group === "cash" || group === "savings" ? t(`netWorth.groups.${group}`) : t(`depot:assetClass.${group}`),
            cents,
            color: WEALTH_COLORS[group],
          }))}
        />
        {debtCents > 0 && (
          <p className="mx-2 mt-3 flex justify-between border-t border-border pt-3 text-sm">
            <span className="text-ink">{t("netWorth.debt")}</span>
            <span className="num text-negative">{formatEur(-debtCents)}</span>
          </p>
        )}
      </div>
    </section>
  );
}

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { BigNumber } from "@/components/BigNumber";
import { ChangePanel, type ChangeRow } from "@/components/charts/ChangePanel";
import { Donut } from "@/components/charts/Donut";
import { NetWorthLineChart } from "@/components/charts/NetWorthLineChart";
import { WEALTH_COLORS } from "@/components/charts/colors";
import { Segmented } from "@/components/ui/segmented";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { getNetWorthParts, sumParts, type NetWorthPart } from "@/db/repositories/networth";
import { formatDate, todayIso } from "@/lib/dates";
import { formatEur, formatEurSigned } from "@/lib/money";
import { NET_WORTH_PERIODS, periodStart, type NetWorthPeriod } from "@/lib/netWorthDates";
import { addDays } from "@/lib/portfolio/performance";
import { cn } from "@/lib/utils";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";

type Group = NetWorthPart["group"];

/** Gesamtvermögen mit Verlauf und Aufteilung. Ein Klick auf die Aufteilung filtert den Verlauf, ein Klick auf den Verlauf erklärt ihn. */
export function NetWorthCard({ assets }: { assets: AssetWithOwners[] }) {
  const { t } = useTranslation(["vermoegen", "depot"]);
  const ids = assets.map((a) => a.id);
  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [period, setPeriod] = useState<NetWorthPeriod>("1y");
  const [chosenGroup, setGroup] = useState<Group | null>(null);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const { data } = useQuery({
    queryKey: ["net-worth-series", ids, period],
    queryFn: () => getNetWorthParts(assets, period),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
  });

  const groups = useMemo(() => {
    const sums = new Map<Group, number>();
    for (const part of data?.parts ?? []) sums.set(part.group, (sums.get(part.group) ?? 0) + part.values[part.values.length - 1]);
    return [...sums].map(([group, cents]) => ({ group, cents })).sort((a, b) => b.cents - a.cents);
  }, [data]);
  if (!data) return null;

  const { dates } = data;
  // Ein anderer Kontofilter oben kann die gewählte Gruppe verschwinden lassen.
  const group = groups.some((g) => g.group === chosenGroup) ? chosenGroup : null;
  const parts = group ? data.parts.filter((p) => p.group === group) : data.parts;
  const series = sumParts(dates, parts);
  const start = series[0];
  const total = series[series.length - 1]?.cents ?? 0;
  const change = total - (start?.cents ?? 0);
  const debtCents = -(groups.find((g) => g.group === "debt")?.cents ?? 0);
  // Reichen die Daten nicht so weit zurück, wäre „in einem Jahr“ falsch.
  const complete = period !== "max" && start?.date === periodStart(period, todayIso());
  const nameOf = (g: Group) => (g === "debt" ? t("netWorth.debt") : g === "cash" || g === "savings" ? t(`netWorth.groups.${g}`) : t(`depot:assetClass.${g}`));
  const toggle = (g: Group) => setGroup((current) => (current === g ? null : g));

  const selection: [number, number] | null = range && dates.includes(range.from) && dates.includes(range.to) ? [dates.indexOf(range.from), dates.indexOf(range.to)] : null;

  function select(from: number, to: number) {
    // Ein Klick meint die Änderung seit dem Punkt davor.
    const first = from === to ? Math.max(0, from - 1) : from;
    if (first !== to) setRange({ from: dates[first], to: dates[to] });
  }

  function changeRows([from, to]: [number, number]): ChangeRow[] {
    const byAsset = new Map<number, number>();
    for (const part of parts) byAsset.set(part.assetId, (byAsset.get(part.assetId) ?? 0) + part.values[to] - part.values[from]);
    return [...byAsset]
      .filter(([, cents]) => cents !== 0)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
      .flatMap(([id, cents]) => {
        const asset = assets.find((a) => a.id === id);
        if (!asset) return [];
        const open = () => {
          if (asset.kind !== "account") navigate("vermoegen");
          else if (asset.account_type === "depot") navigate("depot");
          else openTransactions({ label: `${asset.name} · ${spanText(from, to)}`, scope: { accountId: id, from: addDays(dates[from], 1), to: dates[to] } });
        };
        return [{ key: String(id), label: asset.name, cents, onClick: open }];
      });
  }
  const spanText = (from: number, to: number) => `${formatDate(dates[from], dateFormat)} – ${formatDate(dates[to], dateFormat)}`;

  return (
    <section className="card grid grid-cols-1 gap-x-12 gap-y-8 p-6 sm:p-7 lg:grid-cols-[minmax(0,1.9fr)_minmax(250px,1fr)]">
      <div className="flex min-w-0 flex-col">
        <h2 className="flex h-5 items-center gap-1.5 text-sm text-subtle">
          {group ? nameOf(group) : t("netWorth.title")}
          {group && (
            <button type="button" className="rounded-full p-0.5 hover:bg-fill hover:text-ink" aria-label={t("netWorth.showAll")} title={t("netWorth.showAll")} onClick={() => setGroup(null)}>
              <X className="size-3.5" />
            </button>
          )}
        </h2>
        <p className="mt-2">
          <BigNumber size="lg">{formatEur(total)}</BigNumber>
        </p>
        <p className="mb-5 mt-3 text-[15px] text-subtle">
          <span className={cn("num font-semibold", change > 0 ? "text-positive" : change < 0 ? "text-negative" : "text-ink")}>{formatEurSigned(change)}</span>{" "}
          {complete ? t(`netWorth.span.${period}`) : t("netWorth.span.since", { date: formatDate(start.date, dateFormat) })}
        </p>
        <div className="mt-auto">
          <NetWorthLineChart data={series} name={group ? nameOf(group) : t("netWorth.title")} color={group && group !== "debt" ? WEALTH_COLORS[group] : "brand"} onRange={select} selection={selection} />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <Segmented
              quiet
              className="-ml-2"
              label={t("netWorth.period")}
              value={period}
              options={NET_WORTH_PERIODS.map((value) => ({ value, label: t(`netWorth.periods.${value}`) }))}
              onChange={(next) => {
                setPeriod(next);
                setRange(null);
              }}
            />
            {!selection && <p className="text-xs text-subtle">{t("netWorth.clickHint")}</p>}
          </div>
          {selection && (
            <ChangePanel title={spanText(...selection)} totalCents={series[selection[1]].cents - series[selection[0]].cents} sections={[{ rows: changeRows(selection) }]} onClose={() => setRange(null)} />
          )}
        </div>
      </div>
      <div className="flex flex-col">
        <h2 className="mb-5 text-sm text-subtle">{t("netWorth.allocation")}</h2>
        <Donut
          className="gap-y-6"
          centerLabel={t("netWorth.total")}
          selected={group}
          items={groups.flatMap(({ group: g, cents }) => (g === "debt" ? [] : [{ key: g, label: nameOf(g), cents, color: WEALTH_COLORS[g], onClick: () => toggle(g) }]))}
        />
        {debtCents > 0 && (
          <div className="mt-3 border-t border-border pt-2">
            <button type="button" aria-pressed={group === "debt"} className={cn("flex w-full justify-between rounded-control px-2 py-1.5 text-sm hover:bg-fill", group === "debt" && "bg-fill")} onClick={() => toggle("debt")}>
              <span className="text-ink">{t("netWorth.debt")}</span>
              <span className="num text-negative">{formatEur(-debtCents)}</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

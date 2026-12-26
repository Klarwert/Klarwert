import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, X } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { Card } from "@/components/Card";
import { LineChart } from "@/components/charts/LineChart";
import { chartColor, type ChartColor } from "@/components/charts/colors";
import { DateInput } from "@/components/DateInput";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { fetchPriceSeries } from "@/db/repositories/depot";
import { fetchSecurityDividends } from "@/db/repositories/securities";
import { useAxisDates } from "@/hooks/useAxisDates";
import { formatDate, todayIso } from "@/lib/dates";
import { formatDecimal, formatEur, formatPercent, parseAmountToCents } from "@/lib/money";
import { compareGrowth, totalReturn, type CompareRow } from "@/lib/portfolio/compare";
import { addDays } from "@/lib/portfolio/performance";
import type { PortfolioReport } from "@/lib/portfolio/report";
import { ensurePrices } from "@/lib/quotes";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";
import type { SecurityValue } from "../components/SecurityFields";
import { SecuritySearch } from "../components/SecuritySearch";
import { COMPARE_PERIODS, MAX_COMPARED, type CompareSettings } from "../useCompare";

const DEPOT = "depot";
/** Weiter zurück liefert der Kursanbieter kaum noch brauchbare Tageskurse. */
const EARLIEST = "2000-01-01";

interface Props {
  compare: CompareSettings;
  onChange: (change: Partial<CompareSettings>) => void;
  onAdd: (security: SecurityValue) => void;
  securities: SecurityValue[];
  /** Gesamte Historie des Depots */
  history: PortfolioReport | undefined;
}

function periodRange(compare: CompareSettings): { from: string; to: string } {
  const today = todayIso();
  if (compare.period === "custom") return { from: compare.from, to: compare.to > today ? today : compare.to };
  const years = { "1y": 1, "3y": 3, "5y": 5, "10y": 10, max: null }[compare.period];
  return { from: years === null ? EARLIEST : addDays(today, -Math.round(years * 365.25)), to: today };
}

const cents = (text: string): number => {
  try {
    return text.trim() ? Math.max(0, parseAmountToCents(text)) : 0;
  } catch {
    return 0;
  }
};

/** Beliebige Wertpapiere gegeneinander stellen, ob im Depot oder nicht. */
export function CompareTab({ compare, onChange, onAdd, securities, history }: Props) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [once, setOnce] = useState(compare.once);
  const [monthly, setMonthly] = useState(compare.monthly);
  const { from, to } = periodRange(compare);
  const isins = compare.items.map((i) => i.isin);

  const { data: prices } = useQuery({
    queryKey: ["compare-prices", isins],
    queryFn: async () => ({ prices: await fetchPriceSeries(isins), dividends: await fetchSecurityDividends(isins) }),
    placeholderData: (previous) => previous,
  });
  const { data: loaded, isFetching } = useQuery({
    queryKey: ["compare-load", isins, from],
    queryFn: async () => {
      const result = await ensurePrices(compare.items, from);
      if (result.updated > 0) await queryClient.invalidateQueries({ queryKey: ["compare-prices"] });
      return result;
    },
    enabled: compare.items.length > 0,
    retry: false,
  });

  const comparison = useMemo(() => {
    const inputs = compare.items.flatMap(({ isin }) => {
      const growth = totalReturn(prices?.prices.get(isin) ?? [], prices?.dividends.get(isin) ?? []);
      return growth.length > 1 ? [{ key: isin, growth }] : [];
    });
    const points = history?.performance.points ?? [];
    if (compare.withDepot && points.length > 1) inputs.unshift({ key: DEPOT, growth: points.map((p) => ({ date: p.date, factor: 1 + p.ttwror })) });
    return compareGrowth(inputs, from, to, { onceCents: cents(once), monthlyCents: cents(monthly) });
  }, [compare.items, compare.withDepot, prices, history, from, to, once, monthly]);

  const nameOf = (key: string) => (key === DEPOT ? t("chart.portfolioSeries") : (compare.items.find((i) => i.isin === key)?.name ?? key));
  const reasonFor = (isin: string) => {
    const failure = loaded?.failed.find((f) => f.isin === isin);
    return failure?.reason === "throttled" ? t("compare.paused") : (failure?.detail ?? t("compare.noPrices"));
  };
  const colorOf = (key: string): ChartColor => (key === DEPOT ? 1 : (compare.items.find((i) => i.isin === key)?.slot ?? "other"));
  const missing = isFetching ? [] : compare.items.filter((i) => comparison && !comparison.rows.some((r) => r.key === i.isin));

  return (
    <div className="space-y-4">
      <Card
        title={t("compare.title")}
        description={t("compare.description")}
        action={
          <Segmented
            label={t("page.period")}
            value={compare.period}
            options={COMPARE_PERIODS.map((value) => ({ value, label: t(`compare.periods.${value}`) }))}
            onChange={(period) => onChange({ period })}
          />
        }
      >
        <div className="mb-5 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            {compare.items.length < MAX_COMPARED && <SecuritySearch known={securities} exclude={isins} onPick={onAdd} placeholder={t("compare.add")} />}
            {compare.period === "custom" && (
              <div className="flex items-center gap-2 text-sm text-subtle">
                <DateInput value={compare.from} max={compare.to} onChange={(value) => onChange({ from: value })} />
                {t("compare.until")}
                <DateInput value={compare.to} min={compare.from} max={todayIso()} onChange={(value) => onChange({ to: value })} />
              </div>
            )}
            {isFetching && (
              <span className="flex items-center gap-2 text-sm text-subtle" role="status">
                <Loader2 className="size-4 animate-spin" />
                {t("compare.loading")}
              </span>
            )}
          </div>
          <ul className="flex flex-wrap items-center gap-2">
            {history && (
              <li className="flex items-center gap-2 rounded-full bg-fill py-1.5 pl-3 pr-3 text-sm text-ink">
                <Switch checked={compare.withDepot} aria-label={t("chart.portfolioSeries")} onCheckedChange={(withDepot) => onChange({ withDepot })} />
                {t("chart.portfolioSeries")}
              </li>
            )}
            {compare.items.map((item) => (
              <li key={item.isin} className="flex max-w-full items-center gap-2 rounded-full bg-fill py-1.5 pl-3 pr-1.5 text-sm text-ink" title={item.isin}>
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: chartColor(item.slot) }} aria-hidden="true" />
                <span className="truncate">{item.name}</span>
                <button
                  type="button"
                  className="rounded-full p-1 text-subtle hover:bg-ink/10 hover:text-ink"
                  aria-label={t("watchlist.remove", { name: item.name })}
                  onClick={() => onChange({ items: compare.items.filter((i) => i.isin !== item.isin) })}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>

        {comparison ? (
          <CompareChart dates={comparison.dates} rows={comparison.rows} nameOf={nameOf} colorOf={colorOf} />
        ) : (
          <p className="py-16 text-center text-sm text-subtle">{isFetching ? t("compare.loading") : t(compare.items.length === 0 ? "compare.empty" : "compare.noData")}</p>
        )}
        <div className="mt-3 space-y-1 text-xs text-subtle">
          {comparison?.limitedBy && <p>{t(comparison.limitedBy === DEPOT ? "compare.limitedDepot" : "compare.limited", { date: formatDate(comparison.from, dateFormat), name: nameOf(comparison.limitedBy) })}</p>}
          {missing.map((item) => (
            <p key={item.isin}>{t("compare.missing", { name: item.name, reason: reasonFor(item.isin) })}</p>
          ))}
        </div>
      </Card>

      {comparison && (
        <Card
          title={t("compare.figures")}
          action={
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="compare-once" className="text-xs text-subtle">
                  {t("compare.once")}
                </Label>
                <AmountInput id="compare-once" className="h-8 w-28" value={once} onChange={setOnce} onBlur={() => onChange({ once })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="compare-monthly" className="text-xs text-subtle">
                  {t("compare.monthly")}
                </Label>
                <AmountInput id="compare-monthly" className="h-8 w-28" value={monthly} placeholder="0,00" onChange={setMonthly} onBlur={() => onChange({ monthly })} />
              </div>
            </div>
          }
        >
          <FigureTable rows={comparison.rows} investedCents={comparison.investedCents} nameOf={nameOf} colorOf={colorOf} />
        </Card>
      )}
      {comparison && comparison.rows[0].byYear.size > 1 && (
        <Card title={t("compare.years")} description={t("compare.yearsDescription")}>
          <YearsTable rows={comparison.rows} nameOf={nameOf} colorOf={colorOf} />
        </Card>
      )}
    </div>
  );
}

interface Names {
  nameOf: (key: string) => string;
  colorOf: (key: string) => ChartColor;
}

/** Mehr Punkte sieht man auf dieser Breite nicht. */
const MAX_POINTS = 500;

function CompareChart({ dates, rows, nameOf, colorOf }: Names & { dates: string[]; rows: CompareRow[] }) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const step = Math.ceil(dates.length / MAX_POINTS);
  const thin = <T,>(list: T[]) => list.filter((_, i) => i % step === 0 || i === list.length - 1);
  const shown = thin(dates);
  const axis = useAxisDates(shown);
  const percent = (v: number) => formatPercent(v, { signed: true });
  return (
    <LineChart
      labels={axis}
      dates={shown}
      titles={shown.map((d) => formatDate(d, dateFormat))}
      series={rows.map((r) => ({ name: nameOf(r.key), color: colorOf(r.key), values: thin(r.values) }))}
      label={t("compare.summary", { list: rows.map((r) => `${nameOf(r.key)} ${percent(r.total)}`).join(", ") })}
      height={320}
      area={rows.length === 1}
      format={percent}
      formatAxis={(v) => formatPercent(v, { digits: Math.abs(v) < 0.05 && v !== 0 ? 1 : 0 })}
    />
  );
}

function NameCell({ name, color }: { name: string; color: ChartColor }) {
  return (
    <th scope="row" className="max-w-0 py-2.5 pr-4 text-left font-normal">
      <span className="flex items-center gap-2">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: chartColor(color) }} aria-hidden="true" />
        <span className="truncate text-ink" title={name}>
          {name}
        </span>
      </span>
    </th>
  );
}

type SortKey = "total" | "perYear" | "volatility" | "drawdown" | "sharpe" | "endValueCents";
const COLUMNS: SortKey[] = ["total", "perYear", "volatility", "drawdown", "sharpe", "endValueCents"];

function FigureTable({ rows, investedCents, nameOf, colorOf }: Names & { rows: CompareRow[]; investedCents: number }) {
  const { t } = useTranslation("depot");
  const [sort, setSort] = useState<SortKey>("total");
  const columns = COLUMNS.filter((c) => c !== "endValueCents" || investedCents > 0);
  // Bei der Schwankung ist weniger besser, sonst mehr.
  const direction = sort === "volatility" ? 1 : -1;
  const sorted = [...rows].sort((a, b) => direction * ((a[sort] ?? direction * Infinity) - (b[sort] ?? direction * Infinity)));
  const text = (row: CompareRow, column: SortKey) => {
    const value = row[column];
    if (value === null) return "–";
    if (column === "endValueCents") return formatEur(value);
    if (column === "sharpe") return formatDecimal(value);
    return formatPercent(value, { signed: column === "total" || column === "perYear" });
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="text-xs text-subtle">
            <th className="w-[32%] pb-2 text-left font-medium">{t("columns.security")}</th>
            {columns.map((column) => (
              <th key={column} className="pb-2 pl-3 text-right font-medium" aria-sort={sort === column ? (direction === 1 ? "ascending" : "descending") : undefined}>
                <span className="inline-flex items-center gap-1">
                  <button type="button" className={cn("hover:text-ink", sort === column && "text-ink")} onClick={() => setSort(column)}>
                    {column === "endValueCents" ? t("compare.columns.endValueCents", { amount: formatEur(investedCents) }) : t(`compare.columns.${column}`)}
                  </button>
                  {(column === "volatility" || column === "drawdown" || column === "sharpe") && <InfoTooltip text={t(`compare.help.${column}`)} />}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {sorted.map((row) => (
            <tr key={row.key}>
              <NameCell name={nameOf(row.key)} color={colorOf(row.key)} />
              {columns.map((column) => (
                <td key={column} className={cn("num whitespace-nowrap py-2.5 pl-3 text-right text-ink", sort === column && "font-medium")}>
                  {text(row, column)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function YearsTable({ rows, nameOf, colorOf }: Names & { rows: CompareRow[] }) {
  const { t } = useTranslation("depot");
  const years = [...rows[0].byYear.keys()].sort((a, b) => b - a);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" style={{ minWidth: 220 + years.length * 76 }}>
        <thead>
          <tr className="text-xs text-subtle">
            <th className="w-52 pb-2 text-left font-medium">{t("columns.security")}</th>
            {years.map((year) => (
              <th key={year} className="num pb-2 pl-3 text-right font-medium">
                {year}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {rows.map((row) => (
            <tr key={row.key}>
              <NameCell name={nameOf(row.key)} color={colorOf(row.key)} />
              {years.map((year) => {
                const value = row.byYear.get(year);
                return (
                  <td key={year} className="num whitespace-nowrap py-2.5 pl-3 text-right text-ink">
                    {value === undefined ? "–" : formatPercent(value, { signed: true })}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

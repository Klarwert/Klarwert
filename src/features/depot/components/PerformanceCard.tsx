import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { BigNumber } from "@/components/BigNumber";
import { ChangePanel } from "@/components/charts/ChangePanel";
import { LineChart } from "@/components/charts/LineChart";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveDetectedSecurity } from "@/db/repositories/securities";
import { setSetting } from "@/db/repositories/settings";
import { useAxisDates } from "@/hooks/useAxisDates";
import { formatDate } from "@/lib/dates";
import { formatAxisAmount, formatEur, formatEurSigned, formatPercent, formatShares } from "@/lib/money";
import { BENCHMARKS } from "@/lib/portfolio/benchmarks";
import { explainChange } from "@/lib/portfolio/change";
import type { PortfolioReport } from "@/lib/portfolio/report";
import { cn } from "@/lib/utils";
import { refreshPrices } from "@/lib/quotes";
import { useSettingsStore } from "@/stores/settingsStore";
import type { SecurityValue } from "./SecurityFields";
import { SecuritySearch } from "./SecuritySearch";

type View = "value" | "return";
interface DateRange {
  from: string;
  to: string;
}
const NONE = "none";
const OTHER = "other";

/** Was das Depot wert ist und wie es dazu kam: Wert gegen eingezahltes Geld oder Rendite gegen einen Vergleichswert. */
export function PerformanceCard({ report, securities, onSelect }: { report: PortfolioReport; securities: SecurityValue[]; onSelect: (isin: string) => void }) {
  const { t } = useTranslation("depot");
  const [view, setView] = useState<View>("value");
  const [range, setRange] = useState<DateRange | null>(null);
  // Nach einem Wechsel des Zeitraums kann die gewählte Stelle außerhalb liegen.
  const shown = range && range.from >= report.from && range.to <= report.to ? range : null;
  const { endValueCents, gainCents, ttwror } = report.performance;
  return (
    <section className="card p-6 sm:p-7">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm text-subtle">{t("figures.value")}</h2>
          <p className="mt-1.5">
            <BigNumber size="lg">{formatEur(endValueCents)}</BigNumber>
          </p>
          <p className={cn("num mt-2.5 text-[15px]", gainCents > 0 ? "text-positive" : gainCents < 0 ? "text-negative" : "text-subtle")}>{t("figures.change", { amount: formatEurSigned(gainCents), rate: formatPercent(ttwror, { signed: true }) })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {view === "return" && <BenchmarkSelect value={report.benchmarkIsin} name={report.benchmarkName} securities={securities} />}
          <Segmented
            label={t("chart.view")}
            value={view}
            options={[
              { value: "value", label: t("chart.value") },
              { value: "return", label: t("chart.return") },
            ]}
            onChange={setView}
          />
        </div>
      </div>
      <PerformanceChart report={report} view={view} range={shown} onRange={setRange} />
      {shown ? <ChangeDetails report={report} range={shown} onSelect={onSelect} onClose={() => setRange(null)} /> : <p className="mt-2 text-xs text-subtle">{t("chart.clickHint")}</p>}
      <ChartNote report={report} view={view} />
    </section>
  );
}

function BenchmarkSelect({ value, name, securities }: { value: string; name: string; securities: SecurityValue[] }) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const [searching, setSearching] = useState(false);
  const isCustom = value !== "" && !BENCHMARKS.some((b) => b.isin === value);

  async function handlePick(security: SecurityValue) {
    setSearching(false);
    await saveDetectedSecurity({ isin: security.isin, name: security.name });
    await handleChange(security.isin);
  }

  async function handleChange(isin: string) {
    if (isin === OTHER) return setSearching(true);
    await setSetting("portfolio_benchmark", isin === NONE ? "" : isin);
    await queryClient.invalidateQueries({ queryKey: ["portfolio-report"] });
    // Kurse des neuen Vergleichswerts fehlen beim ersten Mal noch.
    if ((await refreshPrices(true)).updated > 0) await queryClient.invalidateQueries({ queryKey: ["portfolio-report"] });
  }

  if (searching) {
    return (
      <div className="w-64">
        <SecuritySearch autoFocus known={securities} onPick={(security) => void handlePick(security)} />
      </div>
    );
  }
  return (
    <Select value={value || NONE} onValueChange={(v) => void handleChange(v)}>
      <SelectTrigger className="h-8 w-auto gap-2 text-[13px]" aria-label={t("chart.benchmark")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {BENCHMARKS.map((b) => (
          <SelectItem key={b.isin} value={b.isin}>
            {b.name}
          </SelectItem>
        ))}
        {isCustom && <SelectItem value={value}>{name}</SelectItem>}
        <SelectItem value={OTHER}>{t("chart.otherBenchmark")}</SelectItem>
        <SelectItem value={NONE}>{t("chart.noBenchmark")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** Antwort auf „Was ist hier passiert?“: Buchungen und die Kurse, die am meisten bewegt haben. */
function ChangeDetails({ report, range, onSelect, onClose }: { report: PortfolioReport; range: DateRange; onSelect: (isin: string) => void; onClose: () => void }) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { from, to } = range;
  const change = useMemo(() => explainChange(report.history, from, to, (isin) => report.positions.find((p) => p.isin === isin)?.name), [report, from, to]);
  const date = (iso: string) => formatDate(iso, dateFormat);
  // Verkaufte Papiere haben keine eigene Ansicht mehr.
  const open = (isin: string | null) => (report.positions.some((p) => p.isin === isin) ? () => onSelect(isin!) : undefined);
  return (
    <ChangePanel
      title={from === to ? date(from) : `${date(from)} – ${date(to)}`}
      totalCents={change.valueChangeCents}
      note={t("chart.changeNote", { prices: formatEurSigned(change.priceCents), flows: formatEurSigned(change.flowCents) })}
      sections={[
        {
          title: t("chart.changeBookings"),
          rows: change.bookings.map((tx, i) => ({
            key: String(i),
            label: tx.name || tx.isin!,
            detail: [from !== to && date(tx.date), t(`types.${tx.type}`), tx.shares > 0 && t("positionShares", { shares: formatShares(tx.shares) })].filter(Boolean).join(" · "),
            cents: tx.amountCents,
            neutral: true,
            onClick: open(tx.isin),
          })),
        },
        { title: t("chart.changePrices"), rows: change.securities.map((s) => ({ key: s.isin, label: s.name, cents: s.priceCents, onClick: open(s.isin) })) },
      ]}
      onClose={onClose}
    />
  );
}

interface PerformanceChartProps {
  report: PortfolioReport;
  view: View;
  range: DateRange | null;
  onRange: (range: DateRange) => void;
}

function PerformanceChart({ report, view, range, onRange }: PerformanceChartProps) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { points } = report.performance;
  const days = points.map((p) => formatDate(p.date, dateFormat));
  const dates = points.map((p) => p.date);
  const axis = useAxisDates(dates);
  const interaction = {
    dates,
    onRange: (from: number, to: number) => onRange({ from: dates[from], to: dates[to] }),
    selection: range ? ([dates.indexOf(range.from), dates.indexOf(range.to)] as [number, number]) : null,
  };
  const summary = t("chart.summary", {
    from: formatEur(report.performance.startValueCents),
    to: formatEur(report.performance.endValueCents),
    rate: formatPercent(report.performance.ttwror, { signed: true }),
  });
  if (view === "value") {
    return (
      <LineChart
        {...interaction}
        labels={axis}
        titles={days}
        series={[
          { name: t("chart.valueSeries"), color: "brand", values: points.map((p) => p.valueCents) },
          { name: t("chart.investedSeries"), color: "subtle", step: true, values: points.map((p) => p.investedCents) },
        ]}
        extraRows={(i) => [{ name: t("chart.gain"), value: formatEurSigned(points[i].gainCents), strong: true }]}
        label={summary}
        height={300}
        format={formatEur}
        formatAxis={formatAxisAmount}
      />
    );
  }
  const hasBenchmark = points.some((p) => p.benchmark !== null);
  return (
    <LineChart
      {...interaction}
      labels={axis}
      titles={days}
      series={[
        { name: t("chart.portfolioSeries"), color: "brand", values: points.map((p) => p.ttwror) },
        ...(hasBenchmark ? [{ name: report.benchmarkName, color: 2 as const, values: points.map((p) => p.benchmark) }] : []),
      ]}
      label={summary}
      height={300}
      area={!hasBenchmark}
      format={(v) => formatPercent(v, { signed: true })}
      formatAxis={(v) => formatPercent(v, { digits: Math.abs(v) < 0.05 && v !== 0 ? 1 : 0 })}
    />
  );
}

function ChartNote({ report, view }: { report: PortfolioReport; view: View }) {
  const { t } = useTranslation("depot");
  const { performance: p } = report;
  const notes: string[] = [];
  if (view === "return" && p.benchmarkEndValueCents !== null) {
    const difference = p.endValueCents - p.benchmarkEndValueCents;
    notes.push(
      t(difference >= 0 ? "chart.benchmarkAhead" : "chart.benchmarkBehind", {
        amount: formatEur(Math.abs(difference)),
        name: report.benchmarkName,
      }),
    );
  }
  if (!report.hasTransactions) notes.push(t("chart.noHistory"));
  else if (p.incompleteIsins.length > 0) {
    const names = p.incompleteIsins.map((isin) => report.positions.find((x) => x.isin === isin)?.name ?? isin);
    notes.push(t("chart.incomplete", { names: names.join(", ") }));
  }
  if (notes.length === 0) return null;
  return (
    <div className="mt-3 space-y-1 text-xs text-subtle">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

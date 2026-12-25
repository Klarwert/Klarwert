import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BigNumber } from "@/components/BigNumber";
import { Card } from "@/components/Card";
import { BarChart } from "@/components/charts/BarChart";
import { chartColor } from "@/components/charts/colors";
import { Segmented } from "@/components/ui/segmented";
import { formatDate } from "@/lib/dates";
import { formatAxisAmount, formatDecimal, formatEur, formatEurSigned, formatPercent, formatShares } from "@/lib/money";
import { RISK_FREE_RATE, riskFigures, yearRows, type YearRow } from "@/lib/portfolio/analysis";
import type { Trade } from "@/lib/portfolio/ledger";
import type { PortfolioReport } from "@/lib/portfolio/report";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";

interface Props {
  /** Gewählter Zeitraum */
  report: PortfolioReport;
  /** Gesamte Historie, für Monate, Jahre und abgeschlossene Verkäufe */
  history: PortfolioReport;
}

export function AnalysisTab({ report, history }: Props) {
  const { t } = useTranslation("depot");
  const years = useMemo(() => yearRows(history.performance.points, history.performance.startValueCents), [history]);
  return (
    <div className="space-y-4">
      <Risk report={report} />
      {years.length > 0 && (
        <Card title={t("months.title")} description={t("months.description")}>
          <MonthTable years={years} />
        </Card>
      )}
      {years.length > 0 && (
        <Card title={t("years.title")}>
          <YearTable years={years} />
        </Card>
      )}
      <Dividends report={history} />
      {history.trades.length > 0 && (
        <Card title={t("trades.title")} description={t("trades.description")}>
          <TradeTable trades={history.trades} />
        </Card>
      )}
    </div>
  );
}

function Risk({ report }: { report: PortfolioReport }) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { volatility, sharpe, maxDrawdown } = useMemo(() => riskFigures(report.performance.points), [report]);
  const date = (iso: string) => formatDate(iso, dateFormat);
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Figure
        label={t("risk.drawdown")}
        value={maxDrawdown ? formatPercent(maxDrawdown.ratio) : "–"}
        detail={
          !maxDrawdown
            ? t("risk.drawdownNone")
            : maxDrawdown.recoveredDate
              ? t("risk.drawdownRecovered", { peak: date(maxDrawdown.peakDate), low: date(maxDrawdown.lowDate), recovered: date(maxDrawdown.recoveredDate) })
              : t("risk.drawdownOpen", { peak: date(maxDrawdown.peakDate), low: date(maxDrawdown.lowDate) })
        }
      />
      <Figure
        label={t("risk.volatility")}
        value={volatility === null ? "–" : formatPercent(volatility)}
        detail={volatility === null ? t("risk.tooShort") : t("risk.volatilityHint")}
      />
      <Figure
        label={t("risk.sharpe")}
        value={sharpe === null ? "–" : formatDecimal(sharpe)}
        detail={sharpe === null ? t("risk.sharpeTooShort") : t("risk.sharpeHint", { rate: formatPercent(RISK_FREE_RATE, { digits: 0 }) })}
      />
    </div>
  );
}

function Figure({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-subtle">{label}</p>
      <p className="mt-1">
        <BigNumber>{value}</BigNumber>
      </p>
      <p className="mt-1 text-xs text-subtle">{detail}</p>
    </div>
  );
}

/** Ab dieser Monatsrendite ist die Farbe voll gesättigt. */
const FULL_COLOR_AT = 0.08;

/** Blau für Gewinn, Orange für Verlust: auch bei Rot-Grün-Schwäche zu unterscheiden, und die Zahl steht immer dabei. */
function returnTint(value: number | null): string | undefined {
  if (value === null || Math.abs(value) < 0.0005) return undefined;
  const strength = Math.round(8 + Math.min(1, Math.abs(value) / FULL_COLOR_AT) * 42);
  return `color-mix(in srgb, ${chartColor(value > 0 ? 1 : 2)} ${strength}%, transparent)`;
}

function MonthTable({ years }: { years: YearRow[] }) {
  const { t, i18n } = useTranslation("depot");
  const months = Array.from({ length: 12 }, (_, m) => new Date(2024, m, 1).toLocaleDateString(i18n.language, { month: "short" }));
  const cell = (value: number | null) => (value === null ? "" : formatPercent(value, { signed: true }).replace(/\s?%/, ""));
  return (
    <div className="overflow-x-auto">
      <table className="num w-full min-w-[720px] table-fixed border-separate border-spacing-0.5 text-center text-xs">
        <thead>
          <tr className="text-subtle">
            <th className="w-14 pb-1 text-left font-medium">{t("dividends.year")}</th>
            {months.map((m) => (
              <th key={m} className="pb-1 font-medium">
                {m}
              </th>
            ))}
            <th className="w-16 pb-1 font-medium">{t("months.total")}</th>
          </tr>
        </thead>
        <tbody>
          {years.map((row) => (
            <tr key={row.year}>
              <th className="py-2 text-left font-medium text-ink">{row.year}</th>
              {row.months.map((value, m) => (
                <td key={m} className="rounded-md py-2 text-ink" style={{ background: returnTint(value) }}>
                  {cell(value)}
                </td>
              ))}
              <td className="rounded-md bg-fill py-2 font-semibold text-ink">{cell(row.ttwror)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function YearTable({ years }: { years: YearRow[] }) {
  const { t } = useTranslation("depot");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-subtle">
            <Head left>{t("dividends.year")}</Head>
            <Head>{t("years.invested")}</Head>
            <Head>{t("years.gain")}</Head>
            <Head>{t("years.return")}</Head>
            <Head>{t("years.endValue")}</Head>
          </tr>
        </thead>
        <tbody>
          {years.map((row) => (
            <tr key={row.year} className="border-b border-border/50 last:border-0">
              <td className="num py-2.5 pr-3 font-medium text-ink">{row.year}</td>
              <Amount>{formatEurSigned(row.investedCents)}</Amount>
              <Amount tone={row.gainCents}>{formatEurSigned(row.gainCents)}</Amount>
              <Amount>{formatPercent(row.ttwror, { signed: true })}</Amount>
              <Amount>{formatEur(row.endValueCents)}</Amount>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PREVIEW_TRADES = 8;

function TradeTable({ trades }: { trades: Trade[] }) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [showAll, setShowAll] = useState(false);
  const won = trades.filter((trade) => trade.gainCents > 0).length;
  const total = trades.reduce((sum, trade) => sum + trade.gainCents, 0);
  return (
    <div>
      <p className="mb-3 text-sm text-subtle">{t("trades.summary", { count: trades.length, won, amount: formatEurSigned(total) })}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-subtle">
              <Head left>{t("columns.security")}</Head>
              <Head left>{t("trades.sold")}</Head>
              <Head>{t("trades.held")}</Head>
              <Head>{t("trades.cost")}</Head>
              <Head>{t("trades.proceeds")}</Head>
              <Head>{t("columns.gain")}</Head>
            </tr>
          </thead>
          <tbody>
            {(showAll ? trades : trades.slice(0, PREVIEW_TRADES)).map((trade, i) => (
              <tr key={`${trade.isin}-${trade.sellDate}-${i}`} className="border-b border-border/50 last:border-0">
                <td className="max-w-[240px] py-2.5 pr-3">
                  <span className="block truncate font-medium text-ink">{trade.name}</span>
                  <span className="num text-xs text-subtle">{t("positionShares", { shares: formatShares(trade.shares) })}</span>
                </td>
                <td className="num whitespace-nowrap py-2.5 pr-3 text-subtle">{formatDate(trade.sellDate, dateFormat)}</td>
                <Amount>{trade.holdingDays >= 730 ? t("trades.years", { count: Math.floor(trade.holdingDays / 365) }) : t("trades.days", { count: trade.holdingDays })}</Amount>
                <Amount>{formatEur(trade.costCents)}</Amount>
                <Amount>{formatEur(trade.proceedsCents)}</Amount>
                <Amount tone={trade.gainCents}>
                  {formatEurSigned(trade.gainCents)}
                  {trade.costCents > 0 && <span className="block text-xs text-subtle">{formatPercent(trade.gainCents / trade.costCents, { signed: true })}</span>}
                </Amount>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {trades.length > PREVIEW_TRADES && (
        <button type="button" className="mt-2 text-sm font-medium text-brand" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t("transactions.showLess") : t("transactions.showAll", { count: trades.length })}
        </button>
      )}
    </div>
  );
}

function Head({ left, children }: { left?: boolean; children: ReactNode }) {
  return <th className={cn("py-2 pr-3 font-medium last:pr-0", left ? "text-left" : "text-right")}>{children}</th>;
}

function Amount({ tone = 0, children }: { tone?: number; children: ReactNode }) {
  return (
    <td className={cn("num whitespace-nowrap py-2.5 pr-3 text-right last:pr-0", tone > 0 ? "text-positive" : tone < 0 ? "text-negative" : "text-ink")}>
      {children}
    </td>
  );
}

function Dividends({ report }: { report: PortfolioReport }) {
  const { t, i18n } = useTranslation("depot");
  const [view, setView] = useState<"month" | "year">("month");
  const data = useMemo(() => {
    if (view === "year") return report.dividendsByYear.map((d) => ({ label: d.period, cents: d.cents }));
    const byMonth = new Map(report.dividendsByMonth.map((d) => [d.period, d.cents]));
    const [year, month] = report.to.split("-").map(Number);
    return Array.from({ length: 12 }, (_, i) => {
      const date = new Date(Date.UTC(year, month - 12 + i, 1));
      return {
        label: date.toLocaleDateString(i18n.language, { month: "short", year: "2-digit", timeZone: "UTC" }),
        cents: byMonth.get(date.toISOString().slice(0, 7)) ?? 0,
      };
    });
  }, [view, report, i18n.language]);
  if (report.dividendsByYear.length === 0) return null;
  const total = data.reduce((sum, d) => sum + d.cents, 0);
  const payers = report.dividendsBySecurity.map((d) => ({ ...d, shown: view === "year" ? d.cents : d.lastYearCents })).filter((d) => d.shown > 0);

  return (
    <Card
      title={t("dividends.title")}
      description={
        <>
          {view === "month" ? t("dividends.last12", { amount: formatEur(total) }) : t("dividends.total", { amount: formatEur(total) })}
          {report.expectedDividendsCents > 0 && ` ${t("dividends.expected", { amount: formatEur(report.expectedDividendsCents) })}`}
        </>
      }
      action={
        <Segmented
          label={t("dividends.view")}
          value={view}
          options={[
            { value: "month", label: t("dividends.month") },
            { value: "year", label: t("dividends.yearView") },
          ]}
          onChange={setView}
        />
      }
    >
      <BarChart
        labels={data.map((d) => d.label)}
        series={[{ name: t("dividends.title"), color: 3, values: data.map((d) => d.cents) }]}
        label={t("dividends.title")}
        height={210}
        format={formatEur}
        formatAxis={formatAxisAmount}
      />
      {payers.length > 0 && (
        <ul className="mt-4 divide-y divide-border/50 text-sm">
          {payers.slice(0, 5).map((d) => (
            <li key={d.isin} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 truncate text-ink">{d.name}</span>
              <span className="num text-ink">{formatEur(d.shown)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

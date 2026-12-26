import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, ChevronRight, TrendingDown, TrendingUp } from "lucide-react";
import { BigNumber } from "@/components/BigNumber";
import { Card } from "@/components/Card";
import { WEALTH_COLORS } from "@/components/charts/colors";
import { Donut } from "@/components/charts/Donut";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PerformanceCard } from "@/features/depot/components/PerformanceCard";
import type { SecurityValue } from "@/features/depot/components/SecurityFields";
import { formatDate } from "@/lib/dates";
import { formatEur, formatEurSigned, formatPercent, formatShares, formatUnitPrice } from "@/lib/money";
import { explainChange } from "@/lib/portfolio/change";
import { annualized, breakdownItems, type BreakdownKey, type PortfolioReport, type ReportPosition } from "@/lib/portfolio/report";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";

interface Props {
  report: PortfolioReport;
  securities: SecurityValue[];
  onSelect: (isin: string) => void;
}

export function OverviewTab({ report, securities, onSelect }: Props) {
  const { t } = useTranslation("depot");
  return (
    <div className="space-y-4">
      <PerformanceCard report={report} securities={securities} onSelect={onSelect} />
      <KeyFigures report={report} />
      <Card title={t("positionsTitle")}>
        <PositionTable positions={report.positions} onSelect={onSelect} />
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("allocation.title")}>
          <Donut
            centerLabel={t("figures.value")}
            items={report.classes.map((c) => ({ key: c.assetClass, label: t(`assetClass.${c.assetClass}`), cents: c.cents, color: WEALTH_COLORS[c.assetClass] }))}
          />
          {report.classes.some((c) => c.assetClass === "other") && <p className="mt-3 text-xs text-subtle">{t("allocation.hint")}</p>}
        </Card>
        <Card title={t("breakdown.title")}>
          <Breakdown report={report} onSelect={onSelect} />
        </Card>
      </div>
    </div>
  );
}

/** Drei Kennzahlen, jede mit einem Satz, was sie bedeutet. */
function KeyFigures({ report }: { report: PortfolioReport }) {
  const { t } = useTranslation("depot");
  const { performance: p } = report;
  const perYear = annualized(p.ttwror, report.days);
  const figures = [
    { key: "gain", value: formatEurSigned(p.gainCents), sign: Math.sign(p.gainCents), detail: t("figures.gainHint") },
    {
      key: "return",
      value: formatPercent(p.ttwror, { signed: true }),
      sign: Math.sign(p.ttwror),
      detail: perYear === null ? t("figures.returnHint") : t("figures.returnHintYear", { rate: formatPercent(perYear, { signed: true }) }),
    },
    {
      key: "irr",
      value: p.irr === null ? "–" : formatPercent(p.irr, { signed: true }),
      sign: Math.sign(p.irr ?? 0),
      detail: p.irr === null ? t("figures.irrMissing") : t("figures.irrHint"),
    },
  ] as const;
  return (
    <div className="card grid grid-cols-1 divide-y divide-border md:grid-cols-3 md:divide-x md:divide-y-0">
      {figures.map((f) => (
        <div key={f.key} className="px-5 py-4">
          <p className="text-sm text-subtle">{t(`figures.${f.key}`)}</p>
          <p className="mt-1 flex items-center gap-2">
            <BigNumber>{f.value}</BigNumber>
            {f.sign > 0 && <TrendingUp className="size-4 text-positive" aria-hidden="true" />}
            {f.sign < 0 && <TrendingDown className="size-4 text-negative" aria-hidden="true" />}
          </p>
          <p className="mt-1 text-xs text-subtle">{f.detail}</p>
        </div>
      ))}
    </div>
  );
}

type BreakdownRow = "priceGain" | BreakdownKey;

function Breakdown({ report, onSelect }: { report: PortfolioReport; onSelect: (isin: string) => void }) {
  const { t } = useTranslation("depot");
  const [open, setOpen] = useState<BreakdownRow | null>(null);
  const b = report.breakdown;
  const rows: { key: BreakdownRow; cents: number; detail?: string }[] = [
    { key: "priceGain", cents: b.priceGainCents, detail: b.realizedCents !== 0 ? t("breakdown.realized", { amount: formatEurSigned(b.realizedCents) }) : undefined },
    { key: "dividends", cents: b.dividendsCents },
    { key: "fees", cents: -b.feesCents },
    { key: "taxes", cents: -b.taxesCents },
  ];
  const current = rows.find((row) => row.key === open);
  return (
    <div className="text-sm">
      {rows.map((row) => (
        <button key={row.key} type="button" disabled={row.cents === 0} className="row-link flex items-center gap-3 text-left disabled:pointer-events-none" onClick={() => setOpen(row.key)}>
          <span className="flex-1 text-ink">
            {t(`breakdown.${row.key}`)}
            {row.detail && <span className="block text-xs text-subtle">{row.detail}</span>}
          </span>
          <span className="num text-ink">{formatEurSigned(row.cents)}</span>
          <ChevronRight className={cn("size-3.5 text-subtle", row.cents === 0 && "invisible")} aria-hidden="true" />
        </button>
      ))}
      <p className="mt-2 flex items-baseline gap-3 border-t border-border pr-[26px] pt-2.5 font-semibold text-ink">
        <span className="flex-1">{t("breakdown.net")}</span>
        <span className="num">{formatEurSigned(b.netCents)}</span>
      </p>
      {current && (
        <BreakdownDialog
          report={report}
          row={current.key}
          totalCents={current.cents}
          onSelect={(isin) => {
            setOpen(null);
            onSelect(isin);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

interface BreakdownDialogProps {
  report: PortfolioReport;
  row: BreakdownRow;
  totalCents: number;
  onSelect: (isin: string) => void;
  onClose: () => void;
}

/** Zeigt zu einer Summe jede Buchung oder jedes Wertpapier, aus dem sie besteht. */
function BreakdownDialog({ report, row, totalCents, onSelect, onClose }: BreakdownDialogProps) {
  const { t } = useTranslation("depot");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { from, to, history, positions } = report;
  const nameOf = (isin: string) => positions.find((p) => p.isin === isin)?.name;
  const items =
    row === "priceGain"
      ? explainChange(history, from, to, nameOf).securities.map((s) => ({ isin: s.isin, name: s.name, detail: s.isin, cents: s.priceCents }))
      : breakdownItems(history.transactions, row, from, to).map(({ tx, cents }) => ({
          isin: tx.isin,
          name: (tx.isin && nameOf(tx.isin)) || tx.name || t(`types.${tx.type}`),
          detail: `${formatDate(tx.date, dateFormat)} · ${t(`types.${tx.type}`)}`,
          cents: row === "dividends" ? cents : -cents,
        }));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="grid max-h-[85vh] max-w-[520px] grid-rows-[auto_minmax(0,1fr)]">
        <DialogHeader>
          <DialogTitle>
            {t(`breakdown.${row}`)} <span className="num">{formatEurSigned(totalCents)}</span>
          </DialogTitle>
          <DialogDescription>{t("breakdown.period", { from: formatDate(from, dateFormat), to: formatDate(to, dateFormat) })}</DialogDescription>
        </DialogHeader>
        <ul className="-mx-2 overflow-y-auto text-sm">
          {items.map((item, i) => {
            const content = (
              <>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-ink">{item.name}</span>
                  <span className="num block text-xs text-subtle">{item.detail}</span>
                </span>
                <span className="num shrink-0 text-ink">{formatEurSigned(item.cents)}</span>
              </>
            );
            const { isin } = item;
            return (
              <li key={i}>
                {isin && nameOf(isin) ? (
                  <button type="button" className="flex w-full items-center gap-3 rounded-control px-2 py-2 hover:bg-fill" onClick={() => onSelect(isin)}>
                    {content}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 px-2 py-2">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

const SORT = {
  security: (p: ReportPosition) => p.name.toLowerCase(),
  value: (p: ReportPosition) => p.valueCents,
  day: (p: ReportPosition) => p.dayChange ?? 0,
  gain: (p: ReportPosition) => p.gainCents,
} as const;
type SortKey = keyof typeof SORT;

const tone = (value: number) => (value > 0 ? "text-positive" : value < 0 ? "text-negative" : "text-subtle");

function PositionTable({ positions, onSelect }: { positions: ReportPosition[]; onSelect: (isin: string) => void }) {
  const { t } = useTranslation("depot");
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: "value", descending: true });
  if (positions.length === 0) return <p className="text-sm text-subtle">{t("allSold")}</p>;

  const sorted = [...positions].sort((a, b) => {
    const [x, y] = [SORT[sort.key](a), SORT[sort.key](b)];
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.descending ? -1 : 1);
  });
  const header = (key: SortKey, label: string, align = "text-right") => (
    <th className={cn("py-2 pr-3 font-medium", align)} aria-sort={sort.key === key ? (sort.descending ? "descending" : "ascending") : undefined}>
      <button
        type="button"
        className="inline-flex items-center gap-1 hover:text-ink"
        onClick={() => setSort({ key, descending: sort.key === key ? !sort.descending : key !== "security" })}
      >
        {label}
        {sort.key === key && (sort.descending ? <ArrowDown className="size-3" aria-hidden="true" /> : <ArrowUp className="size-3" aria-hidden="true" />)}
      </button>
    </th>
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-subtle">
            {header("security", t("columns.security"), "text-left")}
            <th className="py-2 pr-3 text-right font-medium">{t("columns.price")}</th>
            {header("day", t("columns.day"))}
            {header("value", t("columns.value"))}
            {header("gain", t("columns.gain"))}
            <th className="py-2 text-right font-medium">{t("columns.weight")}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((p) => (
            <tr key={p.isin} className="cursor-pointer border-b border-border/50 transition-colors last:border-0 hover:bg-fill/60" onClick={() => onSelect(p.isin)}>
              <td className="max-w-[280px] py-2.5 pr-3">
                <button
                  type="button"
                  className="block max-w-full truncate text-left font-medium text-ink"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(p.isin);
                  }}
                >
                  {p.name}
                </button>
                <span className="num text-xs text-subtle">
                  {t("positionShares", { shares: formatShares(p.shares) })} · {p.isin}
                </span>
              </td>
              <td className="num whitespace-nowrap py-2.5 pr-3 text-right text-subtle">{p.priceCents === null ? t("noPrice") : formatUnitPrice(p.priceCents)}</td>
              <td className={cn("num whitespace-nowrap py-2.5 pr-3 text-right", tone(p.dayChange ?? 0))}>
                {p.dayChange === null ? "–" : formatPercent(p.dayChange, { signed: true })}
              </td>
              <td className="num whitespace-nowrap py-2.5 pr-3 text-right font-medium text-ink">{formatEur(p.valueCents)}</td>
              <td className="num whitespace-nowrap py-2.5 pr-3 text-right">
                {p.priceCents === null || p.costCents === 0 ? (
                  <span className="text-subtle">{p.priceCents === null ? "–" : t("noCost")}</span>
                ) : (
                  <>
                    <span className={tone(p.gainCents)}>{formatEurSigned(p.gainCents)}</span>
                    {p.gainRatio !== null && <span className="block text-xs text-subtle">{formatPercent(p.gainRatio, { signed: true })}</span>}
                  </>
                )}
              </td>
              <td className="num py-2.5 text-right text-subtle">{formatPercent(p.weight)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

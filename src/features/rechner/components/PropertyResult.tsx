import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/Card";
import { LineChart } from "@/components/charts/LineChart";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { formatAxisAmount, formatEurCompact, formatPercent } from "@/lib/money";
import type { ComparisonYear } from "@/lib/rechner/immobilie";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import { SwitchField } from "./fields";

export interface Tipping {
  label: string;
  /** Wert aus den Eingaben */
  current: number;
  /** Wert, bei dem beide Wege gleichauf liegen */
  even: number | null;
  unit: "euro" | "percent";
}

interface Props {
  /** Namen der beiden Wege, z. B. „Kaufen“ und „Mieten“ */
  names: { property: string; investment: string };
  /** Dieselben als Satzanfang, falls nötig mit Artikel */
  subjects?: { property: string; investment: string };
  start: { property: number; investment: number };
  rows: ComparisonYear[];
  breakEvenYear: number | null;
  inflation: number;
  tipping: Tipping[];
  /** Vorsprung der Immobilie, wenn Wertsteigerung und ETF-Rendite anders ausfallen */
  scenario: (priceGrowthOffset: number, returnOffset: number) => number;
  priceGrowth: number;
  annualReturn: number;
  notes: string[];
  tiles: ReactNode;
  /** Einzelheiten, wie das Ergebnis zustande kommt */
  children: ReactNode;
}

const OFFSETS = [-0.01, 0, 0.01];
const THIS_YEAR = new Date().getFullYear();

/** Eine Schätzung über Jahrzehnte ist nie auf den Euro genau, also auch nicht so anzeigen. */
const roundForReading = (cents: number) => {
  const step = cents >= 1_000_000 ? 100_000 : 10_000;
  return Math.round(cents / step) * step;
};

/** Ergebnis der Immobilienrechner: erst die Antwort, dann wie sicher sie ist, dann die Einzelheiten. */
export function PropertyResult({ names, subjects = names, start, rows, breakEvenYear, inflation, tipping, scenario, priceGrowth, annualReturn, notes, tiles, children }: Props) {
  const { t } = useTranslation("rechner");
  const [real, setReal] = useState(false);
  const inMoney = (cents: number, year: number) => (real ? cents / (1 + inflation) ** year : cents);
  const last = rows[rows.length - 1];
  const years = last.year;
  const advantage = inMoney(last.property - last.investment, years);
  const winner = advantage >= 0 ? subjects.property : subjects.investment;
  const points = [{ year: 0, ...start }, ...rows];
  const format = (value: number, unit: Tipping["unit"]) => (unit === "euro" ? formatEurCompact(value) : formatPercent(value));

  return (
    <>
      <section className="card p-5">
        <p className="text-sm text-subtle">{t("property.verdictLead", { count: years })}</p>
        <p className="mt-1 text-2xl font-semibold tracking-tight text-ink">
          {t("property.verdict", { winner, amount: formatEurCompact(roundForReading(Math.abs(advantage))) })}
        </p>
        <p className="mt-2 max-w-prose text-sm text-subtle">
          {breakEvenYear === null ? t("property.neverAhead", { name: subjects.property }) : breakEvenYear === 1 ? t("property.alwaysAhead", { name: subjects.property }) : t("property.aheadFrom", { name: subjects.property, year: breakEvenYear })}
        </p>
        {notes.length > 0 && (
          <ul className="mt-3 space-y-1 border-t border-border pt-3 text-sm text-warning">
            {notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        )}
      </section>

      <Card title={t("property.chartTitle")} description={t("property.chartDescription")} action={<SwitchField label={t("property.real")} info={t("property.realInfo")} checked={real} onChange={setReal} />}>
        <LineChart
          labels={points.map((p) => String(THIS_YEAR + p.year))}
          titles={points.map((p) => t("property.afterYears", { count: p.year }))}
          series={[
            { name: names.property, color: 1, values: points.map((p) => inMoney(p.property, p.year)) },
            { name: names.investment, color: 2, values: points.map((p) => inMoney(p.investment, p.year)) },
          ]}
          area={false}
          label={t("property.chartTitle")}
          height={280}
          format={formatEurCompact}
          formatAxis={formatAxisAmount}
        />
      </Card>

      {tiles}

      <div className="grid grid-cols-1 gap-4 min-[1400px]:grid-cols-2">
        <Card title={t("property.tippingTitle")} description={t("property.tippingDescription")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-subtle">
                <th className="pb-2 text-left font-normal">{t("property.assumption")}</th>
                <th className="pb-2 text-right font-normal">{t("property.yours")}</th>
                <th className="pb-2 text-right font-normal">{t("property.even")}</th>
              </tr>
            </thead>
            <tbody>
              {tipping.map((row) => (
                <tr key={row.label} className="border-t border-border">
                  <td className="py-2.5 pr-2 text-ink">{row.label}</td>
                  <td className="num py-2.5 text-right text-subtle">{format(row.current, row.unit)}</td>
                  <td className="num py-2.5 text-right font-medium text-ink">{row.even === null ? t("property.noEven") : format(row.even, row.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title={t("property.scenarioTitle")} description={t("property.scenarioDescription", { name: subjects.property })}>
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="text-xs text-subtle">
                <th className="w-[34%] pb-2 text-left font-normal">
                  <span className="inline-flex items-center gap-1">{t("property.priceGrowth")}<InfoTooltip text={t("property.scenarioInfo")} /></span>
                </th>
                {OFFSETS.map((offset) => (
                  <th key={offset} className="num pb-2 text-right font-normal">{t("property.returnColumn", { value: formatPercent(annualReturn + offset) })}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {OFFSETS.map((growth) => (
                <tr key={growth} className="border-t border-border">
                  <td className="num py-2.5 text-ink">{formatPercent(priceGrowth + growth)}</td>
                  {OFFSETS.map((offset) => {
                    const value = inMoney(scenario(growth, offset), years);
                    return (
                      <td key={offset} className={cn("num py-2.5 text-right", value >= 0 ? "text-positive" : "text-negative", growth === 0 && offset === 0 && "font-semibold")}>
                        {`${value > 0 ? "+" : ""}${formatAxisAmount(value)}`}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      {children}
    </>
  );
}

export interface Line {
  label: string;
  value: number;
  strong?: boolean;
}

/** Zwei Rechnungen nebeneinander, jede mit einer Summe am Ende. */
export function SideBySide({ title, description, columns }: { title: string; description?: string; columns: { name: string; lines: Line[] }[] }) {
  return (
    <Card title={title} description={description}>
      <div className="grid grid-cols-1 gap-x-10 gap-y-5 sm:grid-cols-2">
        {columns.map((column) => (
          <div key={column.name}>
            <h3 className="mb-1 text-xs text-subtle">{column.name}</h3>
            <dl className="text-sm">
              {column.lines.map((line) => (
                <div key={line.label} className={cn("flex justify-between gap-3 border-t border-border py-2 first:border-t-0", line.strong ? "font-semibold text-ink" : "text-subtle")}>
                  <dt>{line.label}</dt>
                  <dd className="num text-ink">{formatEurCompact(line.value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function YearTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  const { t } = useTranslation("rechner");
  return (
    <Collapsible className="card p-5">
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 text-[15px] font-semibold text-ink">
        <ChevronRight className="size-4 text-subtle transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
        {t("property.yearByYear")}
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-x-auto pt-4">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-xs text-subtle">{head.map((h, i) => <th key={h} className={cn("pb-2 font-normal", i === 0 ? "text-left" : "text-right")}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(([year, ...values]) => (
              <tr key={year} className="border-t border-border">
                <td className="num py-2 text-subtle">{year}</td>
                {values.map((value, i) => <td key={i} className="num py-2 text-right text-ink">{typeof value === "number" ? formatEurCompact(value) : value}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </CollapsibleContent>
    </Collapsible>
  );
}

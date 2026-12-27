import type { PortfolioTarget, SavingsPlan } from "@/db/types";
import i18n from "@/i18n";
import { formatDate } from "@/lib/dates";
import { formatDecimal, formatEurAlways, formatPercent, formatShares } from "@/lib/money";
import { RISK_FREE_RATE, riskFigures, yearRows } from "@/lib/portfolio/analysis";
import { groupExposure, type Exposure, type ExposureKind } from "@/lib/portfolio/exposure";
import { addDays } from "@/lib/portfolio/performance";
import { FULL_BP } from "@/lib/portfolio/rebalance";
import { annualized, type PortfolioReport } from "@/lib/portfolio/report";
import { useSettingsStore } from "@/stores/settingsStore";

/**
 * Beschreibt das Depot als Text, den der Nutzer selbst in eine KI einfügt. Thesarium verschickt nichts.
 * Namen von Personen, Konten und Depots kommen nicht vor, Beträge und Stückzahlen nur auf Wunsch.
 */

export const AI_QUESTIONS = ["risks", "costs", "benchmark", "targets", "against"] as const;
export type AiQuestion = (typeof AI_QUESTIONS)[number];

export interface AiExportData {
  /** Auswertung über die gesamte Zeit */
  report: PortfolioReport;
  targets: PortfolioTarget[];
  plans: SavingsPlan[];
  /** Region und Branche je Wertpapier */
  exposures: Map<string, Record<ExposureKind, Exposure>>;
}

/** Fragen, zu denen es im Depot etwas zu sagen gibt. */
export function fittingQuestions({ report, targets }: AiExportData): AiQuestion[] {
  const missing: AiQuestion[] = [];
  if (report.performance.benchmarkReturn === null) missing.push("benchmark");
  if (targets.length === 0) missing.push("targets");
  return AI_QUESTIONS.filter((q) => !missing.includes(q));
}

export function questionText(question: AiQuestion, report: PortfolioReport): string {
  return i18n.t(`depot:ai.questions.${question}`, { benchmark: report.benchmarkName });
}

const signed = (ratio: number) => formatPercent(ratio, { signed: true });
/** Ein senkrechter Strich im Namen würde die Tabelle zerreißen. */
const row = (cells: string[]) => `| ${cells.map((c) => c.replace(/\s*\|\s*/g, " / ")).join(" | ")} |`;
const table = (head: string[], rows: string[][]) => [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");
const list = (lines: (string | false | null)[]) => lines.filter(Boolean).map((line) => `- ${line}`).join("\n");

/** So viele Tage darf der Vergleichswert später beginnen als das Depot, etwa über Feiertage. */
const BENCHMARK_GAP_DAYS = 7;

export function buildAiText({ report, targets, plans, exposures }: AiExportData, questions: string[], withAmounts: boolean): string {
  const t = i18n.getFixedT(null, "depot");
  const date = (iso: string) => formatDate(iso, useSettingsStore.getState().dateDisplayFormat);
  const { performance: p, positions, breakdown } = report;
  const total = positions.reduce((sum, position) => sum + position.valueCents, 0);
  /** Ohne Beträge steht der Anteil am heutigen Depotwert da. Ist alles verkauft, gibt es keinen: null. */
  const money = (cents: number) => {
    // Gebühren sind oft so klein, dass eine Nachkommastelle nur Null zeigt.
    const share = total > 0 ? t("ai.share", { share: formatPercent(cents / total, { digits: Math.abs(cents / total) < 0.01 ? 2 : 1 }) }) : null;
    return withAmounts ? [formatEurAlways(cents), share && `(${share})`].filter(Boolean).join(" ") : share;
  };
  const line = (key: "fees" | "taxes" | "dividends" | "expected", cents: number) => {
    const value = cents === 0 ? null : money(cents);
    return value && t(`ai.${key}`, { value });
  };
  const perYear = (ratio: number) => {
    const rate = annualized(ratio, report.days);
    return rate === null ? signed(ratio) : t("ai.withYear", { total: signed(ratio), year: signed(rate) });
  };

  const exposureLine = (view: "region" | "sector") => {
    const groups = groupExposure(positions, exposures, view);
    if (groups.every((g) => g.key === "unknown" || g.key === "not_equity")) return false;
    const name = (key: string) =>
      key === "unknown" || key === "not_equity" ? t(`exposure.${key}`) : view === "region" ? t(`exposure.regions.${key}` as "exposure.regions.europe") : t(`exposure.sectors.${key}` as "exposure.sectors.energy");
    const text = groups.map((g) => `${name(g.key)} ${formatPercent(g.cents / total)}`).join(", ");
    return t(view === "region" ? "ai.byRegion" : "ai.bySector", { list: text });
  };

  const benchmarkStart = report.history.prices.get(report.benchmarkIsin)?.[0]?.date;
  const benchmarkLate = p.benchmarkReturn !== null && benchmarkStart && benchmarkStart > addDays(report.from, BENCHMARK_GAP_DAYS) ? benchmarkStart : null;
  // Mit kürzerem Verlauf wäre der Vergleich über die ganze Zeit falsch, einzelne volle Jahre stimmen trotzdem.
  const benchmarkYears = new Map(
    p.benchmarkReturn === null ? [] : yearRows(p.points.map((point) => ({ ...point, ttwror: point.benchmark ?? 0 })), 0).map((y) => [y.year, y.ttwror]),
  );
  if (benchmarkLate) for (const year of benchmarkYears.keys()) if (`${year}-01-${String(BENCHMARK_GAP_DAYS).padStart(2, "0")}` < benchmarkLate) benchmarkYears.delete(year);

  const risk = riskFigures(p.points);
  const names = (isins: string[]) => isins.map((isin) => positions.find((position) => position.isin === isin)?.name ?? isin).join(", ");
  const unpriced = positions.filter((position) => position.priceCents === null).map((position) => position.isin);

  const targetLines = (kind: PortfolioTarget["kind"]) => {
    const now = new Map<string, { name: string; cents: number }>(
      kind === "class"
        ? report.classes.map((c) => [c.assetClass, { name: t(`assetClass.${c.assetClass}`), cents: c.cents }])
        : positions.map((position) => [position.isin, { name: position.name, cents: position.valueCents }]),
    );
    return targets
      .filter((target) => target.kind === kind && (kind === "class" || now.has(target.key)))
      .map((target) =>
        t("ai.target", {
          name: now.get(target.key)?.name ?? t(`assetClass.${target.key}` as "assetClass.etf"),
          target: formatPercent(target.weight_bp / FULL_BP),
          now: formatPercent(total > 0 ? (now.get(target.key)?.cents ?? 0) / total : 0),
        }),
      );
  };

  const monthly = (plan: SavingsPlan) => plan.amount_cents / plan.interval_months;
  const monthlyTotal = plans.reduce((sum, plan) => sum + monthly(plan), 0);
  const planYear = money(Math.round(monthlyTotal * 12));

  const sections: [title: string, ...blocks: (string | false | null)[]][] = [
    [t("ai.sections.questions"), questions.map((q, i) => `${i + 1}. ${q}`).join("\n")],
    [t("ai.sections.rules"), list([t("ai.rules.honest"), t("ai.rules.facts"), t("ai.rules.missing"), t("ai.rules.decide")])],
    [
      t("ai.sections.allocation"),
      withAmounts && total > 0 && t("ai.total", { amount: formatEurAlways(total) }),
      list(report.classes.map((c) => `${t(`assetClass.${c.assetClass}`)}: ${formatPercent(total > 0 ? c.cents / total : 0)}`)),
      list([exposureLine("region"), exposureLine("sector")]),
    ],
    [
      t("ai.sections.positions"),
      positions.length > 0 &&
        table(
          [t("columns.security"), t("columns.isin"), t("ai.class"), t("columns.weight"), t("ai.gain"), ...(withAmounts ? [t("columns.shares"), t("columns.value")] : [])],
          positions.map((position) => [
            position.name,
            position.isin,
            t(`assetClass.${position.assetClass}`),
            formatPercent(position.weight),
            position.priceCents === null || position.gainRatio === null ? "–" : signed(position.gainRatio),
            ...(withAmounts ? [formatShares(position.shares), formatEurAlways(position.valueCents)] : []),
          ]),
        ),
    ],
    [
      t("ai.sections.return", { from: date(report.from), to: date(report.to) }),
      list([
        t("ai.own", { value: perYear(p.ttwror) }),
        p.benchmarkReturn !== null && !benchmarkLate && t("ai.benchmark", { name: report.benchmarkName, value: perYear(p.benchmarkReturn) }),
        p.irr !== null && t("ai.irr", { value: signed(p.irr) }),
        withAmounts && t("ai.gainAmount", { amount: formatEurAlways(p.gainCents) }),
      ]),
      table(
        [t("dividends.year"), t("ai.mine"), ...(benchmarkYears.size > 0 ? [report.benchmarkName] : [])],
        yearRows(p.points, p.startValueCents).map((y) => {
          const benchmark = benchmarkYears.get(y.year);
          return [String(y.year), signed(y.ttwror), ...(benchmarkYears.size > 0 ? [benchmark === undefined ? "–" : signed(benchmark)] : [])];
        }),
      ),
    ],
    [
      t("ai.sections.risk"),
      list([
        risk.volatility !== null && t("ai.volatility", { value: formatPercent(risk.volatility) }),
        risk.maxDrawdown &&
          `${t("risk.drawdown")}: ${formatPercent(risk.maxDrawdown.ratio)}. ${
            risk.maxDrawdown.recoveredDate
              ? t("risk.drawdownRecovered", { peak: date(risk.maxDrawdown.peakDate), low: date(risk.maxDrawdown.lowDate), recovered: date(risk.maxDrawdown.recoveredDate) })
              : t("risk.drawdownOpen", { peak: date(risk.maxDrawdown.peakDate), low: date(risk.maxDrawdown.lowDate) })
          }`,
        risk.sharpe !== null && t("ai.sharpe", { value: formatDecimal(risk.sharpe), rate: formatPercent(RISK_FREE_RATE, { digits: 0 }) }),
      ]),
    ],
    [
      t("ai.sections.costs"),
      list([
        line("fees", breakdown.feesCents),
        line("taxes", breakdown.taxesCents),
        line("dividends", report.dividendsBySecurity.reduce((sum, d) => sum + d.lastYearCents, 0)),
        line("expected", report.expectedDividendsCents),
      ]),
    ],
    [t("ai.sections.targets"), list(targetLines("class")), list(targetLines("security"))],
    [
      t("ai.sections.plans"),
      list(
        plans.map((plan) =>
          t(withAmounts ? "ai.planAmount" : "ai.planShare", {
            name: plan.name,
            isin: plan.isin,
            interval: t("plans.interval", { count: plan.interval_months }),
            amount: formatEurAlways(plan.amount_cents),
            share: formatPercent(monthlyTotal > 0 ? monthly(plan) / monthlyTotal : 0),
          }),
        ),
      ),
      plans.length > 0 && planYear && t("ai.planYear", { value: planYear }),
    ],
    [
      t("ai.sections.notes"),
      list([
        t("ai.notes.scope"),
        !withAmounts && t("ai.notes.noAmounts"),
        t("ai.notes.ongoingCosts"),
        !report.hasTransactions && t("ai.notes.noHistory"),
        report.hasTransactions && p.incompleteIsins.length > 0 && t("ai.notes.incomplete", { names: names(p.incompleteIsins) }),
        unpriced.length > 0 && t("ai.notes.unpriced", { names: names(unpriced) }),
        benchmarkLate && t("ai.notes.benchmarkLate", { name: report.benchmarkName, date: date(benchmarkLate) }),
      ]),
    ],
  ];

  const body = sections.map(([title, ...blocks]) => [title, blocks.filter(Boolean)] as const).filter(([, blocks]) => blocks.length > 0);
  return [t("ai.intro", { date: date(report.to) }), ...body.map(([title, blocks]) => [`## ${title}`, ...blocks].join("\n\n"))]
    .join("\n\n")
    .replace(/[\u00a0\u202f]/g, " ");
}

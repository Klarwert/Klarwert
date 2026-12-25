import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AmountInput } from "@/components/AmountInput";
import { Card } from "@/components/Card";
import { chartColor, slotColor, WEALTH_COLORS, type ChartColor } from "@/components/charts/colors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { listTargets, saveTargets } from "@/db/repositories/portfolioPlanning";
import type { AssetClass, PortfolioTarget } from "@/db/types";
import { showErrorToast } from "@/lib/errorToast";
import { formatEur, formatPercent, formatShares, parseAmountToCentsOrZero } from "@/lib/money";
import { FULL_BP, rebalance } from "@/lib/portfolio/rebalance";
import type { PortfolioReport } from "@/lib/portfolio/report";
import { cn } from "@/lib/utils";

type Kind = PortfolioTarget["kind"];
const CLASSES: AssetClass[] = ["etf", "stock", "fund", "bond", "crypto", "commodity"];

interface Item {
  key: string;
  label: string;
  valueCents: number;
  priceCents: number | null;
  color: ChartColor;
}

const toPercentText = (bp: number) => (bp === 0 ? "" : String(bp / 100).replace(".", ","));
const toBp = (text: string) => {
  const value = Number.parseFloat(text.replace(",", "."));
  return Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value)) * 100) : 0;
};

/** Wunschaufteilung festlegen und sehen, wohin neues Geld gehen müsste. */
export function TargetsCard({ report }: { report: PortfolioReport }) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>("class");
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [invest, setInvest] = useState("");
  const [allowSales, setAllowSales] = useState(false);
  const { data: targets } = useQuery({ queryKey: ["portfolio-targets"], queryFn: listTargets });

  const items = useMemo<Item[]>(() => {
    if (kind === "security") {
      return report.positions.map((p, i) => ({ key: p.isin, label: p.name, valueCents: p.valueCents, priceCents: p.priceCents, color: slotColor(i) }));
    }
    const held = new Map(report.classes.map((c) => [c.assetClass, c.cents]));
    const classes: AssetClass[] = held.has("other") ? [...CLASSES, "other"] : CLASSES;
    return classes.map((c) => ({ key: c, label: t(`assetClass.${c}`), valueCents: held.get(c) ?? 0, priceCents: null, color: WEALTH_COLORS[c] }));
  }, [kind, report, t]);

  useEffect(() => {
    setTexts(Object.fromEntries((targets ?? []).filter((target) => target.kind === kind).map((target) => [target.key, toPercentText(target.weight_bp)])));
  }, [targets, kind]);

  async function store(next: Record<string, string>) {
    try {
      await saveTargets(kind, items.map((i) => ({ key: i.key, weightBp: toBp(next[i.key] ?? "") })));
      await queryClient.invalidateQueries({ queryKey: ["portfolio-targets"] });
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  function takeCurrent() {
    const total = items.reduce((sum, i) => sum + i.valueCents, 0);
    const next = Object.fromEntries(items.map((i) => [i.key, toPercentText(total > 0 ? Math.round((i.valueCents / total) * 100) * 100 : 0)]));
    setTexts(next);
    void store(next);
  }

  const sumBp = items.reduce((sum, i) => sum + toBp(texts[i.key] ?? ""), 0);
  const complete = sumBp === FULL_BP;
  const investCents = Math.max(0, parseAmountToCentsOrZero(invest));
  const rows = rebalance(items.map((i) => ({ key: i.key, valueCents: i.valueCents, targetBp: toBp(texts[i.key] ?? "") })), investCents, allowSales);

  return (
    <Card
      title={t("targets.title")}
      description={t("targets.description")}
      action={
        <Segmented
          label={t("targets.by")}
          value={kind}
          options={[
            { value: "class", label: t("targets.byClass") },
            { value: "security", label: t("targets.bySecurity") },
          ]}
          onChange={setKind}
        />
      }
    >
      <ul className="space-y-3">
        {items.map((item, i) => {
          const row = rows[i];
          const change = complete ? row.changeCents : 0;
          return (
            <li key={item.key} className="grid grid-cols-[minmax(0,1fr)_84px_minmax(0,180px)] items-center gap-x-4 text-sm">
              <div className="min-w-0">
                <div className="mb-1 flex items-baseline justify-between gap-3">
                  <span className="truncate text-ink">{item.label}</span>
                  <span className="num shrink-0 text-subtle">{formatPercent(row.weight)}</span>
                </div>
                <WeightBar weight={row.weight} target={row.targetBp / FULL_BP} color={item.color} />
              </div>
              <div className="relative">
                <Input
                  className="num h-8 pr-7 text-right"
                  inputMode="decimal"
                  placeholder="0"
                  aria-label={t("targets.targetFor", { name: item.label })}
                  value={texts[item.key] ?? ""}
                  onChange={(e) => setTexts({ ...texts, [item.key]: e.target.value })}
                  onBlur={() => void store(texts)}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle">%</span>
              </div>
              <p className={cn("num text-right", change === 0 ? "text-subtle" : "font-medium text-ink")}>
                {change === 0 ? "–" : t(change > 0 ? "targets.buy" : "targets.sell", { amount: formatEur(Math.abs(change)) })}
                {change !== 0 && item.priceCents !== null && item.priceCents > 0 && (
                  <span className="block text-xs font-normal text-subtle">{t("targets.shares", { shares: formatShares(Number((Math.abs(change) / item.priceCents).toFixed(3))) })}</span>
                )}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-border pt-4">
        <div className="space-y-1.5">
          <Label htmlFor="targets-invest">{t("targets.invest")}</Label>
          <AmountInput id="targets-invest" className="w-36" value={invest} placeholder="0,00" onChange={setInvest} />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm text-ink">
          <Switch checked={allowSales} onCheckedChange={setAllowSales} />
          {t("targets.allowSales")}
        </label>
        <div className="ml-auto flex items-center gap-3">
          <span className={cn("num text-sm", complete || sumBp === 0 ? "text-subtle" : "font-medium text-warning")}>{t("targets.sum", { sum: formatPercent(sumBp / FULL_BP) })}</span>
          {sumBp === 0 && (
            <Button variant="outline" size="sm" onClick={takeCurrent}>
              {t("targets.takeCurrent")}
            </Button>
          )}
        </div>
      </div>
      <p className="mt-3 text-xs text-subtle">{sumBp > 0 && !complete ? t("targets.incomplete") : t("targets.note")}</p>
    </Card>
  );
}

/** Balken für den heutigen Anteil, Strich für das Ziel. */
function WeightBar({ weight, target, color }: { weight: number; target: number; color: ChartColor }) {
  return (
    <div className="relative h-1.5 rounded-full bg-fill" aria-hidden="true">
      <div className="h-full rounded-full" style={{ width: `${weight * 100}%`, background: chartColor(color) }} />
      {target > 0 && <div className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-ink" style={{ left: `calc(${target * 100}% - 1px)` }} />}
    </div>
  );
}

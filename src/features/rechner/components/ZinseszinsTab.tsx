import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/Card";
import { LineChart } from "@/components/charts/LineChart";
import { formatAxisAmount, formatEur, formatEurCompact } from "@/lib/money";
import { calculateZinseszins } from "@/lib/rechner/zinseszins";
import { euroText, numberText, toCents, toNumber, toYears, type Calculator } from "../useInputs";
import { CalculatorLayout, EuroField, FieldRow, MoreFields, NumberField, ResultStrip, ResultTile, SelectField, SwitchField } from "./fields";

export const zinsDefaults = (taxRate: string) => ({
  zinInitial: euroText(10_000), zinSavings: euroText(300), zinStepUp: "2", zinReturn: "6", zinYears: "20", zinInflation: "2", zinTer: numberText(0.2),
  zinTaxActive: true, zinTaxRate: taxRate, zinTeilfreistellung: true, zinPayout: "thesaurierend",
});

export function ZinseszinsTab({ values: v, set }: Calculator<ReturnType<typeof zinsDefaults>>) {
  const { t } = useTranslation("rechner");
  const result = useMemo(() => calculateZinseszins({
    initialCapitalCents: toCents(v.zinInitial),
    monthlySavingsRateCents: toCents(v.zinSavings),
    annualSavingsIncreasePercent: toNumber(v.zinStepUp, -20, 100),
    interestRatePercent: toNumber(v.zinReturn, -20, 50),
    years: toYears(v.zinYears),
    inflationPercent: toNumber(v.zinInflation, -10, 50),
    terPercent: toNumber(v.zinTer, 0, 10),
    taxActive: v.zinTaxActive,
    taxRatePercent: toNumber(v.zinTaxRate, 0, 60) * (v.zinTeilfreistellung ? 0.7 : 1),
    payoutType: v.zinPayout === "ausschüttend" ? "ausschüttend" : "thesaurierend",
  }), [v]);
  const points = result.yearlyPoints;

  return (
    <CalculatorLayout title={t("common.inputs")} inputs={
      <>
        <EuroField label={t("zins.initial")} value={v.zinInitial} onChange={(zinInitial) => set({ zinInitial })} />
        <EuroField label={t("zins.savings")} value={v.zinSavings} onChange={(zinSavings) => set({ zinSavings })} />
        <FieldRow>
          <NumberField label={t("zins.return")} info={t("fire.returnTooltip")} value={v.zinReturn} onChange={(zinReturn) => set({ zinReturn })} />
          <NumberField label={t("zins.years")} unit={t("common.years")} value={v.zinYears} onChange={(zinYears) => set({ zinYears })} />
        </FieldRow>
        <MoreFields label={t("common.more")}>
          <FieldRow>
            <NumberField label={t("zins.stepUp")} info={t("zins.stepUpTooltip")} value={v.zinStepUp} onChange={(zinStepUp) => set({ zinStepUp })} />
            <NumberField label={t("zins.inflation")} value={v.zinInflation} onChange={(zinInflation) => set({ zinInflation })} />
            <NumberField label={t("zins.ter")} info={t("zins.terTooltip")} value={v.zinTer} onChange={(zinTer) => set({ zinTer })} />
            {v.zinTaxActive && <NumberField label={t("zins.taxRate")} info={t("fire.taxTooltip")} value={v.zinTaxRate} onChange={(zinTaxRate) => set({ zinTaxRate })} />}
          </FieldRow>
          <SelectField label={t("zins.payout")} value={v.zinPayout} onChange={(zinPayout) => set({ zinPayout })} options={[{ value: "thesaurierend", label: t("zins.payoutThes") }, { value: "ausschüttend", label: t("zins.payoutAus") }]} />
          <SwitchField label={t("zins.taxActive")} info={t("zins.taxActiveTooltip")} checked={v.zinTaxActive} onChange={(zinTaxActive) => set({ zinTaxActive })} />
          {v.zinTaxActive && <SwitchField label={t("fire.teilfreistellung")} info={t("fire.teilfreistellungTooltip")} checked={v.zinTeilfreistellung} onChange={(zinTeilfreistellung) => set({ zinTeilfreistellung })} />}
        </MoreFields>
      </>
    }>
      <ResultStrip>
        <ResultTile label={t("zins.result.endCapital")} value={formatEurCompact(result.endCapitalNominalCents)} note={t("zins.result.endCapitalReal", { amount: formatEurCompact(result.endCapitalRealCents) })} />
        <ResultTile label={t("common.earnings")} value={formatEurCompact(result.totalEarningsCents)} tone="positive" />
        <ResultTile label={t("zins.result.taxes")} value={formatEurCompact(result.totalTaxesCents)} />
      </ResultStrip>
      <Card title={t("common.capitalCurve")}>
        <LineChart
          labels={points.map((p) => String(p.year))}
          series={[
            { name: t("common.capital"), color: 1, values: points.map((p) => p.totalNominalCents) },
            { name: t("common.contributions"), color: "subtle", values: points.map((p) => p.contributionsCents) },
          ]}
          extraRows={(i) => [{ name: t("common.earnings"), value: formatEur(points[i].earningsCents), strong: true }]}
          label={t("common.capitalCurve")}
          height={300}
          zeroBased
          format={formatEur}
          formatAxis={formatAxisAmount}
        />
      </Card>
    </CalculatorLayout>
  );
}

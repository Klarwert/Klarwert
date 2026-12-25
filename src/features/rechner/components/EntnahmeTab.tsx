import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/Card";
import { LineChart } from "@/components/charts/LineChart";
import { formatAxisAmount, formatEur, formatEurCompact } from "@/lib/money";
import { calculateEntnahme } from "@/lib/rechner/entnahme";
import { euroText, numberText, toCents, toNumber, toYears, type Calculator } from "../useInputs";
import { CalculatorLayout, EuroField, FieldRow, MoreFields, NumberField, ResultStrip, ResultTile, SwitchField } from "./fields";

export const entnahmeDefaults = (taxRate: string) => ({
  entInitial: euroText(300_000), entMonthly: euroText(1_200), entAdjustInf: true, entHorizon: "30", entReturn: "5", entInflation: "2", entTer: numberText(0.2), entTaxActive: true, entTaxRate: taxRate, entTeilfreistellung: true,
});

export function EntnahmeTab({ values: v, set, age }: Calculator<ReturnType<typeof entnahmeDefaults>> & { age: number }) {
  const { t } = useTranslation("rechner");
  const result = useMemo(() => calculateEntnahme({
    initialCapitalCents: toCents(v.entInitial),
    monthlyWithdrawalCents: toCents(v.entMonthly),
    adjustForInflation: v.entAdjustInf,
    horizonYears: toYears(v.entHorizon),
    interestRatePercent: toNumber(v.entReturn, -20, 50),
    inflationPercent: toNumber(v.entInflation, -10, 50),
    terPercent: toNumber(v.entTer, 0, 10),
    taxActive: v.entTaxActive,
    taxRatePercent: toNumber(v.entTaxRate, 0, 60) * (v.entTeilfreistellung ? 0.7 : 1),
    userAge: age,
  }), [v, age]);
  const points = result.yearlyPoints;

  return (
    <CalculatorLayout title={t("common.inputs")} inputs={
      <>
        <EuroField label={t("ent.initial")} value={v.entInitial} onChange={(entInitial) => set({ entInitial })} />
        <EuroField label={t("ent.monthly")} value={v.entMonthly} onChange={(entMonthly) => set({ entMonthly })} />
        <FieldRow>
          <NumberField label={t("ent.return")} info={t("fire.returnTooltip")} value={v.entReturn} onChange={(entReturn) => set({ entReturn })} />
          <NumberField label={t("ent.horizon")} unit={t("common.years")} value={v.entHorizon} onChange={(entHorizon) => set({ entHorizon })} />
        </FieldRow>
        <SwitchField label={t("ent.adjustInf")} info={t("ent.adjustInfTooltip")} checked={v.entAdjustInf} onChange={(entAdjustInf) => set({ entAdjustInf })} />
        <MoreFields label={t("common.more")}>
          <FieldRow>
            <NumberField label={t("ent.inflation")} value={v.entInflation} onChange={(entInflation) => set({ entInflation })} />
            <NumberField label={t("ent.ter")} info={t("zins.terTooltip")} value={v.entTer} onChange={(entTer) => set({ entTer })} />
            {v.entTaxActive && <NumberField label={t("ent.taxRate")} info={t("fire.taxTooltip")} value={v.entTaxRate} onChange={(entTaxRate) => set({ entTaxRate })} />}
          </FieldRow>
          <SwitchField label={t("ent.taxActive")} info={t("ent.taxActiveTooltip")} checked={v.entTaxActive} onChange={(entTaxActive) => set({ entTaxActive })} />
          {v.entTaxActive && <SwitchField label={t("fire.teilfreistellung")} info={t("fire.teilfreistellungTooltip")} checked={v.entTeilfreistellung} onChange={(entTeilfreistellung) => set({ entTeilfreistellung })} />}
        </MoreFields>
      </>
    }>
      <ResultStrip>
        <ResultTile label={t("ent.result.capitalUntil")} value={result.capitalDepletedInYear ? String(result.capitalDepletedInYear) : t("ent.result.endOfHorizon")} note={result.capitalDepletedAtAge ? t("ent.result.ageAt", { age: result.capitalDepletedAtAge }) : undefined} tone={result.capitalDepletedInYear ? "negative" : undefined} />
        <ResultTile label={t("ent.result.residualCapital")} value={formatEurCompact(result.endBalanceCents)} />
        <ResultTile label={t("ent.result.totalWithdrawn")} value={formatEurCompact(result.totalWithdrawalsCents)} />
      </ResultStrip>
      <Card title={t("common.capitalCurve")}>
        <LineChart labels={points.map((p) => String(p.year))} series={[{ name: t("common.capital"), color: 1, values: points.map((p) => p.capitalRemainingCents) }]} label={t("common.capitalCurve")} height={300} zeroBased format={formatEur} formatAxis={formatAxisAmount} />
      </Card>
    </CalculatorLayout>
  );
}
